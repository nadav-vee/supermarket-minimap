import type { Market, Point, Product, Stall } from '../types/market';
import type { Camera, Point3 } from '../utils/camera';
import { distance, headingBetween, headingVector, pointAlong } from '../utils/geometry';
import { counterDepth, placementSpot, stallFrame } from '../utils/stallSpace';
import { streetWalls } from '../utils/streetWalls';
import { SIGN_FONT, UI_FONT, shade } from './theme';

type Context = CanvasRenderingContext2D;

const SIGHT = 48;
const DETAIL_SIGHT = 15;
const WALL_HEIGHT = 5.2;
const OPENING_HEIGHT = 2.45;
const SIGN_TOP = 3.15;

function fill(c: Context, camera: Camera, points: readonly Point3[], style: string, stroke?: string) {
  const shape = camera.polygon(points);
  if (shape.length < 3) return false;
  c.beginPath();
  for (const [i, p] of shape.entries()) (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y));
  c.closePath();
  c.fillStyle = style;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = 1;
    c.stroke();
  }
  return true;
}

const at = (p: Point, z: number): Point3 => [p.x, p.y, z];

/**
 * The market as the camera would see it, drawn from the map: streets, walls and every stall
 * with its own sign and goods colours. Stands in for the camera picture in the demo.
 */
export function drawScene(c: Context, camera: Camera, market: Market, products: ReadonlyMap<string, Product>) {
  const { width, height, horizon, position } = camera;
  const sky = c.createLinearGradient(0, Math.min(0, horizon - height * 0.6), 0, Math.max(1, horizon));
  sky.addColorStop(0, '#5d7f9c');
  sky.addColorStop(1, '#cfd6d3');
  c.fillStyle = sky;
  c.fillRect(0, 0, width, height);
  const floor = c.createLinearGradient(0, horizon, 0, Math.max(horizon + 1, height));
  floor.addColorStop(0, '#6d675f');
  floor.addColorStop(1, '#4c4843');
  c.fillStyle = floor;
  c.fillRect(0, Math.max(0, horizon), width, height);

  for (const street of market.streets) drawPaving(c, camera, street);

  const things: { gap: number; draw: () => void }[] = [];
  for (const { a, b } of streetWalls(market)) {
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const gap = distance(middle, position);
    if (gap > SIGHT) continue;
    things.push({
      gap,
      draw: () => {
        const dim = -Math.min(0.55, gap / 80);
        fill(c, camera, [at(a, 0), at(b, 0), at(b, WALL_HEIGHT), at(a, WALL_HEIGHT)], shade('#c9b99a', dim), shade('#b3a283', dim));
        if (gap < 22) {
          fill(c, camera, [at(a, 0.05), at(b, 0.05), at(b, 2.5), at(a, 2.5)], shade('#87908f', dim));
          for (let z = 0.35; z < 2.5; z += 0.35) fill(c, camera, [at(a, z), at(b, z), at(b, z + 0.04), at(a, z + 0.04)], shade('#6d7675', dim));
        }
      },
    });
  }
  for (const stall of market.stalls) {
    const gap = distance(stall, position);
    if (gap < SIGHT) things.push({ gap: isInside(stall, position) ? -1 : gap, draw: () => drawStall(c, camera, stall, products, gap) });
  }
  things.sort((a, b) => b.gap - a.gap);
  for (const { draw } of things) draw();

  const covered = market.streets.filter((s) => s.covered);
  for (const street of covered) drawRoofLights(c, camera, street);
}

export function isInside(stall: Stall, p: Point): boolean {
  const { u, v } = stallFrame(stall).toStall(p);
  return v > 0.05 && v < stall.depth && Math.abs(u) < stall.width / 2;
}

/** Calls back for evenly spaced spots along a street that are close enough to see. */
function alongStreet(camera: Camera, street: Market['streets'][number], every: number, sight: number, visit: (p: Point, along: Point, side: Point) => void) {
  for (let i = 1; i < street.points.length; i++) {
    const a = street.points[i - 1]!;
    const b = street.points[i]!;
    const length = distance(a, b);
    const along = headingVector(headingBetween(a, b));
    for (let m = 0; m < length; m += every) {
      const p = { x: a.x + along.x * m, y: a.y + along.y * m };
      if (distance(p, camera.position) < sight) visit(p, along, { x: -along.y * (street.width / 2), y: along.x * (street.width / 2) });
    }
  }
}

