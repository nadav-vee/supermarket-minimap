import type { Point, StoreEdge, StoreLayout } from '../types/store';
import { distance, hasLineOfSight, projectToSegment } from './geometry';

/** Largest number of distinct stops solved exactly; longer lists use the heuristic. */
export const EXACT_STOP_LIMIT = 15;

const START = '__start__';
const GOAL = '__goal__';

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------

export interface NavGraph {
  points: ReadonlyMap<string, Point>;
  edges: readonly StoreEdge[];
  neighbors: ReadonlyMap<string, readonly { id: string; weight: number }[]>;
}

function createGraph(points: ReadonlyMap<string, Point>, edges: readonly StoreEdge[]): NavGraph {
  const neighbors = new Map<string, { id: string; weight: number }[]>();
  for (const id of points.keys()) neighbors.set(id, []);
  for (const { from, to, weight } of edges) {
    neighbors.get(from)?.push({ id: to, weight });
    neighbors.get(to)?.push({ id: from, weight });
  }
  return { points, edges, neighbors };
}

const graphCache = new WeakMap<StoreLayout, NavGraph>();

export function buildGraph(store: StoreLayout): NavGraph {
  let graph = graphCache.get(store);
  if (!graph) {
    graph = createGraph(
      new Map(store.graph.nodes.map(({ id, x, y }) => [id, { x, y }])),
      store.graph.edges,
    );
    graphCache.set(store, graph);
  }
  return graph;
}

/**
 * Adds a free-floating point to the graph by splitting the nearest edge that can be
 * reached without walking through a shelf.
 */
function attachPoint(
  graph: NavGraph,
  store: StoreLayout,
  id: string,
  point: Point,
  { snapToPath }: { snapToPath: boolean },
): NavGraph {
  const candidates = graph.edges
    .map((edge) => {
      const a = graph.points.get(edge.from)!;
      const b = graph.points.get(edge.to)!;
      const projection = projectToSegment(point, a, b);
      return { edge, ...projection, gap: distance(point, projection.point) };
    })
    .sort((a, b) => a.gap - b.gap);
  const best =
    candidates.find((c) => snapToPath || hasLineOfSight(point, c.point, store.shelves)) ?? candidates[0];
  if (!best) return graph;

  const points = new Map(graph.points);
  const edges = graph.edges.filter((edge) => edge !== best.edge);
  const onPath = snapToPath || best.gap < 1e-6;
  const joinId = onPath ? id : `${id}join`;
  points.set(joinId, best.point);
  edges.push(
    { from: best.edge.from, to: joinId, weight: best.edge.weight * best.t },
    { from: joinId, to: best.edge.to, weight: best.edge.weight * (1 - best.t) },
  );
  if (!onPath) {
    points.set(id, point);
    edges.push({ from: id, to: joinId, weight: best.gap });
  }
  return createGraph(points, edges);
}

// ---------------------------------------------------------------------------
// Shortest paths
// ---------------------------------------------------------------------------

class MinHeap {
  private readonly items: { id: string; priority: number }[] = [];

  get size(): number {
    return this.items.length;
  }

  push(id: string, priority: number): void {
    const { items } = this;
    let i = items.length;
    items.push({ id, priority });
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent]!.priority <= items[i]!.priority) break;
      [items[parent], items[i]] = [items[i]!, items[parent]!];
      i = parent;
    }
  }

  pop(): string {
    const { items } = this;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && items[left]!.priority < items[smallest]!.priority) smallest = left;
        if (right < items.length && items[right]!.priority < items[smallest]!.priority) smallest = right;
        if (smallest === i) break;
        [items[smallest], items[i]] = [items[i]!, items[smallest]!];
        i = smallest;
      }
    }
    return top.id;
  }
}

interface SearchResult {
  costs: Map<string, number>;
  previous: Map<string, string>;
}

/** Dijkstra; becomes A* when a goal is given. Straight-line distance never overestimates because weight >= distance. */
function search(graph: NavGraph, source: string, goal?: string): SearchResult {
  const goalPoint = goal === undefined ? undefined : graph.points.get(goal);
  const estimate = (id: string) => (goalPoint ? distance(graph.points.get(id)!, goalPoint) : 0);
  const costs = new Map<string, number>([[source, 0]]);
  const previous = new Map<string, string>();
  const settled = new Set<string>();
  const queue = new MinHeap();
  queue.push(source, estimate(source));
  while (queue.size > 0) {
    const current = queue.pop();
    if (settled.has(current)) continue;
    settled.add(current);
    if (current === goal) break;
    const cost = costs.get(current)!;
    for (const { id, weight } of graph.neighbors.get(current) ?? []) {
      const next = cost + weight;
      if (next < (costs.get(id) ?? Infinity)) {
        costs.set(id, next);
        previous.set(id, current);
        queue.push(id, next + estimate(id));
      }
    }
  }
  return { costs, previous };
}

