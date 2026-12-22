#!/usr/bin/env python3
"""Fill a store layout's product catalogue from an iPhone walkthrough video.

A video shows *what* is on the shelves, but it cannot be trusted for floorplan geometry. So the
walkable graph and shelves come from you (a layout JSON with an empty or partial `products` list),
and this script adds the products:

    video ──ffmpeg──> keyframes ──────────────┐
    route.csv ──────> position per frame ─────┼──> vision model ──> observations.json ──> store.json
    narration.srt ──> what was said nearby ───┘

Recording the walkthrough
    Hold the phone upright, walk every aisle slowly, and say product names and prices aloud when a
    label is hard to read. Note the time you pass known graph nodes; aisle ends are enough.

Inputs
    --layout   Store layout JSON (schema: src/types/store.ts). Every shelf_front node needs a `heading`.
    --route    CSV with the columns `seconds,node_id`, in walking order.
    --srt      Optional narration transcript. Use --extract-audio to get a WAV for a speech-to-text tool.

Usage
    pip install anthropic
    ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart

    python scripts/ingest_store_video.py --video walk.mov --layout layout.json --route route.csv \\
        --work-dir walkthroughs/my-store --out data/stores/my-store.json

Every keyframe is one billed model request; run with --dry-run first to see how many there will be.
Raw model answers are saved in the work directory. Pass --reuse-observations to rebuild the store
file from them without calling the model again.

This is a starting template: review the resulting catalogue before shoppers rely on it.
"""

from __future__ import annotations

import argparse
import base64
import csv
import heapq
import json
import math
import re
import subprocess
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any
from urllib.parse import quote

MODEL = "claude-opus-5-6"
FRAME_LONG_EDGE_PX = 1568
NARRATION_WINDOW_SECONDS = 4.0
PARALLEL_REQUESTS = 4

SYSTEM_PROMPT = """\
You catalogue supermarket shelves from frames of a walkthrough video.
List each distinct product whose name you can read or recognise with confidence on the shelves
nearest the camera. Ignore products in the distance, in other aisles, or in shopping trolleys.
- side: which side of the camera the shelf is on. For a shelf seen straight on, use "ahead".
- price: the shelf-label price for that exact product as a number, or null if you cannot read it.
- name: a short shopper-friendly name with brand and size when visible.
Never guess a name or a price. An empty list is a good answer for a blurry frame."""


@dataclass(frozen=True)
class Keyframe:
    path: Path
    seconds: float


@dataclass(frozen=True)
class FramePosition:
    node_id: str
    # Walking direction in floorplan degrees (0 = right, clockwise).
    heading: float


@dataclass(frozen=True)
class Observation:
    name: str
    category: str
    price: float | None
    node_id: str
    side: str
    seconds: float


# --- 1. Video -> keyframes and audio ----------------------------------------------------------


def run_ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], check=True)


def extract_keyframes(video: Path, out_dir: Path, interval: float) -> list[Keyframe]:
    """Saves one JPEG every `interval` seconds. ffmpeg applies the iPhone's rotation flag itself."""
    out_dir.mkdir(parents=True, exist_ok=True)
    for stale in out_dir.glob("frame_*.jpg"):
        stale.unlink()
    edge = FRAME_LONG_EDGE_PX
    scale = f"scale='min({edge},iw)':'min({edge},ih)':force_original_aspect_ratio=decrease"
    run_ffmpeg(
        "-i", str(video), "-vf", f"fps=1/{interval},{scale}", "-q:v", "3",
        "-start_number", "0", str(out_dir / "frame_%05d.jpg"),
    )
    return [Keyframe(path, i * interval) for i, path in enumerate(sorted(out_dir.glob("frame_*.jpg")))]


