import type { Market } from '../types/market';
import { matchNames, editDistance, isQuantityWord, nameOf, normalize, type Match, type Matcher } from '../utils/parseList';
import type { ListModel } from './listModel';

/** Below these the model is guessing. */
const SURE = 0.5;
const SURE_OF_STALL = 0.6;

const JOINS = new Set(['עם', 'בטעם', 'בלי', 'ללא', 'של', 'בסגנון'].map(normalize));

const isAlmost = (a: string, b: string) => a === b || (b.length >= 4 && editDistance(a, b, 1) <= 1);
/** A stall counts only when a word of its name is really there, perhaps after "from the" or misspelt. */
const isNamed = (words: readonly string[], name: string) => {
  const parts = normalize(name).split(' ').filter((p) => p.length > 1);
  return words.some((w) => [w, w.slice(1), w.slice(2)].some((form) => parts.some((p) => isAlmost(form, p))));
};

/**
 * Reads lines with the model, and falls back to matching names where it is unsure.
 * Name matching also covers products and stalls added to the map after training.
 */
export function matchWithModel(model: ListModel, market: Market): Matcher {
  const products = new Set(market.products.map((p) => p.id));
  const trained = new Set(model.products);
  const added = market.products.filter((p) => !trained.has(p.id));
  const stallNames = new Map(market.stalls.map((s) => [s.id, s.name]));
  // The same id in another market can be a different shop.
  const sameStall = new Set(model.stalls.filter((s) => stallNames.get(s.id) === s.name).map((s) => s.id));

  return (words) => {
    const fresh = added.length > 0 ? matchNames(words, added) : [];
    const isFree = (m: { start: number; end: number }, taken: readonly Match[]) => taken.every((t) => m.end <= t.start || m.start >= t.end);
    const items: Match[] = [...fresh];
    const unsure: Match[] = [];
    let stallId: string | undefined;
    const stallWords: Match[] = [];
    for (const found of model.read(words)) {
      const { id, start, end, confidence } = found;
      if (found.kind === 'stall') {
        if (confidence < SURE_OF_STALL || !sameStall.has(id!) || !isNamed(words.slice(start, end), stallNames.get(id!)!)) continue;
        stallId ??= id!;
        stallWords.push({ id, start, end });
      } else if (isFree(found, items)) {
        // A name exactly as the map has it needs no guess.
        const named = nameOf(words.slice(start, end), market.products);
        if (named) items.push({ id: named, start, end });
        else if (id !== null && confidence >= SURE && products.has(id)) items.push({ id, start, end });
        else unsure.push({ id: null, start, end });
      }
    }
    // Right after a product, another word describes it ("lemon for tea") unless "and" or an amount sets it apart.
    const describes = (m: Match) => items.some((i) => i.end <= m.start && !words.slice(i.end, m.start + 1).some((w) => w.startsWith('ו') || isQuantityWord(w)));
    // Names written as in the map, wherever the model has no answer.
    for (const m of matchNames(words, market.products)) {
      // "Garlic parsley": a plain product name is an item. "With raisins", "for tea" is not. Losing an item is worse than an extra one.
      const isPlain = nameOf(words.slice(m.start, m.end), market.products) !== undefined && !JOINS.has(words[m.start - 1] ?? '');
      if (isFree(m, [...items, ...stallWords]) && (isPlain || !describes(m))) items.push(m);
    }
    for (const m of unsure) if (isFree(m, items) && !describes(m)) items.push(m);
    items.sort((a, b) => a.start - b.start);
    // "Entrecote, 300 grams, for steak" is one item, not two.
    const once = items.filter((m, i) => m.id === null || words[m.start]!.startsWith('ו') || !items.slice(0, i).some((earlier) => earlier.id === m.id));
    return { items: once, ...(stallId && { stallId }) };
  };
}
