import type { Market, Point, Stall } from '../types/market';
import { crossSegments, distance, lerp, pathLength, projectToSegment } from './geometry';
import { stallFrame } from './stallSpace';

/** Largest number of stalls ordered exactly; longer routes use the heuristic. */
export const EXACT_STOP_LIMIT = 13;

/** A street that ends this close to another one is taken to join it. */
const JOIN_DISTANCE = 2.5;

const START = '__start__';
const GOAL = '__goal__';

// ---------------------------------------------------------------------------
// Graph, derived from the streets and stall fronts
// ---------------------------------------------------------------------------

export interface GraphEdge {
  from: string;
  to: string;
  weight: number;
  /** Set on the edges that lead into a stall. */
  stallId?: string;
}

export interface NavGraph {
  points: ReadonlyMap<string, Point>;
  edges: readonly GraphEdge[];
  neighbors: ReadonlyMap<string, readonly { id: string; weight: number }[]>;
}

function createGraph(points: ReadonlyMap<string, Point>, edges: readonly GraphEdge[]): NavGraph {
  const neighbors = new Map<string, { id: string; weight: number }[]>();
  for (const id of points.keys()) neighbors.set(id, []);
  for (const { from, to, weight } of edges) {
    neighbors.get(from)?.push({ id: to, weight });
    neighbors.get(to)?.push({ id: from, weight });
  }
  return { points, edges, neighbors };
}

/** The street spot in front of a stall. */
export const stallNode = (stallId: string): string => `stall:${stallId}`;
export const entranceNode = (entranceId: string): string => `entrance:${entranceId}`;

interface Segment {
  a: Point;
  b: Point;
  crowd: number;
  streetId: string;
  /** Nodes lying on the segment, by position 0..1. */
  stops: { t: number; id: string }[];
}

const graphCache = new WeakMap<Market, NavGraph>();