def extract_audio(video: Path, out_path: Path) -> None:
    """Writes 16 kHz mono WAV, the format most speech-to-text tools expect."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    run_ffmpeg("-i", str(video), "-vn", "-ac", "1", "-ar", "16000", str(out_path))


def load_srt(path: Path) -> list[tuple[float, float, str]]:
    def to_seconds(stamp: str) -> float:
        hours, minutes, seconds = stamp.strip().replace(",", ".").split(":")
        return int(hours) * 3600 + int(minutes) * 60 + float(seconds)

    cues = []
    for block in re.split(r"\n\s*\n", path.read_text(encoding="utf-8-sig").strip()):
        lines = block.splitlines()
        timing = next((i for i, line in enumerate(lines) if "-->" in line), None)
        if timing is not None:
            start, end = lines[timing].split("-->")
            cues.append((to_seconds(start), to_seconds(end.split()[0]), " ".join(lines[timing + 1:])))
    return cues


def narration_near(cues: list[tuple[float, float, str]], seconds: float) -> str:
    window = NARRATION_WINDOW_SECONDS
    return " ".join(text for start, end, text in cues if start - window <= seconds <= end + window)


# --- 2. Timestamps -> position in the store ----------------------------------------------------


class StoreGraph:
    def __init__(self, layout: dict[str, Any]) -> None:
        self.nodes = {node["id"]: node for node in layout["graph"]["nodes"]}
        self.neighbors: dict[str, list[tuple[str, float]]] = defaultdict(list)
        for edge in layout["graph"]["edges"]:
            self.neighbors[edge["from"]].append((edge["to"], edge["weight"]))
            self.neighbors[edge["to"]].append((edge["from"], edge["weight"]))

    def length(self, a: str, b: str) -> float:
        return math.dist(*[(self.nodes[n]["x"], self.nodes[n]["y"]) for n in (a, b)])

    def shortest_path(self, start: str, goal: str) -> list[str]:
        queue = [(0.0, start, [start])]
        settled: set[str] = set()
        while queue:
            cost, node, path = heapq.heappop(queue)
            if node == goal:
                return path
            if node in settled:
                continue
            settled.add(node)
            for neighbor, weight in self.neighbors[node]:
                if neighbor not in settled:
                    heapq.heappush(queue, (cost + weight, neighbor, [*path, neighbor]))
        raise ValueError(f"No walkable path from {start} to {goal}")


def load_route(path: Path, graph: StoreGraph) -> list[tuple[float, str]]:
    with path.open(newline="", encoding="utf-8-sig") as file:
        route = [(float(row["seconds"]), row["node_id"].strip()) for row in csv.DictReader(file)]
    unknown = [node for _, node in route if node not in graph.nodes]
    if unknown:
        raise ValueError(f"Route uses nodes that are not in the layout: {', '.join(unknown)}")
    if len(route) < 2 or any(a[0] >= b[0] for a, b in zip(route, route[1:])):
        raise ValueError("Route needs at least two rows, with increasing times")
    return route


def locate(seconds: float, route: list[tuple[float, str]], graph: StoreGraph) -> FramePosition | None:
    """Assumes a steady pace between two checkpoints. Returns None unless a shelf is close by."""
    for (start_time, start), (end_time, end) in zip(route, route[1:]):
        if not start_time <= seconds <= end_time or start == end:
            continue
        path = graph.shortest_path(start, end)
        legs = list(zip(path, path[1:]))
        travelled = (seconds - start_time) / (end_time - start_time) * sum(graph.length(*leg) for leg in legs)
        for index, (a, b) in enumerate(legs):
            length = graph.length(a, b)
            if travelled > length and index < len(legs) - 1:
                travelled -= length
                continue
            nearest = a if travelled < length / 2 else b
            if graph.nodes[nearest]["type"] != "shelf_front":
                return None
            dx = graph.nodes[b]["x"] - graph.nodes[a]["x"]
            dy = graph.nodes[b]["y"] - graph.nodes[a]["y"]
            return FramePosition(nearest, math.degrees(math.atan2(dy, dx)) % 360)
    return None


def shelf_side(camera_side: str, position: FramePosition, graph: StoreGraph) -> str | None:
    """Converts "left of the camera" to the schema's side, which is relative to the aisle heading."""
    node_heading = graph.nodes[position.node_id].get("heading")
    if camera_side not in ("left", "right") or node_heading is None:
        return None
    alignment = math.cos(math.radians(node_heading - position.heading))
    if abs(alignment) < 0.5:
        return None  # Walking across the aisle, so left and right say nothing about its shelves.
    if alignment > 0:
        return camera_side
    return "left" if camera_side == "right" else "right"


# --- 3. Keyframe -> products -------------------------------------------------------------------


def response_schema(categories: list[str]) -> dict[str, Any]:
    product = {
        "type": "object",
        "properties": {
            "name": {"type": "string"},
            "category": {"type": "string", "enum": categories},
            "side": {"type": "string", "enum": ["left", "right", "ahead"]},
            "price": {"anyOf": [{"type": "number"}, {"type": "null"}]},
        },
        "required": ["name", "category", "side", "price"],
        "additionalProperties": False,
    }
    return {
        "type": "object",
        "properties": {"products": {"type": "array", "items": product}},
        "required": ["products"],
        "additionalProperties": False,
    }


