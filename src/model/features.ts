/** Turns a word into letter-group features. Training and the app both use this file, so they always agree. */
export const BUCKETS = 4096;
export const MAX_FEATURES = 24;
const NUMBER = '#';

function bucket(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  hash ^= hash >>> 15;
  // Bucket 0 means "nothing here".
  return 1 + ((hash >>> 0) % (BUCKETS - 1));
}

/** `word` is already normalised (see `normalize`). */
export function wordFeatures(word: string): number[] {
  if (/^\d/.test(word)) return [bucket(NUMBER)];
  const marked = `<${word}>`;
  const features = [bucket(`=${word}`)];
  for (const size of [3, 2, 4]) {
    for (let i = 0; i + size <= marked.length && features.length < MAX_FEATURES; i++) features.push(bucket(marked.slice(i, i + size)));
  }
  return features;
}
