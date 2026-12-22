import { describe, expect, it } from 'vitest';
import { builtInMarket as market } from '../src/data/market';
import type { Market } from '../src/types/market';
import { distance, pathLength } from '../src/utils/geometry';
import { parseList } from '../src/utils/parseList';
import { offersFor, planShopping, type PlanItem } from '../src/utils/planShopping';
import { StallDistances, buildGraph, entranceNode, findPath, orderingCost, solveExact, solveHeuristic, stallNode } from '../src/utils/routing';
import { neighborsOf, stallFrame } from '../src/utils/stallSpace';

const start = entranceNode('agripas-yehuda');
const parse = (text: string) => parseList(text, market.products).map((l) => [l.productId, l.amount]);

describe('reading a free-text list', () => {
  it.each([
    ['קילו עגבניות', 'tomato', 1],
    ['קילו וחצי מלפפונים', 'cucumber', 1.5],
    ['חצי קילו גמבות', 'pepper', 0.5],
    ['200 גרם זיתים', 'olives', 0.2],
    ['2.5 ק"ג תפו"א', 'potato', 2.5],
    ['1,5 קילו בצל', 'onion', 1.5],
    ['רבע קילו גבינה בולגרית', 'bulgarian', 0.25],
    ['שלושת רבעי קילו עדשים', 'lentils', 0.75],
    ['3 עגבניות', 'tomato', 0.39],
    ['12 ביצים', 'eggs', 1],
    ['תריסר ביצים', 'eggs', 1],
    ['2 תבניות ביצים', 'eggs', 2],
    ['20 פיתות', 'pita', 2],
    ['שני צרורות פטרוזיליה', 'parsley', 2],
    ['עגבניות 2 קילו', 'tomato', 2],
    ['חלב 3%', 'milk', 1],
    ['לחם', 'bread', 1],
    ['פלפל שחור 100 גרם', 'black-pepper', 0.1],
    ['עגבניה', 'tomato', 1],
    ['מלפפנים', 'cucumber', 1],
    ['והחלבה', 'halva', 0.25],
    ['1. טחינה', 'tahini', 1],
    ['תירס מתוק', 'corn', 3],
  ])('%s', (text, id, amount) => expect(parse(text)).toEqual([[id, amount]]));

  it('splits several products written in one sentence', () => {
    expect(parse('קילו עגבניות וחצי קילו מלפפונים וחלב')).toEqual([['tomato', 1], ['cucumber', 0.5], ['milk', 1]]);
    expect(parse('- חלה\n- יין, זיתים 300 גרם\n\n')).toEqual([['challah', 1], ['wine', 1], ['olives', 0.3]]);
  });

  it('joins repeats and keeps what it does not know', () => {
    expect(parse('קילו בצל, חצי קילו בצל')).toEqual([['onion', 1.5]]);
    const [line] = parseList('מברגה חשמלית', market.products);
    expect(line).toMatchObject({ productId: null, raw: 'מברגה חשמלית' });
  });

  it('recognises every product by its own name and aliases', () => {
    for (const p of market.products) {
      expect(parse(p.name).map(([id]) => id), p.name).toEqual([p.id]);
      for (const alias of p.aliases) expect(parse(alias), alias).toHaveLength(1);
    }
  });
});