function drawPaving(c: Context, camera: Camera, street: Market['streets'][number]) {
  alongStreet(camera, street, 1.2, 26, (p, along, side) => {
    const q = { x: p.x + along.x * 0.05, y: p.y + along.y * 0.05 };
    fill(c, camera, [[p.x - side.x, p.y - side.y, 0], [p.x + side.x, p.y + side.y, 0], [q.x + side.x, q.y + side.y, 0], [q.x - side.x, q.y - side.y, 0]], 'rgba(20,18,16,.35)');
  });
}

function drawRoofLights(c: Context, camera: Camera, street: Market['streets'][number]) {
  alongStreet(camera, street, 6, 40, (p, along, side) => {
    const q = { x: p.x + along.x * 0.5, y: p.y + along.y * 0.5 };
    const s = { x: side.x * 0.35, y: side.y * 0.35 };
    fill(c, camera, [[p.x - s.x, p.y - s.y, 5], [p.x + s.x, p.y + s.y, 5], [q.x + s.x, q.y + s.y, 5], [q.x - s.x, q.y - s.y, 5]], 'rgba(255,250,232,.9)');
  });
}

function drawStall(c: Context, camera: Camera, stall: Stall, products: ReadonlyMap<string, Product>, gap: number) {
  const frame = stallFrame(stall);
  const p3 = (u: number, v: number, z: number): Point3 => at(frame.toMap(u, v), z);
  const quad = (points: readonly Point3[], color: string, stroke?: string) => fill(c, camera, points, color, stroke);
  const eye = frame.toStall(camera.position);
  const inside = isInside(stall, camera.position);
  if (!inside && eye.v >= 0) return; // Seen from behind: other walls cover it.

  const half = stall.width / 2;
  const { depth, look } = stall;
  const dim = -Math.min(0.5, gap / 90);
  const goods = look.goodsColors.length > 0 ? look.goodsColors : ['#c9a35a'];
  const detailed = gap < DETAIL_SIGHT;
  const ceiling = inside ? 2.8 : OPENING_HEIGHT;

  c.save();
  if (!inside) {
    const opening = camera.polygon([p3(-half, 0, 0), p3(half, 0, 0), p3(half, 0, OPENING_HEIGHT), p3(-half, 0, OPENING_HEIGHT)]);
    c.beginPath();
    for (const [i, p] of opening.entries()) (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y));
    c.clip();
  }
  quad([p3(-half, 0, 0), p3(half, 0, 0), p3(half, depth, 0), p3(-half, depth, 0)], shade('#8a8078', dim));
  if (inside) quad([p3(-half, 0, ceiling), p3(half, 0, ceiling), p3(half, depth, ceiling), p3(-half, depth, ceiling)], '#d8d2c4');
  quad([p3(-half, depth, 0), p3(half, depth, 0), p3(half, depth, ceiling), p3(-half, depth, ceiling)], shade('#6e645a', dim));
  if (eye.u < half) quad([p3(half, 0, 0), p3(half, depth, 0), p3(half, depth, ceiling), p3(half, 0, ceiling)], shade('#85796c', dim));
  if (eye.u > -half) quad([p3(-half, 0, 0), p3(-half, depth, 0), p3(-half, depth, ceiling), p3(-half, 0, ceiling)], shade('#85796c', dim));

  if (stall.kind === 'shop' && (inside || detailed)) {
    const step = inside || gap < 7 ? 0.32 : 0.7;
    const shelf = (place: (along: number, out: number, z: number) => Point3, length: number, seed: number) => {
      for (const [row, z] of [0.2, 0.7, 1.2, 1.7].entries()) {
        for (let m = 0.3, k = seed + row; m < length - 0.2; m += step, k++) {
          const tall = 0.2 + ((k * 7) % 4) * 0.04;
          quad([place(m, 0.12, z), place(m + step * 0.86, 0.12, z), place(m + step * 0.86, 0.12, z + tall), place(m, 0.12, z + tall)], shade(goods[k % goods.length]!, dim + ((k * 5) % 3) * 0.06), 'rgba(0,0,0,.25)');
        }
        quad([place(0.2, 0.32, z), place(length - 0.1, 0.32, z), place(length - 0.1, 0.32, z - 0.06), place(0.2, 0.32, z - 0.06)], '#d9d4c9');
      }
    };
    shelf((m, out, z) => p3(m - half, depth - out, z), stall.width, 0);
    if (eye.u < half) shelf((m, out, z) => p3(half - out, m, z), depth, 1);
    if (eye.u > -half) shelf((m, out, z) => p3(out - half, m, z), depth, 2);
  }

  if (stall.kind === 'stall' || stall.offers.some((o) => o.placement.type === 'counter')) {
    const v = counterDepth(stall) + 0.75;
    if (detailed && v < depth) drawSeller(c, camera, p3(half * 0.45, v, 0), p3(half * 0.45, v, 1.72), look.signColor);
  }
  if (stall.offers.some((o) => o.placement.type === 'counter')) {
    const v = counterDepth(stall);
    const w = stall.kind === 'stall' ? half : half * 0.8;
    quad([p3(-w, v - 0.3, 0), p3(w, v - 0.3, 0), p3(w, v - 0.3, 0.8), p3(-w, v - 0.3, 0.8)], shade(look.signColor, dim - 0.1));
    quad([p3(-w, v - 0.3, 0.8), p3(w, v - 0.3, 0.8), p3(w, v + 0.3, 1.15), p3(-w, v + 0.3, 1.15)], 'rgba(214,232,236,.92)');
  }
  c.restore();

  const crated = stall.offers.filter((o) => o.placement.type === 'crate' || (o.placement.type === 'counter' && stall.kind === 'stall'));
  if (stall.kind === 'stall' || crated.length > 0) {
    const back = stall.kind === 'stall' ? half : half * 0.95;
    // A shop keeps its doorway clear: crates stand at the sides.
    const spans = stall.kind === 'stall' ? [[-back, back]] : [[-back, -0.55], [0.55, back]];
    for (const [from, to] of spans) {
      quad([p3(from!, 0.02, 0), p3(to!, 0.02, 0), p3(to!, 0.02, 0.62), p3(from!, 0.02, 0.62)], shade('#8f6a42', dim), 'rgba(0,0,0,.3)');
      quad([p3(from!, 0.02, 0.62), p3(to!, 0.02, 0.62), p3(to!, 0.75, 0.95), p3(from!, 0.75, 0.95)], shade(goods[0]!, dim - 0.25));
    }
    if (detailed) {
      for (const offer of crated) {
        const spot = offer.placement.type === 'counter'
          ? { u: (crated.indexOf(offer) + 0.5) * (stall.width / crated.length) - half }
          : placementSpot(stall, offer.placement);
        const u = stall.kind === 'shop' && Math.abs(spot.u) < 0.75 ? Math.sign(spot.u || 1) * 0.9 : spot.u;
        drawPile(c, camera, (du, dv, z) => p3(u + du, dv, z), products.get(offer.productId)?.emoji ?? '🧺', Math.min(0.5, stall.width / Math.max(3, crated.length)));
      }
    } else if (!inside) {
      const count = 8;
      for (let i = 0; i < count; i++) {
        const u = -half + (stall.width * (i + 0.5)) / count;
        if (stall.kind === 'shop' && Math.abs(u) < 0.6) continue;
        const dot = camera.project(p3(u, 0.35, 0.86));
        if (!dot) continue;
        c.beginPath();
        c.arc(dot.x, dot.y, dot.scale * 0.17, 0, Math.PI * 2);
        c.fillStyle = shade(goods[i % goods.length]!, dim);
        c.fill();
      }
    }
  }
  if (inside) return;

  quad([p3(-half, 0, SIGN_TOP), p3(half, 0, SIGN_TOP), p3(half, 0, WALL_HEIGHT), p3(-half, 0, WALL_HEIGHT)], shade('#c9b99a', dim), shade('#b3a283', dim));
  quad([p3(-half, 0, OPENING_HEIGHT), p3(half, 0, OPENING_HEIGHT), p3(half, 0, SIGN_TOP), p3(-half, 0, SIGN_TOP)], shade(look.signColor, dim * 0.6), 'rgba(0,0,0,.4)');
  drawSign(c, camera, p3(-half, -0.01, SIGN_TOP), p3(half, -0.01, SIGN_TOP), p3(-half, -0.01, OPENING_HEIGHT), stall);
  if (stall.kind === 'stall') {
    const strips = 8;
    for (let i = 0; i < strips; i++) {
      const u1 = -half + (stall.width * i) / strips;
      const u2 = u1 + stall.width / strips;
      quad([p3(u1, 0, OPENING_HEIGHT), p3(u2, 0, OPENING_HEIGHT), p3(u2, -0.7, OPENING_HEIGHT - 0.28), p3(u1, -0.7, OPENING_HEIGHT - 0.28)], shade(look.signColor, (i % 2 ? 0.6 : 0) + dim * 0.5));
    }
  }
}

