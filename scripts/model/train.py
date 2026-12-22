"""Trains the list reader and writes it as 8-bit whole numbers.

python3 scripts/model/train.py <data folder> <output .bin> [seconds]
Needs: pip install jax optax
"""
import json
import sys
import time

import jax
import jax.numpy as jnp
import numpy as np
import optax

data, out = sys.argv[1], sys.argv[2]
seconds = float(sys.argv[3]) if len(sys.argv) > 3 else 240
meta = json.load(open(f"{data}/meta.json"))
W, F = meta["words"], meta["features"]
x = np.fromfile(f"{data}/x.bin", np.uint16).reshape(-1, W, F)
tags = np.fromfile(f"{data}/tags.bin", np.int16).reshape(-1, W)
what = np.fromfile(f"{data}/what.bin", np.int16).reshape(-1, W)
PRODUCTS, STALLS = len(meta["products"]) + 1, len(meta["stalls"])  # +1: not sold here
BUCKETS, EMBED, HIDDEN, LAYERS = 4096, 48, 96, 3
HELD = 8000


def init(key):
    k = jax.random.split(key, LAYERS + 4)
    params = {"embed": jax.random.normal(k[0], (BUCKETS, EMBED)) * 0.1}
    for i in range(LAYERS):
        width = EMBED if i == 0 else HIDDEN
        params[f"conv{i}"] = jax.random.normal(k[i + 1], (3 * width, HIDDEN)) * (3 * width) ** -0.5
        params[f"bias{i}"] = jnp.zeros(HIDDEN)
    for j, (name, size) in enumerate([("tag", 4), ("product", PRODUCTS), ("stall", STALLS)]):
        # Classifiers also see the word itself, not only its surroundings.
        params[name] = jax.random.normal(k[LAYERS + 1 + j], (HIDDEN + EMBED, size)) * 0.05
        params[f"{name}_bias"] = jnp.zeros(size)
    return params


def forward(p, x, key=None):
    known = (x > 0)[..., None]
    if key is not None:  # Hide some letter groups, so that no single one decides.
        known = known & jax.random.bernoulli(key, 0.85, known.shape)
    words = (p["embed"][x] * known).sum(-2) / jnp.sqrt(jnp.maximum(known.sum(-2), 1))
    h = words
    for i in range(LAYERS):
        pad = jnp.pad(h, ((0, 0), (1, 1), (0, 0)))
        near = jnp.concatenate([pad[:, :-2], pad[:, 1:-1], pad[:, 2:]], -1)
        new = jax.nn.relu(near @ p[f"conv{i}"] + p[f"bias{i}"])
        h = new if i == 0 else h + new
    h = jnp.concatenate([h, words], -1)
    return {n: h @ p[n] + p[f"{n}_bias"] for n in ("tag", "product", "stall")}


def quantize(w):
    """One scale per row; 8 bits per weight."""
    scale = jnp.maximum(jnp.abs(w).max(-1, keepdims=True), 1e-8) / 127
    return jnp.round(w / scale), scale


def rounded(p):
    def one(w):
        if w.ndim < 2:
            return w
        q, s = quantize(w)
        return w + jax.lax.stop_gradient(q * s - w)  # Learns while rounded, so that rounding costs little.
    return jax.tree.map(one, p)


def loss(p, x, tags, what, key):
    o = forward(rounded(p), x, key)
    ce = optax.softmax_cross_entropy_with_integer_labels
    real, item, shop = tags >= 0, (tags == 1) | (tags == 2), tags == 3
    total = (ce(o["tag"], jnp.maximum(tags, 0)) * real).sum() / real.sum()
    total += (ce(o["product"], jnp.where(item, what, 0)) * item).sum() / jnp.maximum(item.sum(), 1)
    total += 0.5 * (ce(o["stall"], jnp.where(shop, what, 0)) * shop).sum() / jnp.maximum(shop.sum(), 1)
    return total


BATCH, STEPS = 384, int(sys.argv[4]) if len(sys.argv) > 4 else 6000
schedule = optax.warmup_cosine_decay_schedule(0, 3e-3, 200, STEPS, 3e-5)
opt = optax.chain(optax.clip_by_global_norm(1.0), optax.adamw(schedule, weight_decay=0.01))


@jax.jit
def step(p, s, x, tags, what, key):
    value, grads = jax.value_and_grad(loss)(p, x, tags, what, key)
    updates, s = opt.update(grads, s, p)
    return optax.apply_updates(p, updates), s, value


@jax.jit
def check(p, x, tags, what):
    o = forward(rounded(p), x)
    item, shop, real = (tags == 1) | (tags == 2), tags == 3, tags >= 0
    return ((o["tag"].argmax(-1) == tags) & real).sum() / real.sum(), ((o["product"].argmax(-1) == what) & item).sum() / item.sum(), ((o["stall"].argmax(-1) == what) & shop).sum() / shop.sum()


rng = np.random.default_rng(0)
key = jax.random.key(0)
params = init(key)
opt_state = opt.init(params)
started = time.time()
for n in range(STEPS):
    pick = rng.integers(HELD, len(x), BATCH)
    params, opt_state, value = step(params, opt_state, x[pick].astype(np.int32), tags[pick].astype(np.int32), what[pick].astype(np.int32), jax.random.fold_in(key, n))
    if n % 500 == 499 or n == STEPS - 1:
        scores = check(params, x[:HELD].astype(np.int32), tags[:HELD].astype(np.int32), what[:HELD].astype(np.int32))
        print(f"{n + 1} {time.time() - started:.0f}s loss {value:.3f} words {scores[0]:.3f} products {scores[1]:.3f} shops {scores[2]:.3f}", flush=True)
    if time.time() - started > seconds:
        sys.exit(f"Out of time after {n + 1} steps; raise the limit or lower the number of steps")

# File: header length (4 bytes), JSON header padded to 4 bytes, then the arrays in the order the header lists.
names = ["embed", *[f"{k}{i}" for i in range(LAYERS) for k in ("conv", "bias")], *[f"{n}{b}" for n in ("tag", "product", "stall") for b in ("", "_bias")]]
arrays, body = [], b""
for name in names:
    w = params[name]
    if w.ndim == 2:
        q, s = quantize(w)
        blob = np.asarray(s, "<f4").tobytes() + np.asarray(q, np.int8).tobytes()
    else:
        blob = np.asarray(w, "<f4").tobytes()
    arrays.append({"name": name, "shape": list(w.shape)})
    body += blob + b"\0" * (-len(blob) % 4)
header = json.dumps({"layers": LAYERS, "arrays": arrays, "products": meta["products"], "stalls": meta["stalls"]}, ensure_ascii=False).encode()
header += b" " * (-len(header) % 4)
with open(out, "wb") as f:
    f.write(len(header).to_bytes(4, "little") + header + body)
count = sum(int(np.prod(a["shape"])) for a in arrays)
print(f"{count} weights, {(4 + len(header) + len(body)) / 1024:.0f} KB")
