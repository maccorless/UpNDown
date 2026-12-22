import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';
import { LAST_TEN_CARD_SIZE, lastTenCardSvg } from '@upndown/shared-types';
import type { Art } from '../src/server/picture.js';

// Draws the picture without its numbers, and every digit in each size, for src/server/picture.ts.
const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const fontFiles = ['600SemiBold', '700Bold', '800ExtraBold'].map((weight) => here(`../../apps/server/fonts/Outfit_${weight}.ttf`));
export const pixels = (svg: string): { width: number; height: number; pixels: Buffer; png: () => Buffer } => {
  const image = new Resvg(svg, { font: { loadSystemFonts: false, fontFiles, defaultFontFamily: 'Outfit' } }).render();
  return { width: image.width, height: image.height, pixels: image.pixels, png: () => image.asPng() };
};
const { width, height } = LAST_TEN_CARD_SIZE;

// The front cards are drawn last in each stack, so the numbers are told apart by their value: the nth number of a day is 10 + n.
const SAMPLE = { no: 10, date: '', grade: 1, up: 11, down: 12, stacks: [[13, 14, 15, 16], [17, 18, 19], [20, 21, 22]] };
const COUNT = 13;

export function makeArt(): Art {
  const places: Art['places'] = Array.from({ length: COUNT });
  const styles: Art['styles'] = {};
  const wanted = new Map<string, Set<string>>();
  const empty = lastTenCardSvg(SAMPLE, null, 'Play it on Reddit').replace(
    /<text x="([\d.]+)" y="([\d.]+)" font-size="(\d+)" font-weight="(\d+)" fill="(#[0-9a-f]+)"[^>]*>((?:Puzzle No\. )?)(\d+)<\/text>/g,
    (_all, x: string, y: string, size: string, weight: string, fill: string, prefix: string, value: string) => {
      const style = `${size}-${weight}`;
      const chars = wanted.get(style) ?? new Set('0123456789');
      for (const c of prefix) chars.add(c);
      wanted.set(style, chars);
      places[Number(value) - 10] = { x: Number(x), y: Math.round(Number(y)), style, prefix, fill: [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16)) as [number, number, number] };
      return '';
    });
  if (places.some((p) => !p)) throw new Error('lastTenCardSvg has changed: not every number was found. Look at build/art.ts.');

  const masks: Buffer[] = [];
  let at = 0;
  for (const [style, chars] of wanted) {
    const [size, weight] = style.split('-').map(Number) as [number, number];
    const box = size * 5;
    const base = size * 2;
    const draw = (words: string): { left: number; right: number; top: number; bottom: number; data: Buffer } => {
      const { pixels: data } = pixels(`<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}"><text x="${size}" y="${base}" font-family="Outfit" font-size="${size}" font-weight="${weight}" xml:space="preserve">${words}</text></svg>`);
      let [left, right, top, bottom] = [box, -1, box, -1];
      for (let y = 0; y < box; y += 1) for (let x = 0; x < box; x += 1) {
        if (data[(y * box + x) * 4 + 3]! === 0) continue;
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      return { left, right, top, bottom, data };
    };
    const bars = draw('HH');
    styles[style] = {};
    for (const c of chars) {
      const ink = draw(c);
      const w = Math.max(0, ink.right - ink.left + 1);
      const h = Math.max(0, ink.bottom - ink.top + 1);
      const mask = Buffer.alloc(w * h);
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) mask[y * w + x] = ink.data[((ink.top + y) * box + ink.left + x) * 4 + 3]!;
      // How far the pen moves: how much wider "H?H" is than "HH".
      styles[style][c] = { width: draw(`H${c}H`).right - bars.right, left: w ? ink.left - size : 0, top: h ? ink.top - base : 0, w, h, at };
      masks.push(mask);
      at += mask.length;
    }
  }
  const { pixels: rgba } = pixels(empty);
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i += 1) rgba.copy(rgb, i * 3, i * 4, i * 4 + 3);
  return { width, height, board: deflateSync(rgb, { level: 9 }).toString('base64'), masks: deflateSync(Buffer.concat(masks), { level: 9 }).toString('base64'), styles, places };
}
export function writeArt(): void {
  mkdirSync(here('../generated'), { recursive: true });
  writeFileSync(here('../generated/art.ts'), `// Made by build/art.ts.\nimport type { Art } from '../src/server/picture.js';\nexport const ART: Art = ${JSON.stringify(makeArt())};\n`);
}