function drawPile(c: Context, camera: Camera, place: (du: number, dv: number, z: number) => Point3, emoji: string, spread: number) {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const [dv, z] of [[0.62, 0.98], [0.4, 0.88], [0.18, 0.78]] as const) {
    for (const k of [-1, 0, 1]) {
      const spot = camera.project(place((k * spread) / 2.4, dv, z));
      if (!spot || spot.scale > 900) continue;
      c.font = `${Math.max(4, spot.scale * 0.2)}px ${UI_FONT}`;
      c.fillStyle = '#000';
      c.fillText(emoji, spot.x, spot.y);
    }
  }
}

function drawSeller(c: Context, camera: Camera, feet: Point3, top: Point3, apron: string) {
  const a = camera.project(feet);
  const b = camera.project(top);
  if (!a || !b) return;
  const s = b.scale;
  c.fillStyle = shade(apron, 0.25);
  c.beginPath();
  c.roundRect(b.x - s * 0.23, b.y + s * 0.3, s * 0.46, a.y - b.y - s * 0.3, s * 0.16);
  c.fill();
  c.fillStyle = '#4a3b33';
  c.beginPath();
  c.arc(b.x, b.y + s * 0.14, s * 0.13, 0, Math.PI * 2);
  c.fill();
}

/** Writes the stall's name on its sign, in the plane of the wall. */
function drawSign(c: Context, camera: Camera, topLeft: Point3, topRight: Point3, bottomLeft: Point3, stall: Stall) {
  const [o, r, d] = [camera.project(topLeft), camera.project(topRight), camera.project(bottomLeft)];
  if (!o || !r || !d) return;
  const across = Math.hypot(r.x - o.x, r.y - o.y);
  if (across < 26 || r.x <= o.x) return;
  const [w, h] = [400, (400 * (SIGN_TOP - OPENING_HEIGHT)) / stall.width];
  c.save();
  c.transform((r.x - o.x) / w, (r.y - o.y) / w, (d.x - o.x) / h, (d.y - o.y) / h, o.x, o.y);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  let size = h * 0.95;
  c.font = `700 ${size}px ${SIGN_FONT}`;
  size *= Math.min(1, (w * 0.92) / c.measureText(stall.name).width);
  c.font = `700 ${size}px ${SIGN_FONT}`;
  c.fillStyle = stall.look.signTextColor;
  c.fillText(stall.name, w / 2, h * 0.52);
  c.restore();
}

