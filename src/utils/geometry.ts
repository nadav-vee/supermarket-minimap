import type { Point, ProductLocation, Rect, ShelfSide, StoreLayout, StoreNode } from '../types/store';

const EPSILON = 1e-9;

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Heading from a to b in degrees, 0 = right, clockwise on screen. */
export function headingBetween(a: Point, b: Point): number {
  return ((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 360) % 360;
}

export function headingVector(heading: number): Point {
  const radians = (heading * Math.PI) / 180;
  return { x: Math.cos(radians), y: Math.sin(radians) };
}

/** Closest point to `p` on segment ab. `t` is how far along the segment it is, 0..1. */
export function projectToSegment(p: Point, a: Point, b: Point): { point: Point; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const raw = lengthSquared === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared;
  const t = Math.min(1, Math.max(0, raw));
  return { point: { x: a.x + dx * t, y: a.y + dy * t }, t };
}

/** True when segment ab passes through the inside of the rectangle. Touching an edge is allowed. */
export function segmentCrossesRect(a: Point, b: Point, rect: Rect): boolean {
  let enter = 0;
  let exit = 1;
  const axes: [number, number, number, number][] = [
    [a.x, b.x - a.x, rect.x, rect.x + rect.width],
    [a.y, b.y - a.y, rect.y, rect.y + rect.height],
  ];
  for (const [start, delta, min, max] of axes) {
    if (Math.abs(delta) < EPSILON) {
      if (start <= min + EPSILON || start >= max - EPSILON) return false;
      continue;
    }
    const t1 = (min - start) / delta;
    const t2 = (max - start) / delta;
    enter = Math.max(enter, Math.min(t1, t2));
    exit = Math.min(exit, Math.max(t1, t2));
  }
  return exit - enter > EPSILON;
}

export const hasLineOfSight = (a: Point, b: Point, obstacles: readonly Rect[]): boolean =>
  !obstacles.some((rect) => segmentCrossesRect(a, b, rect));

/** True when a person of the given radius can stand at `p`. */
export function isWalkable(store: StoreLayout, p: Point, radius = 0.25): boolean {
  const { width, height } = store.metadata.floorplanDimensions;
  if (p.x < radius || p.y < radius || p.x > width - radius || p.y > height - radius) return false;
  return !store.shelves.some(
    (s) =>
      p.x > s.x - radius &&
      p.x < s.x + s.width + radius &&
      p.y > s.y - radius &&
      p.y < s.y + s.height + radius,
  );
}

/** Moves in small steps, sliding along shelves instead of passing through them. */
export function moveWithCollisions(store: StoreLayout, from: Point, delta: Point): Point {
  const steps = Math.max(1, Math.ceil(Math.hypot(delta.x, delta.y) / 0.2));
  const step = { x: delta.x / steps, y: delta.y / steps };
  let current = from;
  for (let i = 0; i < steps; i++) {
    const next = [
      { x: current.x + step.x, y: current.y + step.y },
      { x: current.x + step.x, y: current.y },
      { x: current.x, y: current.y + step.y },
    ].find((candidate) => isWalkable(store, candidate));
    if (!next) break;
    current = next;
  }
  return current;
}

export interface PathProgress {
  position: Point;
  heading: number | null;
  /** Waypoints still ahead, starting at `position`. Length 1 means the path is finished. */
  remaining: Point[];
  travelled: number;
}

export function advanceAlongPath(path: readonly Point[], amount: number): PathProgress {
  const [first, ...rest] = path;
  if (!first) throw new Error('Cannot advance along an empty path');
  let position = first;
  let heading: number | null = null;
  let budget = amount;
  let travelled = 0;
  while (rest.length > 0) {
    const next = rest[0]!;
    const length = distance(position, next);
    if (length > EPSILON) heading = headingBetween(position, next);
    if (length > budget) {
      const t = budget / length;
      position = { x: position.x + (next.x - position.x) * t, y: position.y + (next.y - position.y) * t };
      travelled += budget;
      break;
    }
    position = next;
    budget -= length;
    travelled += length;
    rest.shift();
  }
  return { position, heading, remaining: [position, ...rest], travelled };
}

export const pathLength = (path: readonly Point[]): number =>
  path.reduce((sum, p, i) => (i === 0 ? 0 : sum + distance(path[i - 1]!, p)), 0);

/** Which hand the shelf is on for someone walking with `approachHeading`. */
export function sideForApproach(
  location: ProductLocation,
  node: StoreNode,
  approachHeading: number | null,
): ShelfSide {
  if (node.heading === undefined || approachHeading === null) return location.side;
  const a = headingVector(node.heading);
  const b = headingVector(approachHeading);
  const walkingAgainstAisle = a.x * b.x + a.y * b.y < -0.1;
  if (!walkingAgainstAisle) return location.side;
  return location.side === 'left' ? 'right' : 'left';
}

/** Unit vector on the floorplan from the node towards the shelf holding the product. */
export function shelfDirection(location: ProductLocation, node: StoreNode): Point {
  if (node.heading === undefined) return { x: 0, y: 0 };
  return headingVector(node.heading + (location.side === 'right' ? 90 : -90));
}
