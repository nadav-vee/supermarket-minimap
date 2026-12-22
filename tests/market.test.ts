import { describe, expect, it } from 'vitest';
import { cameraDirection } from '../src/hooks/useSensors';
import { gpsToMap } from '../src/hooks/useShopper';
import { builtInMarket as market } from '../src/data/market';
import { linesFromAi } from '../src/services/readList';
import type { Market, Point } from '../src/types/market';
import { Camera } from '../src/utils/camera';
import { distance } from '../src/utils/geometry';
import { guide } from '../src/utils/guidance';
import { decodeText, exportPrices, formatPlacement, importPrices, marketProblems, readMarketFile, readPlacement } from '../src/utils/marketFiles';
import { dominantColors, readableOn } from '../src/utils/photo';
import { findPath } from '../src/utils/routing';
import { placementSpot, stallFrame, standingDepth } from '../src/utils/stallSpace';

const copy = () => structuredClone(market) as Market;

describe('loading a map', () => {
  it('accepts the built-in map, straight from its file format', () => {
    expect(marketProblems(market)).toEqual([]);
    expect(readMarketFile(JSON.stringify(market))).toHaveProperty('market');
  });

  it('says what is wrong, without crashing', () => {
    expect(readMarketFile('{oops')).toEqual({ problems: ['הקובץ אינו JSON תקין.'] });
    for (const odd of [null, 3, [], {}, { schemaVersion: 1 }, { schemaVersion: 2, stalls: [null], streets: [null], products: [null], entrances: [null], metadata: { id: 'a', name: 'b', width: 1, height: 1, upBearing: 0 } }]) {
      expect(marketProblems(odd).length).toBeGreaterThan(0);
    }
    const broken = copy();
    broken.stalls[0]!.streetId = 'nowhere';
    broken.stalls[1]!.id = broken.stalls[2]!.id;
    broken.stalls[3]!.offers = [{ productId: 'moon', price: 3, placement: { type: 'counter' } }];
    const text = marketProblems(broken).join('\n');
    expect(text).toContain('nowhere');
    expect(text).toContain('מופיע פעמיים');
    expect(text).toContain('moon');
  });

  it('notices a stall nobody can walk to', () => {
    const island = copy();
    island.streets.push({ id: 'island', name: 'אי', width: 3, points: [{ x: 500, y: 500 }, { x: 520, y: 500 }] });
    Object.assign(island.stalls[0]!, { streetId: 'island', x: 510, y: 502 });
    expect(marketProblems(island).join()).toContain('אין דרך הליכה');
  });
});

describe('loading prices', () => {
  const stall = market.stalls.find((s) => s.name === 'הבסטה של עליזה')!;

  it('updates, adds and reports, and marks prices as confirmed', () => {
    const csv = 'דוכן,מוצר,מחיר,יחידה,מיקום\nהבסטה של עליזה,עגבניות,₪8.90,ק"ג,ארגז 0.5\nהבסטה של עליזה,"ארטישוק, סגול",12,ק"ג,\nאין כזה,עגבניות,3,,\nהבסטה של עליזה,חסה,הרבה,,\nהבסטה של עליזה,חסה,5,,על הגג\n';
    const result = importPrices(market, csv);
    expect([result.updated, result.added]).toEqual([1, 1]);
    expect(result.problems).toHaveLength(3);
    const offers = result.market.stalls.find((s) => s.id === stall.id)!.offers;
    expect(offers.find((o) => o.productId === 'tomato')).toEqual({ productId: 'tomato', price: 8.9, placement: { type: 'crate', across: 0.5 } });
    expect(result.market.products.at(-1)).toMatchObject({ name: 'ארטישוק, סגול', unit: 'kg' });
    expect(marketProblems(result.market)).toEqual([]);
    expect(stall.offers.find((o) => o.productId === 'tomato')!.estimated).toBe(true);
  });

  it('survives a round trip through its own export', () => {
    const result = importPrices(market, exportPrices(market));
    expect(result.problems).toEqual([]);
    expect(result.added).toBe(0);
    for (const s of market.stalls) {
      const after = result.market.stalls.find((x) => x.id === s.id)!;
      expect(after.offers).toEqual(s.offers.map(({ productId, price, placement }) => ({ productId, price, placement })));
    }
  });

  it('reads Excel exports: semicolons and Hebrew Windows encoding', () => {
    expect(importPrices(market, 'דוכן;מוצר;מחיר\nהבסטה של עליזה;חסה;5,5\n').updated).toBe(1);
    expect(decodeText(new Uint8Array([0xf9, 0xe5, 0xf7]).buffer)).toBe('שוק');
    expect(importPrices(market, 'a,b\n1,2').problems).toHaveLength(1);
  });

  it('reads every placement it writes', () => {
    for (const p of [{ type: 'counter' }, { type: 'crate', across: -0.5 }, { type: 'shelf', side: 'left', along: 2.5, level: 4 }] as const) {
      expect(readPlacement(formatPlacement(p))).toEqual(p);
    }
  });
});