// ---------------------------------------------------------------------------
// Guidance drawn over the picture, camera or demo alike
// ---------------------------------------------------------------------------

const ROUTE_SIGHT = 15;

function glowing(c: Context, color: string, blur: number, draw: () => void) {
  c.save();
  c.shadowColor = color;
  c.shadowBlur = blur;
  c.fillStyle = c.strokeStyle = color;
  draw();
  c.restore();
}

/** Chevrons along the walk, then a curved arrow to a dot below the target. */
export function drawFloorGuide(c: Context, camera: Camera, path: readonly Point[], length: number, dot: Point, now: number, colors: { route: string; target: string }) {
  const end = Math.min(length - 0.9, ROUTE_SIGHT);
  for (let m = 1.4 + (((now / 900) % 1) * 1.3); m < end; m += 1.3) {
    const here = pointAlong(path, m);
    const before = pointAlong(path, m - 0.5);
    const after = pointAlong(path, m + 0.5);
    if (!here || !before || !after) continue;
    const f = headingVector(headingBetween(before.point, after.point));
    const place = (ahead: number, right: number): Point3 => [here.point.x + f.x * ahead - f.y * right, here.point.y + f.y * ahead + f.x * right, 0.02];
    const shape = camera.polygon([place(0.32, 0), place(-0.05, 0.42), place(-0.27, 0.42), place(0.08, 0), place(-0.27, -0.42), place(-0.05, -0.42)]);
    if (shape.length < 3) continue;
    c.globalAlpha = Math.min(1, (end - m) / 3 + 0.35);
    glowing(c, colors.route, 16, () => {
      c.beginPath();
      for (const [i, p] of shape.entries()) (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y));
      c.closePath();
      c.fill();
    });
    c.globalAlpha = 1;
  }

  if (length > ROUTE_SIGHT) return;
  const from = pointAlong(path, Math.max(0, length - 1));
  const last = path.at(-1);
  if (from && last && distance(from.point, dot) > 0.5) {
    const curve = Array.from({ length: 13 }, (_, i) => {
      const t = (i / 12) * 0.86;
      const mix = (k: 'x' | 'y') => (1 - t) ** 2 * from.point[k] + 2 * t * (1 - t) * last[k] + t * t * dot[k];
      return camera.project([mix('x'), mix('y'), 0.02]);
    });
    glowing(c, colors.route, 12, () => {
      for (let i = 1; i < curve.length; i++) {
        const [a, b] = [curve[i - 1], curve[i]];
        if (!a || !b) continue;
        c.lineWidth = Math.min(16, Math.max(3, b.scale * 0.07));
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
      }
      const [a, b] = [curve.at(-2), curve.at(-1)];
      if (a && b) drawHead(c, b, Math.atan2(b.y - a.y, b.x - a.x), Math.min(26, Math.max(9, b.scale * 0.2)));
    });
  }
  const spot = camera.project([dot.x, dot.y, 0.02]);
  if (spot) {
    glowing(c, colors.target, 14, () => {
      c.beginPath();
      c.arc(spot.x, spot.y, Math.min(16, Math.max(6, spot.scale * 0.11)), 0, Math.PI * 2);
      c.fill();
    });
  }
}

