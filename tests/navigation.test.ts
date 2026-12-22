import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Point, StoreLayout } from '../src/types/store';
import {
  advanceAlongPath,
  distance,
  isWalkable,
  moveWithCollisions,
  segmentCrossesRect,
  sideForApproach,
} from '../src/utils/geometry';
import {
  aStarCost,
  buildGraph,
  dijkstra,
  findPath,
  orderingCost,
  planRoute,
  solveExact,
  solveHeuristic,
  type OrderingProblem,
} from '../src/utils/pathfinding';
import { validateStore } from '../src/utils/validateStore';

const stores = readdirSync('data/stores').map(
  (file) => JSON.parse(readFileSync(`data/stores/${file}`, 'utf8')) as StoreLayout,
);

function expectWalkable(store: StoreLayout, path: Point[]) {
  for (let i = 1; i < path.length; i++) {
    const hit = store.shelves.find((s) => segmentCrossesRect(path[i - 1]!, path[i]!, s));
    expect(hit, `segment ${i} crosses a shelf`).toBeUndefined();
  }
}

/** Deterministic pseudo-random numbers, so failures reproduce. */
function randomSource(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

function randomProblem(n: number, random: () => number): OrderingProblem {
  const point = () => ({ x: random() * 50, y: random() * 50 });
  const start = point();
  const end = point();
  const stops = Array.from({ length: n }, point);
  return {
    fromStart: stops.map((s) => distance(start, s)),
    between: stops.map((a) => stops.map((b) => distance(a, b))),
    toFinish: stops.map((s) => distance(s, end)),
  };
}

const permutations = (items: number[]): number[][] =>
  items.length < 2
    ? [items]
    : items.flatMap((item, i) => permutations(items.toSpliced(i, 1)).map((rest) => [item, ...rest]));

describe('stop ordering', () => {
  it('exact solver matches brute force', () => {
    const random = randomSource(7);
    for (let n = 0; n <= 7; n++) {
      const problem = randomProblem(n, random);
      const order = solveExact(problem);
      expect(order.toSorted((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
      const best = Math.min(...permutations([...order]).map((p) => orderingCost(problem, p)));
      expect(orderingCost(problem, order)).toBeCloseTo(best, 9);
    }
  });

  it('heuristic visits every stop once and stays close to optimal', () => {
    const random = randomSource(11);
    for (let i = 0; i < 20; i++) {
      const problem = randomProblem(11, random);
      const order = solveHeuristic(problem);
      expect(new Set(order).size).toBe(11);
      const ratio = orderingCost(problem, order) / orderingCost(problem, solveExact(problem));
      expect(ratio).toBeGreaterThanOrEqual(1 - 1e-9);
      expect(ratio).toBeLessThan(1.35);
    }
  });
});

describe('validateStore', () => {
  it('reports a path through a shelf, a bad reference and an unreachable node', () => {
    const store = structuredClone(stores[0]!);
    store.graph.edges.push({ from: 'a1-2', to: 'a2-2', weight: 99 });
    store.graph.nodes.push({ id: 'island', type: 'shelf_front', x: 2.5, y: 15 });
    store.products[0]!.nodeId = 'nowhere';
    const issues = validateStore(store).join('\n');
    expect(issues).toContain('passes through shelf');
    expect(issues).toContain('"island" cannot be reached');
    expect(issues).toContain('unknown node "nowhere"');
  });
});

describe('geometry', () => {
  it('advances along a path and reports what is left', () => {
    const path = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }];
    const step = advanceAlongPath(path, 5);
    expect(step.position).toEqual({ x: 3, y: 2 });
    expect(step.heading).toBe(90);
    expect(step.remaining).toEqual([{ x: 3, y: 2 }, { x: 3, y: 4 }]);
    expect(advanceAlongPath(path, 100).travelled).toBe(7);
  });

  it('flips the shelf side for shoppers walking against the aisle', () => {
    const node = { id: 'n', type: 'shelf_front' as const, x: 0, y: 0, heading: 270 };
    const location = { nodeId: 'n', side: 'left' as const };
    expect(sideForApproach(location, node, 270)).toBe('left');
    expect(sideForApproach(location, node, 90)).toBe('right');
    expect(sideForApproach(location, node, 0)).toBe('left');
  });
});

describe.each(stores.map((s) => [s.metadata.id, s] as const))('%s', (_, store) => {
  const ids = store.products.map((p) => p.id);
  const nodeOf = new Map(store.graph.nodes.map((n) => [n.id, n]));

  it('is a valid layout', () => {
    expect(validateStore(store)).toEqual([]);
  });

  it('places every product beside a shelf of its own category', () => {
    for (const product of store.products) {
      const node = nodeOf.get(product.nodeId)!;
      const angle = ((node.heading! + (product.side === 'right' ? 90 : -90)) * Math.PI) / 180;
      const reach = { x: node.x + Math.cos(angle) * 2, y: node.y + Math.sin(angle) * 2 };
      const touched = store.shelves.filter((s) => segmentCrossesRect(node, reach, s));
      expect(touched.map((s) => s.category), product.id).toContain(product.category);
    }
  });

  it('A* agrees with Dijkstra for every pair', () => {
    const graph = buildGraph(store);
    for (const from of graph.points.keys()) {
      const { costs } = dijkstra(graph, from);
      for (const to of graph.points.keys()) {
        expect(aStarCost(graph, from, to)).toBeCloseTo(costs.get(to)!, 6);
      }
    }
  });

  it.each([1, 6, 15, ids.length])('plans a continuous shelf-free route for %i items', (count) => {
    const list = ids.slice(0, count);
    const plan = planRoute(store, list);
    expect(plan.unroutableProductIds).toEqual([]);
    expect(plan.stops.flatMap((s) => s.productIds).toSorted()).toEqual(list.toSorted());
    expect(plan.waypoints[0]).toEqual(buildGraph(store).points.get(store.metadata.entranceNodeId));
    expect(store.metadata.checkoutNodeIds).toContain(plan.checkoutNodeId);
    expect(plan.waypoints.at(-1)).toEqual(buildGraph(store).points.get(plan.checkoutNodeId!));
    expectWalkable(store, plan.waypoints);
  });

  it('routes from and to arbitrary walkable positions without crossing shelves', () => {
    const random = randomSource(3);
    const { width, height } = store.metadata.floorplanDimensions;
    let tried = 0;
    while (tried < 200) {
      const from = { x: random() * width, y: random() * height };
      if (!isWalkable(store, from)) continue;
      tried++;
      const path = findPath(store, from, { x: random() * width, y: random() * height });
      expect(path![0]).toEqual(from);
      expectWalkable(store, path!);
    }
  });

  it('never lets free movement enter a shelf', () => {
    const random = randomSource(5);
    let position: Point = nodeOf.get(store.metadata.entranceNodeId)!;
    for (let i = 0; i < 500; i++) {
      position = moveWithCollisions(store, position, { x: random() * 6 - 3, y: random() * 6 - 3 });
      expect(isWalkable(store, position)).toBe(true);
    }
  });

  it('reports unknown products instead of failing', () => {
    expect(planRoute(store, ['no-such-thing', ids[0]!]).unroutableProductIds).toEqual(['no-such-thing']);
  });
});
