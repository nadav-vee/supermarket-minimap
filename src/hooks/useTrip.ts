import { useCallback, useMemo, useState } from 'react';
import type { Market, Offer, Placement, Point, Product, Stall } from '../types/market';
import { StallDistances, type Place } from '../utils/routing';
import { offersFor, type PlanItem, type ShoppingPlan } from '../utils/planShopping';
import { placementSpot, stallFrame, standingDepth } from '../utils/stallSpace';

export interface TripItem {
  id: string;
  productId: string;
  amount: number;
  stallId: string;
  status: 'pending' | 'taken' | 'skipped';
}

export interface TripTarget {
  stall: Stall;
  item: TripItem;
  product: Product;
  offer: Offer;
  /** Where the shopper stands. */
  stand: Point;
  /** Where the product is, and how high. */
  spot: Point & { height: number };
}

interface TripState {
  items: TripItem[];
  order: string[];
}

/** How far from the front edge a shopper stands at an open stall. */
const STAND_OFF = 1.3;

const pendingAt = (state: TripState, stallId: string) =>
  state.items.filter((i) => i.stallId === stallId && i.status === 'pending');

export function useTrip(market: Market, plan: ShoppingPlan, planned: readonly PlanItem[]) {
  const [{ now, past }, setHistory] = useState<{ now: TripState; past: TripState[] }>(() => {
    const stallOf = new Map(plan.stops.flatMap((s) => s.itemIds.map((id) => [id, s.stallId] as const)));
    return {
      past: [],
      now: {
        order: plan.stops.map((s) => s.stallId),
        items: planned.flatMap(({ id, productId, amount }): TripItem[] => {
          const stallId = stallOf.get(id);
          return stallId === undefined ? [] : [{ id, productId, amount, stallId, status: 'pending' }];
        }),
      },
    };
  });

  const stalls = useMemo(() => new Map(market.stalls.map((s) => [s.id, s])), [market]);
  const products = useMemo(() => new Map(market.products.map((p) => [p.id, p])), [market]);
  const offerOf = useCallback(
    (item: TripItem): Offer => stalls.get(item.stallId)!.offers.find((o) => o.productId === item.productId)!,
    [stalls],
  );

  const change = useCallback((next: (state: TripState) => TripState) => {
    setHistory(({ now, past }) => ({ now: next(now), past: [...past, now].slice(-50) }));
  }, []);

  /** Remaining stalls in their best order from here, optionally with one of them first. */
  const reorder = useCallback((state: TripState, from: Place, first?: string): TripState => {
    const open = [...new Set(state.items.filter((i) => i.status === 'pending').map((i) => i.stallId))];
    const done = state.order.filter((id) => !open.includes(id));
    if (first === undefined || !open.includes(first)) {
      return { ...state, order: [...done, ...new StallDistances(market, from).order(open).stallIds] };
    }
    const rest = open.filter((id) => id !== first);
    const here = stalls.get(first)!;
    return { ...state, order: [...done, first, ...new StallDistances(market, here).order(rest).stallIds] };
  }, [market, stalls]);

  const setStatus = useCallback((itemId: string, status: TripItem['status']) =>
    change((s) => ({ ...s, items: s.items.map((i) => (i.id === itemId ? { ...i, status } : i)) })), [change]);

  const moveTo = useCallback((itemId: string, stallId: string, from: Place) =>
    change((s) => reorder({ ...s, items: s.items.map((i) => (i.id === itemId ? { ...i, stallId, status: 'pending' } : i)) }, from)), [change, reorder]);

  const goFirst = useCallback((stallId: string, from: Place) => change((s) => reorder(s, from, stallId)), [change, reorder]);

  const undo = useCallback(() => setHistory(({ now, past }) => {
    const before = past.at(-1);
    return before ? { now: before, past: past.slice(0, -1) } : { now, past };
  }), []);

  const target = useMemo((): TripTarget | null => {
    const stallId = now.order.find((id) => pendingAt(now, id).length > 0);
    if (stallId === undefined) return null;
    const stall = stalls.get(stallId)!;
    // Nearest the door first, so nobody walks back and forth inside.
    const depth = (placement: Placement) => standingDepth(stall, placement);
    const item = pendingAt(now, stallId).sort((a, b) => depth(offerOf(a).placement) - depth(offerOf(b).placement))[0]!;
    const offer = offerOf(item);
    const frame = stallFrame(stall);
    const inside = depth(offer.placement);
    const { u, v, height } = placementSpot(stall, offer.placement);
    return {
      stall, item, offer,
      product: products.get(item.productId)!,
      stand: frame.toMap(0, inside > 0 ? inside : -STAND_OFF),
      spot: { ...frame.toMap(u, v), height },
    };
  }, [now, offerOf, products, stalls]);

  const alternatives = useCallback((item: TripItem) =>
    offersFor(market, item.productId).filter(({ stall }) => stall.id !== item.stallId).sort((a, b) => a.offer.price - b.offer.price), [market]);

  const count = (status: TripItem['status']) => now.items.filter((i) => i.status === status).length;
  return {
    items: now.items,
    order: now.order,
    target,
    taken: count('taken'),
    skipped: count('skipped'),
    pending: count('pending'),
    spent: now.items.reduce((sum, i) => (i.status === 'taken' ? sum + offerOf(i).price * i.amount : sum), 0),
    canUndo: past.length > 0,
    offerOf, alternatives, setStatus, moveTo, goFirst, undo,
  };
}

export type Trip = ReturnType<typeof useTrip>;