def recognise_products(client: Any, frame: Keyframe, context: str, categories: list[str]) -> list[dict[str, Any]]:
    """Sends one keyframe to the vision model. Swap this function out to use another provider."""
    image = base64.standard_b64encode(frame.path.read_bytes()).decode("ascii")
    response = client.beta.messages.create(
        model=MODEL,
        max_tokens=16000,
        system=SYSTEM_PROMPT,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={
            "effort": "medium",
            "format": {"type": "json_schema", "schema": response_schema(categories)},
        },
        messages=[{
            "role": "user",
            "content": [
                {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": image}},
                {"type": "text", "text": context},
            ],
        }],
    )
    if response.stop_reason != "end_turn":
        raise RuntimeError(f"no usable answer ({response.stop_reason})")
    text = "".join(block.text for block in response.content if block.type == "text")
    return json.loads(text)["products"]


def observe(
    frames: list[tuple[Keyframe, FramePosition]],
    cues: list[tuple[float, float, str]],
    layout: dict[str, Any],
    graph: StoreGraph,
) -> list[Observation]:
    import anthropic  # Imported here so --dry-run and --reuse-observations work without it.

    client = anthropic.Anthropic()
    categories = sorted({shelf["category"] for shelf in layout["shelves"]} - {"Checkout"})

    def process(item: tuple[Keyframe, FramePosition]) -> list[Observation]:
        frame, position = item
        aisle = graph.nodes[position.node_id].get("aisle", "unknown")
        context = f"Location: {aisle}. Prices are in {layout['metadata']['currency']}."
        if narration := narration_near(cues, frame.seconds):
            context += f"\nSaid aloud around this moment: {narration}"
        try:
            products = recognise_products(client, frame, context, categories)
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError):
            raise  # Every other frame would fail the same way.
        except (anthropic.APIError, RuntimeError, ValueError) as error:
            print(f"  {frame.path.name}: skipped, {error}", file=sys.stderr)
            return []
        found = []
        for product in products:
            side = shelf_side(product["side"], position, graph)
            if side:
                found.append(Observation(
                    product["name"].strip(), product["category"], product["price"],
                    position.node_id, side, frame.seconds,
                ))
        print(f"  {frame.path.name}: {len(found)} products at {position.node_id}")
        return found

    with ThreadPoolExecutor(PARALLEL_REQUESTS) as pool:
        return [observation for batch in pool.map(process, frames) for observation in batch]


# --- 4. Observations -> store.json -------------------------------------------------------------


def slugify(name: str) -> str:
    # \w keeps Hebrew, Arabic and other scripts, so those names still get distinct ids.
    return re.sub(r"[\W_]+", "-", name.lower()).strip("-")


def placeholder_image(name: str) -> str:
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
        '<rect width="64" height="64" rx="10" fill="#d5dfec"/>'
        '<text x="32" y="34" font-size="32" font-family="sans-serif" text-anchor="middle" '
        f'dominant-baseline="central" fill="#12294a">{name[0].upper()}</text></svg>'
    )
    return "data:image/svg+xml," + quote(svg)


def merge_products(layout: dict[str, Any], observations: list[Observation]) -> dict[str, Any]:
    """A product shows up in several frames, so each field takes the value seen most often."""
    sightings: dict[str, list[Observation]] = defaultdict(list)
    for observation in observations:
        if product_id := slugify(observation.name):
            sightings[product_id].append(observation)

    products = {product["id"]: product for product in layout["products"]}
    for product_id, seen in sightings.items():
        (node_id, side), _ = Counter((o.node_id, o.side) for o in seen).most_common(1)[0]
        prices = Counter(o.price for o in seen if o.price is not None).most_common(1)
        existing = products.get(product_id, {})
        products[product_id] = {
            "id": product_id,
            "name": seen[0].name,
            "imageUrl": placeholder_image(seen[0].name),
            **existing,
            "category": Counter(o.category for o in seen).most_common(1)[0][0],
            "price": prices[0][0] if prices else existing.get("price"),
            "nodeId": node_id,
            "side": side,
        }
    return {**layout, "products": list(products.values())}


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Fill a store layout's product catalogue from a walkthrough video.",
        epilog="See the top of this file for how to record the video and prepare the inputs.",
    )
    parser.add_argument("--video", type=Path, required=True)
    parser.add_argument("--layout", type=Path, required=True)
    parser.add_argument("--route", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--srt", type=Path)
    parser.add_argument("--work-dir", type=Path, default=Path("walkthroughs/latest"))
    parser.add_argument("--interval", type=float, default=2.0, help="seconds between keyframes")
    parser.add_argument("--extract-audio", action="store_true", help="also save the narration as WAV")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="stop before calling the model")
    mode.add_argument("--reuse-observations", action="store_true", help="skip the video and the model")
    args = parser.parse_args()

    layout = json.loads(args.layout.read_text(encoding="utf-8"))
    observations_path = args.work_dir / "observations.json"

    if args.reuse_observations:
        saved = json.loads(observations_path.read_text(encoding="utf-8"))
        observations = [Observation(**item) for item in saved]
    else:
        graph = StoreGraph(layout)
        route = load_route(args.route, graph)
        cues = load_srt(args.srt) if args.srt else []
        if args.extract_audio:
            extract_audio(args.video, args.work_dir / "narration.wav")
        keyframes = extract_keyframes(args.video, args.work_dir / "frames", args.interval)
        located = [(f, position) for f in keyframes if (position := locate(f.seconds, route, graph))]
        print(f"{len(keyframes)} keyframes, {len(located)} beside a shelf")
        if args.dry_run:
            for frame, position in located:
                print(f"  {frame.path.name} at {frame.seconds:.1f}s: {position.node_id}")
            return
        observations = observe(located, cues, layout, graph)
        observations_path.write_text(
            json.dumps([asdict(o) for o in observations], indent=2, ensure_ascii=False), encoding="utf-8"
        )

    store = merge_products(layout, observations)
    args.out.write_text(json.dumps(store, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(store['products'])} products to {args.out}. Run `npm test` to validate the layout.")


if __name__ == "__main__":
    main()
