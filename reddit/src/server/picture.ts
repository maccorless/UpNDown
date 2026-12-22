import { deflateSync, inflateSync } from 'node:zlib';
import type { LastTenDay } from '@upndown/shared-types';
import { ART } from '../../generated/art.js';

// The day's board as a PNG for link previews. There is no picture library here (Reddit runs one plain JavaScript file), so
// build/art.ts draws the empty board and the digits when the app is built, and this puts the digits in their places.
interface Glyph { width: number; left: number; w: number; h: number; top: number; at: number }
export interface Art {
  width: number;
  height: number;
  /** Deflated RGB, row by row. */
  board: string;
  /** Deflated coverage (0 to 255) of all glyphs, one after another. */
  masks: string;
  styles: Record<string, Record<string, Glyph>>;
  /** Where each number goes, in the order: puzzle number, Up, Down, then the cards. */
  places: Array<{ x: number; y: number; style: string; prefix: string; fill: [number, number, number] }>;
}

function crc32(data: Buffer): number {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return ~crc >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export function boardPng(day: LastTenDay, art: Art = ART): Buffer {
  const { width, height } = art;
  const rgb = inflateSync(Buffer.from(art.board, 'base64'));
  const masks = inflateSync(Buffer.from(art.masks, 'base64'));
  const numbers = [day.no, day.up, day.down, ...day.stacks.flat()];
  art.places.forEach((place, i) => {
    const glyphs = [...`${place.prefix}${numbers[i]!}`].map((c) => art.styles[place.style]![c]!);
    let pen = place.x - glyphs.reduce((sum, g) => sum + g.width, 0) / 2;
    for (const g of glyphs) {
      const x0 = Math.round(pen) + g.left;
      for (let y = 0; y < g.h; y += 1) {
        for (let x = 0; x < g.w; x += 1) {
          const cover = masks[g.at + y * g.w + x]! / 255;
          if (cover === 0) continue;
          const at = ((place.y + g.top + y) * width + x0 + x) * 3;
          for (let c = 0; c < 3; c += 1) rgb[at + c] = Math.round(rgb[at + c]! * (1 - cover) + place.fill[c]! * cover);
        }
      }
      pen += g.width;
    }
  });
  const rows = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y += 1) rgb.copy(rows, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
export const boardPicture = (day: LastTenDay): string => `data:image/png;base64,${boardPng(day).toString('base64')}`;
