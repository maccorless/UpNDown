import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAST_TEN_CARD_SIZE, LAST_TEN_DOWN, LAST_TEN_INK, LAST_TEN_UP } from '@upndown/shared-types';

// SVG to PNG. The fonts come along in apps/server/fonts: the production image has none of its own.
const FONT_FILES = ['Outfit_600SemiBold.ttf', 'Outfit_700Bold.ttf', 'Outfit_800ExtraBold.ttf'];
const KEEP = 200; // About 40 KB each.
const AT_ONCE = 2;
const MAX_WAITING = 20;

function fontFiles(): string[] {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 9; i += 1) {
    for (const candidate of [path.join(dir, 'fonts'), path.join(dir, 'apps', 'server', 'fonts')]) {
      if (existsSync(path.join(candidate, FONT_FILES[0]!))) return FONT_FILES.map((file) => path.join(candidate, file));
    }
    dir = path.dirname(dir);
  }
  throw new Error('Outfit font files not found');
}

export async function renderPng(svg: string): Promise<Buffer> {
  // Loaded on first use: a platform without the native module loses the pictures, not the game.
  const { renderAsync } = await import('@resvg/resvg-js');
  const image = await renderAsync(svg, { font: { loadSystemFonts: false, fontFiles: fontFiles(), defaultFontFamily: 'Outfit' } });
  return image.asPng();
}

export class PicturesBusy extends Error {}

// Keeps the latest pictures, draws the same one once however many ask, and only a few at a time.
export class PictureStore {
  private readonly kept = new Map<string, Buffer>();
  private readonly drawing = new Map<string, Promise<Buffer>>();
  private readonly waiting: Array<() => void> = [];
  private active = 0;

  constructor(private readonly render: (svg: string) => Promise<Buffer> = renderPng, private readonly keep = KEEP) {}

  /** True when asking for it costs no drawing. */
  has(name: string): boolean { return this.kept.has(name) || this.drawing.has(name); }

  /** `always`: waits however long the queue is, for the few pictures everything else falls back on (one a day, and the site's). */
  async get(name: string, svg: () => string, always = false): Promise<Buffer> {
    const kept = this.kept.get(name);
    if (kept) {
      this.kept.delete(name);
      this.kept.set(name, kept);
      return kept;
    }
    const underway = this.drawing.get(name);
    if (underway) return underway;
    const job = this.draw(name, svg, always).finally(() => { this.drawing.delete(name); });
    this.drawing.set(name, job);
    return job;
  }

  private async draw(name: string, svg: () => string, always: boolean): Promise<Buffer> {
    if (this.active >= AT_ONCE) {
      if (!always && this.waiting.length >= MAX_WAITING) throw new PicturesBusy('Too many pictures being drawn');
      // The one that finishes hands its place over, so `active` stays as it is.
      await new Promise<void>((resolve) => { if (always) this.waiting.unshift(resolve); else this.waiting.push(resolve); });
    } else this.active += 1;
    try {
      const png = await this.render(svg());
      this.kept.set(name, png);
      if (this.kept.size > this.keep) this.kept.delete(this.kept.keys().next().value!);
      return png;
    } finally {
      const next = this.waiting.shift();
      if (next) next(); else this.active -= 1;
    }
  }
}

// The main site's own picture: the two cards of the logo, the name, and what it is.
export function siteCardSvg(): string {
  const { width, height } = LAST_TEN_CARD_SIZE;
  const words = (y: number, size: number, weight: number, fill: string, text: string): string =>
    `<text x="560" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" font-family="Outfit">${text}</text>`;
  const card = (x: number, y: number, turn: number, fill: string, up: boolean): string =>
    `<g transform="translate(${x} ${y}) rotate(${turn})"><rect x="-105" y="-150" width="210" height="300" rx="34" fill="${fill}"/><path transform="scale(2.7)${up ? '' : ' rotate(180)'}" d="M0-34 L25-5 H10 V30 H-10 V-5 H-25 Z" fill="#fff"/></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="${LAST_TEN_INK}"/>`
    + card(200, 290, -8, LAST_TEN_UP, true) + card(385, 345, 8, LAST_TEN_DOWN, false)
    + words(300, 124, 800, '#fff', 'UpNDown') + words(372, 42, 600, '#c9d3e6', 'A card game you win together,') + words(424, 42, 600, '#c9d3e6', 'and one small puzzle a day.') + '</svg>';
}
