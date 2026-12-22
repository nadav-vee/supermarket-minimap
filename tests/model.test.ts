import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { builtInMarket as market } from '../src/data/market';
import { ListModel } from '../src/model/listModel';
import { matchWithModel } from '../src/model/matchWithModel';
import type { Market } from '../src/types/market';
import { matchNames, normalize, parseList } from '../src/utils/parseList';

const bytes = readFileSync('src/model/list-model.bin');
const file = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer;
const model = new ListModel(file);
const read = (text: string, on: Market = market) => parseList(text, on.products, matchWithModel(model, on));

const heldOut = readFileSync('data/model/heldout.txt', 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => {
  const [text = '', ids = '', stall = ''] = l.split('|');
  return { words: normalize(text).split(' '), ids, stall };
});

describe('the list model', () => {
  it('stays small', () => expect(bytes.length).toBeLessThan(400 * 1024));

  it('knows the products and shops of the built-in map', () => {
    expect([...model.products].sort()).toEqual(market.products.map((p) => p.id).sort());
    expect(model.stalls).toEqual(market.stalls.map(({ id, name }) => ({ id, name })));
  });

  it('beats name matching on lines it was not trained on', () => {
    const match = matchWithModel(model, market);
    const right = (reader: (words: string[]) => { items: { id: string | null }[]; stallId?: string }) =>
      heldOut.filter(({ words, ids, stall }) => {
        const { items, stallId = '' } = reader(words);
        return (items.map((i) => i.id ?? '?').join() || '?') === ids && stallId === stall;
      }).length / heldOut.length;
    const byNames = right((words) => ({ items: matchNames(words, market.products) }));
    expect(right(match)).toBeGreaterThan(byNames + 0.05);
  });

  it('recognises every product by its own name', () => {
    for (const p of market.products) expect(read(p.name).map((l) => l.productId), p.name).toEqual([p.id]);
  });

  it('keeps the amount and the shop next to the product', () => {
    expect(read('חצי קילו גבינה צהובה מבאשר')).toMatchObject([{ productId: 'yellow-cheese', amount: 0.5, stallId: 'etz-21' }]);
    expect(read('קילו עגבניות וחצי קילו מלפפונים וחלב')).toMatchObject([{ productId: 'tomato', amount: 1 }, { productId: 'cucumber', amount: 0.5 }, { productId: 'milk', amount: 1 }]);
  });

  it('tells an item from a description', () => {
    expect(read('שום פטרוזיליה וכוסברה').map((l) => l.productId)).toEqual(['garlic', 'parsley', 'coriander']);
    expect(read('חלה עם צימוקים').map((l) => l.productId)).toEqual(['challah']);
    expect(read('לימון לתה').map((l) => l.productId)).toEqual(['lemon']);
  });

  it('works with a map that changed after training', () => {
    const changed = structuredClone(market) as Market;
    changed.products = [...changed.products.filter((p) => p.id !== 'milk'), { ...changed.products[0]!, id: 'artichoke', name: 'ארטישוק', aliases: [] }];
    changed.stalls.find((s) => s.id === 'etz-21')!.name = 'חנות אחרת';
    expect(read('2 ארטישוק', changed)).toMatchObject([{ productId: 'artichoke' }]);
    expect(read('חלב', changed)[0]!.productId).toBeNull();
    expect(read('גבינה צהובה מבאשר', changed)[0]!.stallId).toBeUndefined();
  });

  it('refuses a damaged file', () => expect(() => new ListModel(file.slice(0, -64))).toThrow());
});
