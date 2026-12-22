import { useMemo, useReducer } from 'react';
import type { Point, Product, ProductLocation, StoreLayout, StoreNode } from '../types/store';
import { distance, hasLineOfSight } from '../utils/geometry';
import { findPath, planRoute, type RoutePlan } from '../utils/pathfinding';

/** How close (in grid units) the player must be to pick something up. */
export const PICKUP_RADIUS = 1.5;

export type QuestItemStatus = 'pending' | 'collected' | 'skipped';

export interface QuestItem {
  product: Product;
  /** Where to fetch it: the main shelf, or an alternate after the main one was empty. */
  location: ProductLocation;
  triedNodeIds: string[];
  status: QuestItemStatus;
  /** Set on a skipped item when something else was taken in its place. */
  replacedBy?: string;
}

export interface Player extends Point {
  heading: number;
}

interface QuestState {
  store: StoreLayout;
  started: boolean;
  items: QuestItem[];
  player: Player;
  walked: number;
  plan: RoutePlan;
}

type QuestAction =
  | { type: 'setList'; productIds: string[] }
  | { type: 'start' }
  | { type: 'move'; to: Point; heading: number | null; travelled: number }
  | { type: 'replan' }
  | { type: 'snap'; nodeId: string }
  | { type: 'collect'; productId: string }
  | { type: 'tryOtherShelf'; productId: string }
  | { type: 'skip'; productId: string; substituteId?: string }
  | { type: 'restore'; productId: string };

const nodeById = (store: StoreLayout, id: string): StoreNode =>
  store.graph.nodes.find((n) => n.id === id)!;

function toItem(store: StoreLayout, productId: string): QuestItem | null {
  const product = store.products.find((p) => p.id === productId);
  if (!product) return null;
  const { nodeId, side } = product;
  return { product, location: { nodeId, side }, triedNodeIds: [], status: 'pending' };
}

function withPlan(state: Omit<QuestState, 'plan'>): QuestState {
  const pending = state.items.filter((i) => i.status === 'pending');
  const plan = planRoute(
    state.store,
    pending.map((i) => i.product.id),
    {
      start: state.player,
      nodeOverrides: Object.fromEntries(pending.map((i) => [i.product.id, i.location.nodeId])),
    },
  );
  return { ...state, plan };
}

function createQuest(store: StoreLayout, productIds: string[] = []): QuestState {
  const entrance = nodeById(store, store.metadata.entranceNodeId);
  const items = productIds.map((id) => toItem(store, id)).filter((i) => i !== null);
  return withPlan({
    store,
    started: false,
    items,
    player: { x: entrance.x, y: entrance.y, heading: 270 },
    walked: 0,
  });
}

function updateItem(state: QuestState, productId: string, change: Partial<QuestItem>): QuestItem[] {
  return state.items.map((i) => (i.product.id === productId ? { ...i, ...change } : i));
}

/** Untried shelves that also stock this item. */
export function otherShelf(item: QuestItem): ProductLocation | undefined {
  const tried = [...item.triedNodeIds, item.location.nodeId];
  return [item.product, ...(item.product.alternateLocations ?? [])].find((l) => !tried.includes(l.nodeId));
}

function reducer(state: QuestState, action: QuestAction): QuestState {
  switch (action.type) {
    case 'setList':
      return createQuest(state.store, action.productIds);
    case 'start':
      return { ...state, started: true };
    case 'move':
      // The visit order is only recalculated on 'replan', so moving stays cheap.
      return {
        ...state,
        player: { ...action.to, heading: action.heading ?? state.player.heading },
        walked: state.walked + action.travelled,
      };
    case 'replan':
      return withPlan(state);
    case 'snap': {
      const { x, y } = nodeById(state.store, action.nodeId);
      return withPlan({ ...state, player: { ...state.player, x, y } });
    }
    case 'collect':
      return withPlan({ ...state, items: updateItem(state, action.productId, { status: 'collected' }) });
    case 'tryOtherShelf': {
      const item = state.items.find((i) => i.product.id === action.productId);
      const location = item && otherShelf(item);
      if (!item || !location) return state;
      const triedNodeIds = [...item.triedNodeIds, item.location.nodeId];
      return withPlan({
        ...state,
        items: updateItem(state, action.productId, {
          location: { nodeId: location.nodeId, side: location.side },
          triedNodeIds,
        }),
      });
    }
    case 'skip': {
      const items = updateItem(state, action.productId, {
        status: 'skipped',
        replacedBy: action.substituteId,
      });
      const substitute = action.substituteId && toItem(state.store, action.substituteId);
      return withPlan({ ...state, items: substitute ? [...items, substitute] : items });
    }
    case 'restore':
      return withPlan({
        ...state,
        items: updateItem(state, action.productId, { status: 'pending', replacedBy: undefined }),
      });
  }
}

/** Shopping quest state for one store. Mount with `key={store.metadata.id}` to switch stores. */
export function useShoppingQuest(store: StoreLayout) {
  const [state, dispatch] = useReducer(reducer, store, (s) => createQuest(s));
  const { items, player, plan, started } = state;

  const nodes = useMemo(() => new Map(store.graph.nodes.map((n) => [n.id, n])), [store]);
  const pending = items.filter((i) => i.status === 'pending');
  const nextStop = plan.stops[0] ?? null;
  const targetItem = pending.find((i) => i.product.id === nextStop?.productIds[0]) ?? null;
  const destinationId = nextStop?.nodeId ?? plan.checkoutNodeId;

  const activePath = useMemo(
    () => (destinationId ? (findPath(store, player, destinationId) ?? []) : []),
    [store, player, destinationId],
  );

  const inReach = (nodeId: string | null): boolean => {
    const node = nodeId === null ? undefined : nodes.get(nodeId);
    return !!node && distance(player, node) <= PICKUP_RADIUS && hasLineOfSight(player, node, store.shelves);
  };
  const reachable = started ? pending.filter((i) => inReach(i.location.nodeId)) : [];
  const itemInReach = reachable.find((i) => i === targetItem) ?? reachable[0] ?? null;
  const finished = started && pending.length === 0 && (plan.checkoutNodeId === null || inReach(plan.checkoutNodeId));

  return {
    ...state,
    dispatch,
    nodes,
    pending,
    targetItem,
    /** Walkable path from the player to the next item, or to the checkout when the list is done. */
    activePath,
    /** The parts of the route after the next stop. */
    laterPaths: [...plan.stops.slice(1).map((s) => s.path), ...(nextStop ? [plan.checkoutPath] : [])],
    itemInReach,
    finished,
  };
}

export type ShoppingQuest = ReturnType<typeof useShoppingQuest>;

/** First listed substitute that is not already part of the quest. */
export function substituteFor(quest: ShoppingQuest, item: QuestItem): Product | undefined {
  const onList = new Set(quest.items.map((i) => i.product.id));
  const id = item.product.substituteIds?.find((candidate) => !onList.has(candidate));
  return quest.store.products.find((p) => p.id === id);
}