/** Shortest paths from `source` to every reachable node. */
export const dijkstra = (graph: NavGraph, source: string): SearchResult => search(graph, source);

/** Shortest path cost between two nodes, or Infinity. */
export const aStarCost = (graph: NavGraph, from: string, to: string): number =>
  search(graph, from, to).costs.get(to) ?? Infinity;

function tracePath(graph: NavGraph, result: SearchResult, to: string): Point[] {
  const path: Point[] = [];
  for (let id: string | undefined = to; id !== undefined; id = result.previous.get(id)) {
    path.push(graph.points.get(id)!);
  }
  return path.reverse();
}

/** Drops repeated points so consecutive waypoints are always distinct. */
const dedupe = (path: Point[]): Point[] =>
  path.filter((p, i) => i === 0 || distance(p, path[i - 1]!) > 1e-9);

/**
 * Walkable path between two places. A string is a node id; a point is any position on
 * the floor. A goal point that is off the walkable paths resolves to the closest spot on one.
 */
export function findPath(store: StoreLayout, from: string | Point, to: string | Point): Point[] | null {
  let graph = buildGraph(store);
  let source = START;
  let goal = GOAL;
  if (typeof from === 'string') source = from;
  else graph = attachPoint(graph, store, START, from, { snapToPath: false });
  if (typeof to === 'string') goal = to;
  else graph = attachPoint(graph, store, GOAL, to, { snapToPath: true });
  if (!graph.points.has(source) || !graph.points.has(goal)) return null;
  const result = search(graph, source, goal);
  return result.costs.has(goal) ? dedupe(tracePath(graph, result, goal)) : null;
}

// ---------------------------------------------------------------------------
// Stop ordering (open-path TSP: fixed start, any stop order, best finish)
// ---------------------------------------------------------------------------

export interface OrderingProblem {
  /** Cost from the start to each stop. */
  fromStart: readonly number[];
  /** Symmetric cost between stops. */
  between: readonly (readonly number[])[];
  /** Cost from each stop to its nearest checkout. */
  toFinish: readonly number[];
}

export function orderingCost(problem: OrderingProblem, order: readonly number[]): number {
  if (order.length === 0) return 0;
  let total = problem.fromStart[order[0]!]! + problem.toFinish[order[order.length - 1]!]!;
  for (let i = 1; i < order.length; i++) total += problem.between[order[i - 1]!]![order[i]!]!;
  return total;
}

/** Held-Karp dynamic programme: always optimal, O(n^2 * 2^n). */
export function solveExact(problem: OrderingProblem): number[] {
  const n = problem.fromStart.length;
  if (n === 0) return [];
  const subsets = 1 << n;
  // best[mask * n + last]: cheapest way to visit `mask`, ending at `last`.
  const best = new Float64Array(subsets * n).fill(Infinity);
  const parent = new Int8Array(subsets * n).fill(-1);
  for (let i = 0; i < n; i++) best[(1 << i) * n + i] = problem.fromStart[i]!;
  for (let mask = 1; mask < subsets; mask++) {
    for (let last = 0; last < n; last++) {
      const cost = best[mask * n + last]!;
      if (cost === Infinity) continue;
      const row = problem.between[last]!;
      for (let next = 0; next < n; next++) {
        if (mask & (1 << next)) continue;
        const slot = (mask | (1 << next)) * n + next;
        const candidate = cost + row[next]!;
        if (candidate < best[slot]!) {
          best[slot] = candidate;
          parent[slot] = last;
        }
      }
    }
  }
  let mask = subsets - 1;
  let last = 0;
  for (let i = 1; i < n; i++) {
    const cost = (stop: number) => best[mask * n + stop]! + problem.toFinish[stop]!;
    if (cost(i) < cost(last)) last = i;
  }
  const order: number[] = [];
  while (last !== -1) {
    order.push(last);
    const before = parent[mask * n + last]!;
    mask &= ~(1 << last);
    last = before;
  }
  return order.reverse();
}

