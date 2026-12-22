import type { Market, Offer, Point, Stall } from '../types/market';
import { pathLength } from './geometry';
import { StallDistances, routeThrough, type Place } from './routing';

export type PlanMode = 'balanced' | 'cheap' | 'short';

/** What a metre of walking and one more stall are worth, in shekels. */
const TRADE_OFF: Record<PlanMode, { perMeter: number; perStop: number }> = {
  balanced: { perMeter: 0.04, perStop: 2 },
  cheap: { perMeter: 0.004, perStop: 0.2 },
  short: { perMeter: 0.4, perStop: 8 },
};

const WALKING_SPEED = 0.9; // m/s, among other shoppers
const SECONDS_PER_STOP = 75;
const SECONDS_PER_ITEM = 25;

export interface PlanItem {
  id: string;
  productId: string;
  amount: number;
  /** Set when the shopper chose the stall. */
  stallId?: string;
}

export interface PlanStop {
  stallId: string;
  itemIds: string[];
}

export interface ShoppingPlan {
  stops: PlanStop[];
  /** Items nobody in the market sells. */
  missing: string[];
  total: number;
  hasEstimates: boolean;
  meters: number;
  seconds: number;
  path: Point[];
}

export const offersFor = (market: Market, productId: string): { stall: Stall; offer: Offer }[] =>
  market.stalls.flatMap((stall) => {
    const offer = stall.offers.find((o) => o.productId === productId);
    return offer ? [{ stall, offer }] : [];
  });

export const estimateSeconds = (meters: number, stops: number, items: number): number =>
  meters / WALKING_SPEED + stops * SECONDS_PER_STOP + items * SECONDS_PER_ITEM;

/**
 * Picks a stall for every item and an order to visit them, trading price against walking.
 * Starts from the cheapest offers and keeps any change that lowers the overall cost.
 */
export function planShopping(
  market: Market,
  items: readonly PlanItem[],
  start: Place,
  mode: PlanMode = 'balanced',
): ShoppingPlan {
  const distances = new StallDistances(market, start);
  const { perMeter, perStop } = TRADE_OFF[mode];
  const choices = new Map<string, Map<string, Offer>>();
  const missing: string[] = [];
  for (const item of items) {
    const offers = offersFor(market, item.productId).filter(({ stall }) => distances.isReachable(stall.id));
    const pinned = offers.filter(({ stall }) => stall.id === item.stallId);
    const usable = pinned.length > 0 ? pinned : offers;
    if (usable.length === 0) missing.push(item.id);
    else choices.set(item.id, new Map(usable.map(({ stall, offer }) => [stall.id, offer])));
  }
  const available = items.filter((i) => choices.has(i.id));
  const priceAt = (item: PlanItem, stallId: string) => choices.get(item.id)!.get(stallId)!.price * item.amount;

  const walking = new Map<string, number>();
  const costOf = (picked: ReadonlyMap<string, string>) => {
    const stalls = [...new Set(picked.values())].sort();
    const key = stalls.join();
    let meters = walking.get(key);
    if (meters === undefined) walking.set(key, (meters = distances.order(stalls, { quick: true }).cost));
    const price = available.reduce((sum, item) => sum + priceAt(item, picked.get(item.id)!), 0);
    return price + meters * perMeter + stalls.length * perStop;
  };

  let picked = new Map(
    available.map((item) => {
      const cheapest = [...choices.get(item.id)!].reduce((a, b) => (b[1].price < a[1].price ? b : a));
      return [item.id, cheapest[0]];
    }),
  );
  let cost = costOf(picked);
  const keepIfBetter = (candidate: Map<string, string>) => {
    const next = costOf(candidate);
    if (next >= cost - 1e-6) return false;
    picked = candidate;
    cost = next;
    return true;
  };
  for (let improved = true, round = 0; improved && round < 12; round++) {
    improved = false;
    for (const item of available) {
      for (const stallId of choices.get(item.id)!.keys()) {
        if (stallId !== picked.get(item.id) && keepIfBetter(new Map(picked).set(item.id, stallId))) improved = true;
      }
    }
    // Gather everything one stall can supply; single swaps miss this when several must move together.
    for (const stallId of new Set(available.flatMap((i) => [...choices.get(i.id)!.keys()]))) {
      const gathered = new Map(picked);
      for (const item of available) if (choices.get(item.id)!.has(stallId)) gathered.set(item.id, stallId);
      if (keepIfBetter(gathered)) improved = true;
    }
  }

  const order = distances.order([...new Set(picked.values())]).stallIds;
  const stops = order.map((stallId) => ({
    stallId,
    itemIds: available.filter((i) => picked.get(i.id) === stallId).map((i) => i.id),
  }));
  const path = stops.length > 0 ? routeThrough(market, start, stops.map((s) => ({ id: s.stallId }))) : [];
  const meters = pathLength(path);
  return {
    stops,
    missing,
    total: available.reduce((sum, item) => sum + priceAt(item, picked.get(item.id)!), 0),
    hasEstimates: available.some((item) => choices.get(item.id)!.get(picked.get(item.id)!)!.estimated),
    meters,
    seconds: estimateSeconds(meters, stops.length, available.length),
    path,
  };
}
