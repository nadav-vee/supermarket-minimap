import type { Heading, Market, Placement, Point, Stall } from '../types/market';
import { distance, headingVector, turnBetween } from './geometry';

/**
 * Stall coordinates: `u` metres to the right and `v` metres inwards from the middle of the
 * front edge, as seen by a shopper facing the stall.
 */
export interface StallFrame {
  inward: Heading;
  toMap: (u: number, v: number) => Point;
  toStall: (p: Point) => { u: number; v: number };
}

export function stallFrame(stall: Pick<Stall, 'x' | 'y' | 'facing'>): StallFrame {
  const inward = stall.facing + 180;
  const i = headingVector(inward);
  const r = headingVector(inward + 90);
  return {
    inward,
    toMap: (u, v) => ({ x: stall.x + r.x * u + i.x * v, y: stall.y + r.y * u + i.y * v }),
    toStall: (p) => {
      const dx = p.x - stall.x;
      const dy = p.y - stall.y;
      return { u: dx * r.x + dy * r.y, v: dx * i.x + dy * i.y };
    },
  };
}

const SHELF_HEIGHTS = { 1: 0.35, 2: 0.85, 3: 1.35, 4: 1.85 } as const;

/** Depth of the seller's counter. */
export const counterDepth = (stall: Stall): number => (stall.kind === 'stall' ? 0.6 : Math.max(1.2, stall.depth - 1.2));

/** Exact spot of a product: stall coordinates plus height above the floor. */
export function placementSpot(stall: Stall, placement: Placement): { u: number; v: number; height: number } {
  const half = stall.width / 2;
  const clampV = (v: number) => Math.min(stall.depth - 0.3, Math.max(0.3, v));
  if (placement.type === 'crate') return { u: placement.across * (half - 0.35), v: 0.35, height: 0.85 };
  if (placement.type === 'counter') return { u: 0, v: counterDepth(stall), height: 1.1 };
  const height = SHELF_HEIGHTS[placement.level];
  if (placement.side === 'back') {
    return { u: Math.min(half - 0.3, Math.max(0.3 - half, placement.along - half)), v: stall.depth - 0.25, height };
  }
  return { u: (placement.side === 'right' ? 1 : -1) * (half - 0.25), v: clampV(placement.along), height };
}

/** How far inside the shop the shopper stands to pick this up; 0 means at the front, in the street. */
export function standingDepth(stall: Stall, placement: Placement): number {
  if (stall.kind === 'stall' || placement.type === 'crate') return 0;
  const { v } = placementSpot(stall, placement);
  return Math.min(stall.depth - 1, Math.max(0.5, placement.type === 'counter' || placement.side === 'back' ? v - 1 : v));
}

export interface Neighbor {
  stall: Stall;
  side: 'right' | 'left' | 'opposite';
  meters: number;
}

const NEIGHBOR_RANGE = 26;

/** Who is next to a stall, for a shopper facing it. */
export function neighborsOf(market: Market, stall: Stall): Neighbor[] {
  const frame = stallFrame(stall);
  const nearest: Partial<Record<Neighbor['side'], Neighbor>> = {};
  for (const other of market.stalls) {
    if (other.id === stall.id || distance(other, stall) > NEIGHBOR_RANGE) continue;
    const { u, v } = frame.toStall(other);
    const turn = Math.abs(turnBetween(stall.facing, other.facing));
    let side: Neighbor['side'];
    if (turn < 35 && Math.abs(v) < 2) side = u > 0 ? 'right' : 'left';
    else if (turn > 145 && Math.abs(u) < 5 && v < 0) side = 'opposite';
    else continue;
    const meters = Math.max(0, side === 'opposite' ? -v : Math.abs(u) - (stall.width + other.width) / 2);
    if (meters < (nearest[side]?.meters ?? Infinity)) nearest[side] = { stall: other, side, meters };
  }
  return (['right', 'left', 'opposite'] as const).flatMap((side) => nearest[side] ?? []);
}
