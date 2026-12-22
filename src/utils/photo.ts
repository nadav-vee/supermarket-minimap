type Rgb = [number, number, number];

const hex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const vividness = ([r, g, b]: Rgb) => {
  const max = Math.max(r, g, b);
  const saturation = max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
  return 0.05 + saturation * saturation * (max / 255);
};
const difference = (a: Rgb, b: Rgb) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0);

/** The colours that stand out in a strip of RGBA pixels. */
export function dominantColors(pixels: ArrayLike<number>, count: number): string[] {
  const buckets = new Map<number, { sum: Rgb; n: number }>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const color: Rgb = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
    const key = ((color[0] >> 5) << 6) | ((color[1] >> 5) << 3) | (color[2] >> 5);
    const bucket = buckets.get(key) ?? { sum: [0, 0, 0], n: 0 };
    color.forEach((v, c) => (bucket.sum[c]! += v));
    bucket.n++;
    buckets.set(key, bucket);
  }
  const ranked = [...buckets.values()]
    .map(({ sum, n }) => ({ color: sum.map((v) => v / n) as Rgb, n }))
    .sort((a, b) => b.n * vividness(b.color) - a.n * vividness(a.color));
  const picked: Rgb[] = [];
  for (const { color } of ranked) {
    if (picked.length < count && picked.every((p) => difference(p, color) > 90)) picked.push(color);
  }
  return picked.map(hex);
}

export function readableOn(background: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16));
  return r! * 0.299 + g! * 0.587 + b! * 0.114 > 150 ? '#1a1a1a' : '#ffffff';
}

export interface StallPhoto {
  photo: string;
  signColor: string;
  signTextColor: string;
  goodsColors: string[];
}

const PHOTO_WIDTH = 720;

/** Shrinks a photo of a stall front and reads its sign colour (top) and goods colours (below). */
export async function readStallPhoto(file: Blob): Promise<StallPhoto> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(PHOTO_WIDTH, bitmap.width);
  canvas.height = Math.round((bitmap.height * canvas.width) / bitmap.width);
  const context = canvas.getContext('2d')!;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const strip = (from: number, to: number) => {
    const y = Math.floor(canvas.height * from);
    return context.getImageData(0, y, canvas.width, Math.max(1, Math.floor(canvas.height * to) - y)).data;
  };
  const signColor = dominantColors(strip(0, 0.35), 1)[0] ?? '#444444';
  return {
    photo: canvas.toDataURL('image/jpeg', 0.78),
    signColor,
    signTextColor: readableOn(signColor),
    goodsColors: dominantColors(strip(0.35, 1), 3),
  };
}
