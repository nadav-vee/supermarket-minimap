import type { Heading, Market, Placement, Point, Product, Stall } from '../types/market';
import { formatAmount, formatMeters } from './format';
import { distance, headingBetween, pathLength, pointAlong, projectToSegment, turnBetween } from './geometry';

export type Direction = 'straight' | 'right' | 'left' | 'back' | 'here';

export interface Guidance {
  text: string;
  direction: Direction;
  /** Close enough to look for the product instead of walking on. */
  arrived: boolean;
}

export const ARRIVAL_METERS = 1.3;
const BEND_DEGREES = 35;
/** A last bend this close to the end is the turn towards the stall itself. */
const FINAL_BEND_METERS = 9;

const sideOf = (turn: number): Direction =>
  Math.abs(turn) < 35 ? 'straight' : Math.abs(turn) > 135 ? 'back' : turn > 0 ? 'right' : 'left';

const TURN_TEXT = { right: 'ימינה', left: 'שמאלה' } as const;
const SIDE_TEXT = { right: 'מימין', left: 'משמאל' } as const;
const HERE_TEXT: Record<Exclude<Direction, 'here'>, string> = {
  straight: 'ממש לפניכם',
  right: 'מימינכם',
  left: 'משמאלכם',
  back: 'מאחוריכם',
};

export function streetAt(market: Market, point: Point): string | null {
  let best: { name: string; gap: number } | null = null;
  for (const street of market.streets) {
    for (let i = 1; i < street.points.length; i++) {
      const { gap } = projectToSegment(point, street.points[i - 1]!, street.points[i]!);
      if (gap <= street.width / 2 + 0.5 && (!best || gap < best.gap)) best = { name: street.name, gap };
    }
  }
  return best?.name ?? null;
}

/** First real change of direction on a path. */
export function nextBend(path: readonly Point[]): { meters: number; turn: number } | null {
  const total = pathLength(path);
  let walked = 0;
  for (let i = 1; i < path.length - 1; i++) {
    walked += distance(path[i - 1]!, path[i]!);
    // Compared over a stretch, so a street that curves in small steps does not count as a turn.
    const before = headingBetween(pointAlong(path, Math.max(0, walked - 1.5))!.point, path[i]!);
    const after = headingBetween(path[i]!, pointAlong(path, Math.min(total, walked + 1.5))!.point);
    const turn = turnBetween(before, after);
    if (walked > 0.3 && Math.abs(turn) > BEND_DEGREES) return { meters: walked, turn };
  }
  return null;
}

export function guide(
  market: Market,
  path: readonly Point[],
  heading: Heading,
  /** Where the product, or the stall, really is; the path ends in front of it. */
  spot: Point,
): Guidance {
  const total = pathLength(path);
  if (path.length === 0 || total < ARRIVAL_METERS) {
    const at = path[0] ?? spot;
    const side = sideOf(turnBetween(heading, headingBetween(at, spot))) as Exclude<Direction, 'here'>;
    return { text: HERE_TEXT[side], direction: side === 'straight' ? 'here' : side, arrived: true };
  }
  const ahead = turnBetween(heading, headingBetween(path[0]!, pointAlong(path, Math.min(2, total))!.point));
  if (Math.abs(ahead) > 125) return { text: 'הסתובבו לאחור', direction: 'back', arrived: false };
  const bend = nextBend(path);
  if (Math.abs(ahead) > 50) {
    const side = ahead > 0 ? 'right' : 'left';
    return { text: `פנו ${TURN_TEXT[side]}`, direction: side, arrived: false };
  }
  if (!bend) return { text: `ישר עוד ${formatMeters(total)}`, direction: 'straight', arrived: false };
  const side = bend.turn > 0 ? 'right' : 'left';
  if (total - bend.meters <= FINAL_BEND_METERS && !nextBend([pointAlong(path, bend.meters)!.point, ...restAfter(path, bend.meters)])) {
    return { text: `עוד ${formatMeters(bend.meters)} ${SIDE_TEXT[side]}`, direction: side, arrived: false };
  }
  const street = streetAt(market, pointAlong(path, Math.min(total, bend.meters + 5))!.point);
  const into = street ? `, ל${street}` : '';
  return bend.meters < 3
    ? { text: `פנו ${TURN_TEXT[side]}${into}`, direction: side, arrived: false }
    : { text: `בעוד ${formatMeters(bend.meters)} ${TURN_TEXT[side]}${into}`, direction: 'straight', arrived: false };
}

/** The vertices left after walking `meters`. */
function restAfter(path: readonly Point[], meters: number): Point[] {
  let walked = 0;
  return path.filter((p, i) => {
    if (i > 0) walked += distance(path[i - 1]!, p);
    return walked > meters + 1e-6;
  });
}

const LEVELS = { 1: 'במדף התחתון', 2: 'במדף השני מלמטה', 3: 'במדף בגובה העיניים', 4: 'במדף העליון' } as const;

/** Where to look, or what to say, once in front of the product. */
export function describePlacement(placement: Placement, product: Product, amount: number): string {
  if (placement.type === 'counter') return `בקשו מהמוכר: ${formatAmount(amount, product)} ${product.name}`;
  if (placement.type === 'crate') {
    const where = Math.abs(placement.across) < 0.25 ? 'באמצע' : placement.across > 0 ? 'בצד ימין' : 'בצד שמאל';
    return `בארגז בחזית, ליד המוכר, ${where}`;
  }
  const wall = { right: 'בקיר הימני', left: 'בקיר השמאלי', back: 'בקיר האחורי' }[placement.side];
  return `${LEVELS[placement.level]}, ${wall}`;
}

export function describeStall(market: Market, stall: Stall): string {
  const street = market.streets.find((s) => s.id === stall.streetId)?.name ?? '';
  return [stall.category, street].filter(Boolean).join(' · ');
}
