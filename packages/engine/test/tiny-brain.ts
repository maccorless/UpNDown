import { SOLO_BRAIN_MARK } from '../src/solo-brain.js';

// A made-up solitaire robot file: right in shape, random in content, small enough to be quick.
export function tinyBrainFile(seed = 1): ArrayBuffer {
  let s = seed;
  const random = (): number => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s / 0x7fffffff) * 2 - 1; };
  const [d, h1, h2, heads] = [4, 4, 4, 2];
  const floats = d + 4 * d * h1 + h1 + h1 * h2 + h2 + h2 * heads + heads;
  const rows = 101 * (98 * 6 + 1) * d;
  const file = new ArrayBuffer(20 + floats * 4 + rows);
  new Uint32Array(file, 0, 5).set([SOLO_BRAIN_MARK, d, h1, h2, heads]);
  const small = new Float32Array(file, 20, floats);
  for (let i = 0; i < floats; i += 1) small[i] = i < d ? 0.01 : random();
  const big = new Int8Array(file, 20 + floats * 4);
  for (let i = 0; i < rows; i += 1) big[i] = Math.round(random() * 100);
  return file;
}
