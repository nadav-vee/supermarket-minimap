import type { Market, Point } from '../types/market';
import { distance, headingBetween, headingVector, projectToSegment } from './geometry';
import { stallFrame } from './stallSpace';

export interface Wall {
  a: Point;
  b: Point;
}

const PIECE = 2;
const cache = new WeakMap<Market, Wall[]>();

/** Plain wall along the streets wherever there is no stall and no other street opens up. */
export function streetWalls(market: Market): Wall[] {
  const cached = cache.get(market);
  if (cached) return cached;
  const isOpen = (p: Point, streetId: string) =>
    market.streets.some((s) => s.id !== streetId && s.points.some((b, i) => i > 0 && projectToSegment(p, s.points[i - 1]!, b).gap < s.width / 2 + 0.2));
  const frames = market.stalls.map((s) => ({ s, frame: stallFrame(s) }));
  const hasStall = (p: Point) =>
    frames.some(({ s, frame }) => {
      const { u, v } = frame.toStall(p);
      return Math.abs(u) < s.width / 2 && Math.abs(v) < 1.2;
    });
  const walls: Wall[] = [];
  for (const street of market.streets) {
    for (let i = 1; i < street.points.length; i++) {
      const start = street.points[i - 1]!;
      const end = street.points[i]!;
      const length = distance(start, end);
      const along = headingVector(headingBetween(start, end));
      const pieces = Math.max(1, Math.round(length / PIECE));
      for (const side of [-1, 1]) {
        const at = (k: number): Point => ({
          x: start.x + (along.x * length * k) / pieces - along.y * side * (street.width / 2 + 0.05),
          y: start.y + (along.y * length * k) / pieces + along.x * side * (street.width / 2 + 0.05),
        });
        for (let k = 0; k < pieces; k++) {
          const middle = at(k + 0.5);
          if (!isOpen(middle, street.id) && !hasStall(middle)) walls.push({ a: at(k), b: at(k + 1) });
        }
      }
    }
  }
  cache.set(market, walls);
  return walls;
}