describe('walking the market', () => {
  it('reaches every stall from every entrance', () => {
    for (const entrance of market.entrances) {
      const distances = new StallDistances(market, entranceNode(entrance.id));
      expect(market.stalls.filter((s) => !distances.isReachable(s.id))).toEqual([]);
    }
  });

  it('puts stalls beside their street, facing it', () => {
    const graph = buildGraph(market);
    for (const stall of market.stalls) {
      const front = graph.points.get(stallNode(stall.id))!;
      expect(distance(front, stall), stall.name).toBeLessThan(4);
      expect(stallFrame(stall).toStall(front).v, stall.name).toBeLessThan(0);
    }
  });

  it('keeps a path connected and starting where the shopper is', () => {
    const path = findPath(market, { x: 65, y: 180 }, stallNode('etz-23'))!;
    expect(path.length).toBeGreaterThan(2);
    expect(distance(path[0]!, { x: 65, y: 180 })).toBeLessThan(8);
    expect(pathLength(path)).toBeGreaterThanOrEqual(distance(path[0]!, path.at(-1)!) - 1e-6);
  });

  it('orders stops optimally', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 15; round++) {
      const p = Array.from({ length: 6 }, () => ({ x: random() * 100, y: random() * 100 }));
      const problem = {
        fromStart: p.map((a) => distance(a, { x: 0, y: 0 })),
        between: p.map((a) => p.map((b) => distance(a, b))),
        toFinish: p.map((a) => distance(a, { x: 100, y: 0 })),
      };
      const all = (rest: number[]): number[][] =>
        rest.length === 0 ? [[]] : rest.flatMap((i) => all(rest.filter((j) => j !== i)).map((o) => [i, ...o]));
      const best = Math.min(...all([0, 1, 2, 3, 4, 5]).map((o) => orderingCost(problem, o)));
      expect(orderingCost(problem, solveExact(problem))).toBeCloseTo(best, 6);
      expect(orderingCost(problem, solveHeuristic(problem))).toBeLessThan(best * 1.3);
    }
  });

  it('knows right from left when facing a stall', () => {
    for (const stall of market.stalls) {
      for (const { stall: other, side } of neighborsOf(market, stall)) {
        if (side === 'opposite') continue;
        const { inward } = stallFrame(stall);
        const cross = Math.cos((inward * Math.PI) / 180) * (other.y - stall.y) - Math.sin((inward * Math.PI) / 180) * (other.x - stall.x);
        expect(cross > 0 ? 'right' : 'left').toBe(side);
      }
    }
  });

  it('joins streets in a hand-made map that miss each other slightly', () => {
    const base = { ...market.stalls[0]!, offers: [], streetId: 'b', x: 20, y: 30, facing: 180 };
    const tiny: Market = {
      ...market,
      streets: [
        { id: 'a', name: 'א', width: 4, points: [{ x: 0, y: 10 }, { x: 50, y: 10 }] },
        { id: 'b', name: 'ב', width: 4, points: [{ x: 18, y: 11.5 }, { x: 18, y: 40 }] },
      ],
      entrances: [{ id: 'in', name: 'כניסה', x: 0, y: 10 }],
      stalls: [base],
    };
    expect(pathLength(findPath(tiny, entranceNode('in'), stallNode(base.id))!)).toBeCloseTo(18 + 20, 0);
  });
});

describe('choosing stalls', () => {
  const items = (text: string): PlanItem[] =>
    parseList(text, market.products).map((l) => ({ id: l.id, productId: l.productId!, amount: l.amount }));
  const list = items('קילו עגבניות, קילו מלפפונים, חלב, ביצים, חלה, 200 גרם זיתים, חצי קילו בשר טחון, פפריקה, תירס מתוק, טחינה');

  it('covers the list with stalls that sell it, at the listed prices', () => {
    const plan = planShopping(market, list, start);
    expect(plan.missing).toEqual([]);
    expect(plan.stops.flatMap((s) => s.itemIds).sort()).toEqual(list.map((i) => i.id).sort());
    let total = 0;
    for (const stop of plan.stops) {
      for (const id of stop.itemIds) {
        const item = list.find((i) => i.id === id)!;
        total += offersFor(market, item.productId).find((o) => o.stall.id === stop.stallId)!.offer.price * item.amount;
      }
    }
    expect(plan.total).toBeCloseTo(total, 6);
    expect(plan.hasEstimates).toBe(true);
  });

  it('spends less when told to save money and walks less when told to hurry', () => {
    const [cheap, balanced, short] = (['cheap', 'balanced', 'short'] as const).map((m) => planShopping(market, list, start, m));
    expect(cheap!.total).toBeLessThanOrEqual(balanced!.total);
    expect(short!.meters).toBeLessThanOrEqual(balanced!.meters);
    expect(short!.stops.length).toBeLessThanOrEqual(cheap!.stops.length);
  });

  it('respects a stall the shopper picked and reports what nobody sells', () => {
    const other = offersFor(market, 'milk').at(-1)!.stall.id;
    const plan = planShopping(market, [{ id: 'a', productId: 'milk', amount: 1, stallId: other }, { id: 'b', productId: 'moon', amount: 1 }], start);
    expect(plan.stops.map((s) => s.stallId)).toEqual([other]);
    expect(plan.missing).toEqual(['b']);
  });

  it('plans a long list quickly', () => {
    const all = market.products.slice(0, 40).map((p) => ({ id: p.id, productId: p.id, amount: 1 }));
    const began = performance.now();
    expect(planShopping(market, all, start).missing).toEqual([]);
    expect(performance.now() - began).toBeLessThan(1500);
  });
});
