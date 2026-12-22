// Compares ways of reading a list on lines that were never trained on.
// node scripts/model/evaluate.mjs <model.bin> [lines file] [phrases.json from make_data]
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({ resolve: (name, context, next) => next(/^\.\.?\/.*(?<!\.\w+)$/.test(name) ? `${name}.ts` : name, context) });
const { ListModel } = await import('../../src/model/listModel.ts');
const { matchWithModel } = await import('../../src/model/matchWithModel.ts');
const { matchNames, normalize } = await import('../../src/utils/parseList.ts');

const [file, linesFile = 'data/model/heldout.txt', phrasesFile] = process.argv.slice(2);
const market = JSON.parse(readFileSync('data/markets/machane-yehuda.json', 'utf8'));
const buffer = readFileSync(file);
const model = new ListModel(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length));
const shown = new Set(phrasesFile && existsSync(phrasesFile) ? JSON.parse(readFileSync(phrasesFile, 'utf8')) : []);
const tests = readFileSync(linesFile, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => {
  const [text, ids, stall] = l.split('|');
  return { text, words: normalize(text).split(' '), ids, stall, kind: ids === '?' ? 'not sold' : stall ? 'names a shop' : ids.includes(',') ? 'several items' : 'one item' };
});
const readers = {
  rules: (words) => ({ items: matchNames(words, market.products) }),
  model: (words) => ({ items: model.read(words).filter((f) => f.kind === 'product'), stallId: model.read(words).find((f) => f.kind === 'stall')?.id }),
  both: matchWithModel(model, market),
};
const verbose = process.argv.includes('-v');
for (const [name, read] of Object.entries(readers)) {
  const groups = {};
  const wrong = [];
  for (const t of tests) {
    const { items, stallId } = read(t.words);
    const got = items.map((i) => i.id ?? '?').join() || '?';
    const right = got === t.ids && (!t.stall || t.stall === stallId);
    // A shop nobody named would quietly change the route.
    const keys = ['all', t.kind, ...(shown.size && t.ids !== '?' ? [shown.has(t.words.join(' ')) ? 'phrase was in training' : 'phrase is new'] : [])];
    for (const g of keys) (groups[g] ??= [0, 0]).forEach((_, i, a) => { a[i] += i ? 1 : Number(right); });
    if (!t.stall && stallId) (groups['invented shop'] ??= [0])[0]++;
    if (!right) wrong.push(`${t.text} -> ${got} ${stallId ?? ''}`);
  }
  console.log(name, Object.entries(groups).map(([k, v]) => `${k}: ${v.join('/')}`).join(' | '));
  if (verbose && name === 'both') console.log(wrong.join('\n'));
}
const start = performance.now();
for (const t of tests) model.read(t.words);
console.log(`${((performance.now() - start) / tests.length).toFixed(2)} ms a line`);