/** Nearest neighbour, then 2-opt until no segment reversal helps. */
export function solveHeuristic(problem: OrderingProblem): number[] {
  const n = problem.fromStart.length;
  const unvisited = new Set(Array.from({ length: n }, (_, i) => i));
  const order: number[] = [];
  let costs = problem.fromStart;
  while (unvisited.size > 0) {
    let nearest = -1;
    for (const stop of unvisited) {
      if (nearest === -1 || costs[stop]! < costs[nearest]!) nearest = stop;
    }
    order.push(nearest);
    unvisited.delete(nearest);
    costs = problem.between[nearest]!;
  }

  const into = (i: number, stop: number) =>
    i === 0 ? problem.fromStart[stop]! : problem.between[order[i - 1]!]![stop]!;
  const outOf = (j: number, stop: number) =>
    j === n - 1 ? problem.toFinish[stop]! : problem.between[stop]![order[j + 1]!]!;
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = order[i]!;
        const b = order[j]!;
        const change = into(i, b) + outOf(j, a) - into(i, a) - outOf(j, b);
        if (change < -1e-9) {
          order.splice(i, j - i + 1, ...order.slice(i, j + 1).reverse());
          improved = true;
        }
      }
    }
  }
  return order;
}

// ---------------------------------------------------------------------------
// Route planning
// ---------------------------------------------------------------------------

export interface RouteStop {
  nodeId: string;
  /** Everything on the list that is picked up from this spot. */
  productIds: string[];
  /** Walkable path from the previous stop (or the start) to this one. */
  path: Point[];
}

export interface RoutePlan {
  stops: RouteStop[];
  /** `null` when the store has no reachable checkout. */
  checkoutNodeId: string | null;
  checkoutPath: Point[];
  /** The whole route, start to checkout, as one continuous line. */
  waypoints: Point[];
  /** Sum of edge weights, i.e. distance with congestion taken into account. */
  cost: number;
  method: 'exact' | 'heuristic';
  /** Products that are unknown to this store or cannot be reached on foot. */
  unroutableProductIds: string[];
}

export interface RouteOptions {
  /** Node id or position. Defaults to the entrance. */
  start?: string | Point;
  /** Overrides where a product is fetched from, e.g. an alternate shelf. */
  nodeOverrides?: Readonly<Record<string, string>>;
}

export function planRoute(
  store: StoreLayout,
  productIds: readonly string[],
  { start = store.metadata.entranceNodeId, nodeOverrides = {} }: RouteOptions = {},
): RoutePlan {
  let graph = buildGraph(store);
  let source = START;
  if (typeof start === 'string') source = start;
  else graph = attachPoint(graph, store, START, start, { snapToPath: false });
  if (!graph.points.has(source)) throw new Error(`Unknown start node "${source}"`);

  const products = new Map(store.products.map((p) => [p.id, p]));
  const startSearch = dijkstra(graph, source);
  const unroutableProductIds: string[] = [];
  const productsByNode = new Map<string, string[]>();
  for (const productId of new Set(productIds)) {
    const nodeId = nodeOverrides[productId] ?? products.get(productId)?.nodeId;
    if (nodeId === undefined || !startSearch.costs.has(nodeId)) {
      unroutableProductIds.push(productId);
      continue;
    }
    const group = productsByNode.get(nodeId);
    if (group) group.push(productId);
    else productsByNode.set(nodeId, [productId]);
  }

  const nodeIds = [...productsByNode.keys()];
  const searches = nodeIds.map((id) => dijkstra(graph, id));
  const nearestCheckout = (result: SearchResult): { id: string | null; cost: number } => {
    let nearest: { id: string | null; cost: number } = { id: null, cost: Infinity };
    for (const id of store.metadata.checkoutNodeIds) {
      const cost = result.costs.get(id) ?? Infinity;
      if (cost < nearest.cost) nearest = { id, cost };
    }
    return nearest.id === null ? { id: null, cost: 0 } : nearest;
  };

  const problem: OrderingProblem = {
    fromStart: nodeIds.map((id) => startSearch.costs.get(id)!),
    between: searches.map((s) => nodeIds.map((id) => s.costs.get(id) ?? Infinity)),
    toFinish: searches.map((s) => nearestCheckout(s).cost),
  };
  const method = nodeIds.length <= EXACT_STOP_LIMIT ? 'exact' : 'heuristic';
  const order = method === 'exact' ? solveExact(problem) : solveHeuristic(problem);

  let current = startSearch;
  const stops = order.map((index): RouteStop => {
    const nodeId = nodeIds[index]!;
    const path = dedupe(tracePath(graph, current, nodeId));
    current = searches[index]!;
    return { nodeId, productIds: productsByNode.get(nodeId)!, path };
  });
  const checkout = nearestCheckout(current);
  const checkoutPath = checkout.id === null ? [] : dedupe(tracePath(graph, current, checkout.id));

  return {
    stops,
    checkoutNodeId: checkout.id,
    checkoutPath,
    waypoints: dedupe([...stops.flatMap((s) => s.path), ...checkoutPath]),
    cost: stops.length > 0 ? orderingCost(problem, order) : checkout.cost,
    method,
    unroutableProductIds,
  };
}