describe('guidance', () => {
  const straight: Point[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
  const elsewhere = { ...market, streets: [{ id: 's', name: 'רחוב הבדיקה', width: 3, points: [{ x: 20, y: 0 }, { x: 20, y: 40 }] }] };

  it.each([
    ['ישר עוד 10 מטרים', straight, 0, { x: 11, y: 0 }],
    ['הסתובבו לאחור', straight, 180, { x: 11, y: 0 }],
    ['פנו שמאלה', straight, 90, { x: 11, y: 0 }],
    ['עוד 4 מטרים מימין', [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }], 0, { x: 4, y: 3 }],
    ['עוד 4 מטרים משמאל', [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: -2 }], 0, { x: 4, y: -3 }],
    ['בעוד 20 מטרים ימינה, לרחוב הבדיקה', [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 30 }], 0, { x: 21, y: 30 }],
    ['מימינכם', [{ x: 0, y: 0 }], 0, { x: 0, y: 2 }],
    ['ממש לפניכם', [{ x: 0, y: 0 }], 0, { x: 2, y: 0 }],
  ] as [string, Point[], number, Point][])('%s', (text, path, heading, spot) => {
    expect(guide(elsewhere, path, heading, spot).text).toBe(text);
  });

  it('leads right up to every product in the market', () => {
    for (const stall of market.stalls) {
      const frame = stallFrame(stall);
      for (const { placement } of stall.offers) {
        const inside = standingDepth(stall, placement);
        const stand = frame.toMap(0, inside > 0 ? inside : -1.3);
        const path = findPath(market, { x: 65.1, y: 200 }, stand)!;
        expect(distance(path.at(-1)!, stand)).toBeLessThan(0.05);
        const { u, v } = placementSpot(stall, placement);
        expect(distance(stand, frame.toMap(u, v)), `${stall.name} ${formatPlacement(placement)}`).toBeLessThan(3.2);
      }
    }
  });
});

describe('camera and sensors', () => {
  it('projects right to the right, up to the top and hides what is behind', () => {
    const camera = new Camera({ x: 0, y: 0 }, 0, 0, 400, 800);
    expect(camera.project([5, 0, 1.55])!.x).toBeCloseTo(200);
    expect(camera.project([5, 0, 1.55])!.y).toBeCloseTo(400);
    expect(camera.project([5, 1, 1.55])!.x).toBeGreaterThan(200);
    expect(camera.project([5, 0, 3])!.y).toBeLessThan(400);
    expect(camera.project([-5, 0, 1])).toBeNull();
    expect(new Camera({ x: 0, y: 0 }, 0, -20, 400, 800).horizon).toBeLessThan(400);
    expect(camera.polygon([[-5, -1, 0], [5, -1, 0], [5, 1, 0], [-5, 1, 0]]).length).toBeGreaterThanOrEqual(3);
  });

  it('finds where the back camera points', () => {
    const upright = cameraDirection(0, 90, 0);
    expect(upright.bearing).toBeCloseTo(0, 5);
    expect(upright.pitch).toBeCloseTo(0, 5);
    expect(cameraDirection(270, 90, 0).bearing).toBeCloseTo(90, 5);
    expect(cameraDirection(0, 60, 0).pitch).toBeCloseTo(-30, 5);
    expect(cameraDirection(270, 0, 0).bearing).toBeCloseTo(90, 5);
  });

  it('puts GPS fixes on the map', () => {
    const geo = { lat: 31.7852, lon: 35.2123, x: 60, y: 80 };
    expect(gpsToMap(geo, 0, 31.7852, 35.2123)).toEqual({ x: 60, y: 80 });
    expect(gpsToMap(geo, 0, 31.7861, 35.2123).y).toBeCloseTo(-19.9, 0);
    expect(gpsToMap(geo, 90, 31.7852, 35.2134).y).toBeCloseTo(-24, 0);
  });
});

describe('photo colours', () => {
  it('picks the vivid colours over grey and keeps text readable', () => {
    const pixels = [...Array(60).fill([120, 120, 120, 255]), ...Array(30).fill([210, 30, 30, 255]), ...Array(20).fill([240, 210, 30, 255])].flat();
    expect(dominantColors(pixels, 2)).toEqual(['#d21e1e', '#f0d21e']);
    expect(readableOn('#f0d21e')).toBe('#1a1a1a');
    expect(readableOn('#1c5fae')).toBe('#ffffff');
  });
});

describe('AI list service', () => {
  it('turns answers into list lines and rejects anything else', () => {
    const lines = linesFromAi({ lines: [
      { raw: 'עגבניות לסלט', productId: 'tomato', quantity: 500, unit: 'g' },
      { raw: 'משהו מתוק', productId: 'invented', quantity: null, unit: null },
    ] }, market);
    expect(lines).toMatchObject([{ productId: 'tomato', amount: 0.5 }, { productId: null, raw: 'משהו מתוק' }]);
    expect(() => linesFromAi({ nope: 1 }, market)).toThrow();
  });
});