export function buildGraph(market: Market): NavGraph {
  const cached = graphCache.get(market);
  if (cached) return cached;

  const points = new Map<string, Point>();
  const edges: GraphEdge[] = [];
  const link = (from: string, to: string, crowd = 1, stallId?: string) => {
    const weight = distance(points.get(from)!, points.get(to)!) * crowd;
    edges.push({ from, to, weight, ...(stallId !== undefined && { stallId }) });
  };

  const corner = (p: Point) => {
    const id = `corner:${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    if (!points.has(id)) points.set(id, p);
    return id;
  };
  const segments: Segment[] = market.streets.flatMap((street) =>
    street.points.slice(1).map((b, i) => {
      const a = street.points[i]!;
      const stops = [{ t: 0, id: corner(a) }, { t: 1, id: corner(b) }];
      return { a, b, crowd: Math.max(1, street.crowd ?? 1), streetId: street.id, stops };
    }),
  );
  const nearest = (p: Point, pool: readonly Segment[]) => {
    let best: { segment: Segment; point: Point; t: number; gap: number } | undefined;
    for (const segment of pool) {
      const projection = projectToSegment(p, segment.a, segment.b);
      if (!best || projection.gap < best.gap) best = { segment, ...projection };
    }
    return best;
  };

  // Crossings, and streets that stop just short of one another.
  for (const [i, s] of segments.entries()) {
    for (const other of segments.slice(i + 1)) {
      const cross = crossSegments(s.a, s.b, other.a, other.b);
      if (!cross) continue;
      const id = corner(lerp(s.a, s.b, cross.t));
      s.stops.push({ t: cross.t, id });
      other.stops.push({ t: cross.u, id });
    }
  }
  for (const street of market.streets) {
    const others = segments.filter((s) => s.streetId !== street.id);
    for (const end of [street.points[0], street.points.at(-1)]) {
      const join = end && nearest(end, others);
      if (!join || join.gap < 0.05 || join.gap > JOIN_DISTANCE) continue;
      const id = corner(join.point);
      join.segment.stops.push({ t: join.t, id });
      link(corner(end), id);
    }
  }
  for (const stall of market.stalls) {
    const own = segments.filter((s) => s.streetId === stall.streetId);
    const front = nearest(stall, own.length > 0 ? own : segments);
    if (!front) continue;
    const id = stallNode(stall.id);
    points.set(id, front.point);
    front.segment.stops.push({ t: front.t, id });
    const door = `door:${stall.id}`;
    points.set(door, { x: stall.x, y: stall.y });
    link(id, door, 1, stall.id);
    if (stall.kind === 'shop') {
      const inside = `inside:${stall.id}`;
      points.set(inside, stallFrame(stall).toMap(0, Math.max(0.5, stall.depth - 1)));
      link(door, inside, 1, stall.id);
    }
  }
  for (const entrance of market.entrances) {
    const join = nearest(entrance, segments);
    if (!join) continue;
    const id = entranceNode(entrance.id);
    points.set(id, { x: entrance.x, y: entrance.y });
    const at = `at:${entrance.id}`;
    points.set(at, join.point);
    join.segment.stops.push({ t: join.t, id: at });
    link(id, at);
  }
  for (const { crowd, stops } of segments) {
    stops.sort((a, b) => a.t - b.t);
    for (let i = 1; i < stops.length; i++) {
      if (stops[i]!.id !== stops[i - 1]!.id) link(stops[i - 1]!.id, stops[i]!.id, crowd);
    }
  }

  const graph = createGraph(points, edges);
  graphCache.set(market, graph);
  return graph;
}

/** Nearest walkable spot. Shop interiors only count for the stalls in `insideStalls`. */
export function snapToWalkable(
  market: Market,
  point: Point,
  insideStalls: readonly string[] = [],
): { point: Point; edge: GraphEdge; t: number; gap: number } | null {
  const graph = buildGraph(market);
  let best: { point: Point; edge: GraphEdge; t: number; gap: number } | null = null;
  for (const edge of graph.edges) {
    if (edge.stallId !== undefined && !insideStalls.includes(edge.stallId)) continue;
    const projection = projectToSegment(point, graph.points.get(edge.from)!, graph.points.get(edge.to)!);
    if (!best || projection.gap < best.gap) best = { edge, ...projection };
  }
  return best;
}

/** Adds a point to the graph by splitting the edge it is on. */
function attachPoint(graph: NavGraph, id: string, point: Point): NavGraph {
  let best: { edge: GraphEdge; point: Point; t: number; gap: number } | undefined;
  for (const edge of graph.edges) {
    const projection = projectToSegment(point, graph.points.get(edge.from)!, graph.points.get(edge.to)!);
    if (!best || projection.gap < best.gap - 1e-9) best = { edge, ...projection };
  }
  if (!best) return graph;
  const { edge, t } = best;
  const points = new Map(graph.points).set(id, best.point);
  const edges = graph.edges.filter((e) => e !== edge);
  edges.push(
    { ...edge, to: id, weight: edge.weight * t },
    { ...edge, from: id, weight: edge.weight * (1 - t) },
  );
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

export interface SearchResult {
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

/** Drops repeated points so consecutive waypoints are always distinct. */
const dedupe = (path: Point[]): Point[] =>
  path.filter((p, i) => i === 0 || distance(p, path[i - 1]!) > 1e-6);

export type Place = string | Point;

/** Shortest walk between two places. A string is a node id; a point counts as the nearest walkable spot. */
export function findPath(market: Market, from: Place, to: Place): Point[] | null {
  let graph = buildGraph(market);
  const resolve = (place: Place, id: string) => {
    if (typeof place === 'string') return place;
    graph = attachPoint(graph, id, place);
    return id;
  };
  const source = resolve(from, START);
  const goal = resolve(to, GOAL);
  if (!graph.points.has(source) || !graph.points.has(goal)) return null;
  const result = search(graph, source, goal);
  if (!result.costs.has(goal)) return null;
  const path: Point[] = [];
  for (let id: string | undefined = goal; id !== undefined; id = result.previous.get(id)) {
    path.push(graph.points.get(id)!);
  }
  return dedupe(path.reverse());
}

// ---------------------------------------------------------------------------
// Stop ordering (open-path TSP: fixed start, any stop order, best finish)
// ---------------------------------------------------------------------------

export interface OrderingProblem {
  /** Cost from the start to each stop. */
  fromStart: readonly number[];
  /** Symmetric cost between stops. */
  between: readonly (readonly number[])[];
  /** Cost from each stop to its nearest exit. */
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
// Visiting stalls
// ---------------------------------------------------------------------------

/** Walking costs between stalls, from a start and to the nearest way out. */
export class StallDistances {
  private readonly graph: NavGraph;
  private readonly source: string;
  private readonly searches = new Map<string, SearchResult>();

  constructor(private readonly market: Market, start: Place) {
    const graph = buildGraph(market);
    this.graph = typeof start === 'string' ? graph : attachPoint(graph, START, start);
    this.source = typeof start === 'string' ? start : START;
    if (!this.graph.points.has(this.source)) throw new Error(`Unknown start "${this.source}"`);
  }

  private from(node: string): SearchResult {
    let result = this.searches.get(node);
    if (!result) this.searches.set(node, (result = dijkstra(this.graph, node)));
    return result;
  }

  isReachable(stallId: string): boolean {
    return this.from(this.source).costs.has(stallNode(stallId));
  }

  problem(stallIds: readonly string[]): OrderingProblem {
    const nodes = stallIds.map(stallNode);
    const cost = (result: SearchResult, node: string) => result.costs.get(node) ?? Infinity;
    return {
      fromStart: nodes.map((n) => cost(this.from(this.source), n)),
      between: nodes.map((n) => nodes.map((m) => cost(this.from(n), m))),
      toFinish: nodes.map((n) => {
        const exits = this.market.entrances.map((e) => cost(this.from(n), entranceNode(e.id)));
        return exits.length > 0 ? Math.min(...exits) : 0;
      }),
    };
  }

  /** Best visiting order and its walking cost. `quick` always uses the heuristic. */
  order(stallIds: readonly string[], { quick = false } = {}): { stallIds: string[]; cost: number } {
    const problem = this.problem(stallIds);
    const exact = !quick && stallIds.length <= EXACT_STOP_LIMIT;
    const order = exact ? solveExact(problem) : solveHeuristic(problem);
    return { stallIds: order.map((i) => stallIds[i]!), cost: orderingCost(problem, order) };
  }
}

export function nearestEntrance(market: Market, from: Place): { id: string; path: Point[] } | null {
  let best: { id: string; path: Point[] } | null = null;
  for (const { id } of market.entrances) {
    const path = findPath(market, from, entranceNode(id));
    if (path && (!best || pathLength(path) < pathLength(best.path))) best = { id, path };
  }
  return best;
}

/** The whole walk: start, every stall front in order, then the nearest way out. */
export function routeThrough(market: Market, start: Place, stalls: readonly Pick<Stall, 'id'>[]): Point[] {
  const walk: Point[] = [];
  let at = start;
  for (const { id } of stalls) {
    walk.push(...(findPath(market, at, stallNode(id)) ?? []));
    at = stallNode(id);
  }
  walk.push(...(nearestEntrance(market, at)?.path ?? []));
  return dedupe(walk);
}
