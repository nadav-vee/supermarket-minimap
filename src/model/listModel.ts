import { BUCKETS, wordFeatures } from './features';

/** What the model found in one line of the list. `start` and `end` count words. */
export interface Found {
  kind: 'product' | 'stall';
  /** Null: something the market does not sell. */
  id: string | null;
  start: number;
  end: number;
  /** 0 to 1. */
  confidence: number;
}

interface Header {
  layers: number;
  arrays: { name: string; shape: number[] }[];
  products: string[];
  stalls: { id: string; name: string }[];
}

const ITEM_REST = 2;
const STALL = 3;

function softmax(values: Float32Array): Float32Array {
  const top = values.reduce((a, b) => Math.max(a, b), -Infinity);
  const powers = values.map((v) => Math.exp(v - top));
  const sum = powers.reduce((a, b) => a + b, 0);
  return powers.map((v) => v / sum);
}

/** The small network trained by `scripts/model`. Runs on the phone; no text leaves it. */
export class ListModel {
  readonly products: readonly string[];
  readonly stalls: readonly { id: string; name: string }[];
  private readonly layers: number;
  private readonly arrays = new Map<string, { weights: Float32Array; columns: number }>();

  constructor(file: ArrayBuffer) {
    const size = new DataView(file).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, size))) as Header;
    this.products = header.products;
    this.stalls = header.stalls;
    this.layers = header.layers;
    let at = 4 + size;
    for (const { name, shape } of header.arrays) {
      const [rows, columns] = shape as [number, number | undefined];
      if (columns === undefined) {
        this.arrays.set(name, { weights: new Float32Array(file, at, rows), columns: rows });
        at += rows * 4;
        continue;
      }
      // Whole numbers from -127 to 127, with one scale per row.
      const scales = new Float32Array(file, at, rows);
      const small = new Int8Array(file, at + rows * 4, rows * columns);
      const weights = new Float32Array(small.length);
      for (let i = 0; i < small.length; i++) weights[i] = small[i]! * scales[Math.floor(i / columns)]!;
      this.arrays.set(name, { weights, columns });
      at += rows * 4 + rows * columns;
      at += (4 - (at % 4)) % 4;
    }
    if (at !== file.byteLength || this.arrays.get('embed')?.weights.length !== BUCKETS * this.embedSize) throw new Error('The list model file is damaged');
  }

  private get embedSize() {
    return this.arrays.get('embed')!.columns;
  }

  private dense(input: Float32Array, name: string, bias: string): Float32Array {
    const { weights, columns } = this.arrays.get(name)!;
    const result = this.arrays.get(bias)!.weights.slice();
    for (let i = 0; i < input.length; i++) {
      const value = input[i]!;
      if (value !== 0) for (let j = 0; j < columns; j++) result[j]! += value * weights[i * columns + j]!;
    }
    return result;
  }

  private embed(word: string): Float32Array {
    const { weights, columns } = this.arrays.get('embed')!;
    const features = wordFeatures(word);
    const result = new Float32Array(columns);
    for (const f of features) for (let j = 0; j < columns; j++) result[j]! += weights[f * columns + j]!;
    return result.map((v) => v / Math.sqrt(features.length));
  }

  /** Scores for each word: its role, its product and its stall. */
  score(words: readonly string[]) {
    const embedded = words.map((w) => this.embed(w));
    let hidden = embedded;
    for (let layer = 0; layer < this.layers; layer++) {
      const width = hidden[0]?.length ?? 0;
      const previous = hidden;
      hidden = previous.map((own, i) => {
        const near = new Float32Array(width * 3);
        for (const [slot, side] of [previous[i - 1], own, previous[i + 1]].entries()) if (side) near.set(side, slot * width);
        const next = this.dense(near, `conv${layer}`, `bias${layer}`).map((v) => Math.max(0, v));
        return layer === 0 ? next : next.map((v, j) => v + own[j]!);
      });
    }
    return hidden.map((h, i) => {
      const input = new Float32Array(h.length + embedded[i]!.length);
      input.set(h);
      input.set(embedded[i]!, h.length);
      return { tag: this.dense(input, 'tag', 'tag_bias'), product: this.dense(input, 'product', 'product_bias'), stall: this.dense(input, 'stall', 'stall_bias') };
    });
  }

  /** `words` are normalised, as the training lines were. */
  read(words: readonly string[]): Found[] {
    const scores = this.score(words);
    const roles = scores.map(({ tag }) => tag.indexOf(Math.max(...tag)));
    const found: Found[] = [];
    for (let start = 0; start < words.length; start++) {
      const role = roles[start]!;
      if (role === 0) continue;
      const kind = role === STALL ? 'stall' : 'product';
      let end = start + 1;
      while (end < words.length && roles[end] === (kind === 'stall' ? STALL : ITEM_REST)) end++;
      const sum = scores[start]![kind].slice();
      for (let i = start + 1; i < end; i++) for (let j = 0; j < sum.length; j++) sum[j]! += scores[i]![kind][j]!;
      const chances = softmax(sum.map((v) => v / (end - start)));
      const best = chances.indexOf(Math.max(...chances));
      const id = kind === 'stall' ? this.stalls[best]!.id : this.products[best] ?? null;
      found.push({ kind, id, start, end, confidence: chances[best]! });
      start = end - 1;
    }
    return found;
  }
}