function drawHead(c: Context, tip: Point, angle: number, size: number) {
  c.save();
  c.translate(tip.x, tip.y);
  c.rotate(angle);
  c.beginPath();
  c.moveTo(size, 0);
  c.lineTo(-size * 0.4, size * 0.7);
  c.lineTo(-size * 0.4, -size * 0.7);
  c.closePath();
  c.fill();
  c.restore();
}

/** Corner brackets with a triangle above. Returns the box it drew, or null when out of sight. */
export function drawFrame(c: Context, camera: Camera, corners: readonly Point3[], minimum: number, color: string, now: number) {
  const points = corners.map((p) => camera.project(p));
  if (points.some((p) => p === null)) return null;
  const xs = points.map((p) => p!.x);
  const ys = points.map((p) => p!.y);
  const middle = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const w = Math.max(minimum, Math.max(...xs) - Math.min(...xs));
  const h = Math.max(minimum, Math.max(...ys) - Math.min(...ys));
  if (middle.x < -w / 2 || middle.x > camera.width + w / 2) return null;
  const [l, t, r, b] = [middle.x - w / 2, middle.y - h / 2, middle.x + w / 2, middle.y + h / 2];
  const arm = Math.min(w, h, 90) * 0.28;
  glowing(c, color, 8, () => {
    c.lineWidth = 4.5;
    c.lineJoin = c.lineCap = 'round';
    for (const [x, y, sx, sy] of [[l, t, 1, 1], [r, t, -1, 1], [l, b, 1, -1], [r, b, -1, -1]] as const) {
      c.beginPath();
      c.moveTo(x + sx * arm, y);
      c.lineTo(x, y);
      c.lineTo(x, y + sy * arm);
      c.stroke();
    }
    const y = t - 14 - 4 * Math.sin(now / 220);
    c.beginPath();
    c.moveTo(middle.x - 15, y - 20);
    c.lineTo(middle.x + 15, y - 20);
    c.lineTo(middle.x, y);
    c.closePath();
    c.fill();
  });
  return { left: l, top: t, right: r, bottom: b };
}

export function drawTag(c: Context, x: number, y: number, title: string, detail: string, accent: string) {
  c.font = `700 19px ${SIGN_FONT}`;
  const titleWidth = c.measureText(title).width;
  c.font = `500 12px ${UI_FONT}`;
  const w = Math.max(titleWidth, c.measureText(detail).width) + 20;
  const h = detail ? 42 : 28;
  c.fillStyle = 'rgba(13,20,28,.86)';
  c.strokeStyle = accent;
  c.lineWidth = 1.5;
  c.beginPath();
  c.roundRect(x - w / 2, y - h, w, h, 9);
  c.fill();
  c.stroke();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#fff';
  c.font = `700 19px ${SIGN_FONT}`;
  c.fillText(title, x, y - h + 15);
  if (!detail) return;
  c.fillStyle = accent;
  c.font = `500 12px ${UI_FONT}`;
  c.fillText(detail, x, y - 11);
}
