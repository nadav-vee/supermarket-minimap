import type { Heading, Point } from '../types/market';

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

export const lerp = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

export const headingBetween = (from: Point, to: Point): Heading =>
  (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;

export const headingVector = (heading: Heading): Point => {
  const radians = (heading * Math.PI) / 180;
  return { x: Math.cos(radians), y: Math.sin(radians) };
};

/** Signed turn from one heading to another in (-180, 180]; positive is to the right. */
export const turnBetween = (from: Heading, to: Heading): number => {
  const turn = (((to - from) % 360) + 360) % 360;
  return turn > 180 ? turn - 360 : turn;
};

export const move = (from: Point, heading: Heading, meters: number): Point => {
  const v = headingVector(heading);
  return { x: from.x + v.x * meters, y: from.y + v.y * meters };
};

export function projectToSegment(p: Point, a: Point, b: Point): { point: Point; t: number; gap: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
  const point = { x: a.x + dx * t, y: a.y + dy * t };
  return { point, t, gap: distance(p, point) };
}

/** Crossing of two segments, as positions 0..1 along each, or null. */
export function crossSegments(a: Point, b: Point, c: Point, d: Point): { t: number; u: number } | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const determinant = rx * sy - ry * sx;
  if (Math.abs(determinant) < 1e-9) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / determinant;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / determinant;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u } : null;
}

export const pathLength = (path: readonly Point[]): number =>
  path.reduce((sum, p, i) => (i === 0 ? 0 : sum + distance(path[i - 1]!, p)), 0);

/** The point `meters` along a path, with the direction of travel there. */
export function pointAlong(path: readonly Point[], meters: number): { point: Point; heading: Heading } | null {
  if (path.length === 0) return null;
  let left = Math.max(0, meters);
  let heading = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const length = distance(a, b);
    if (length === 0) continue;
    heading = headingBetween(a, b);
    if (left <= length) return { point: lerp(a, b, left / length), heading };
    left -= length;
  }
  return { point: path[path.length - 1]!, heading };
}
