import { LAST_TEN_SAMPLE, lastTenClock, lastTenVerdict, type LastTenResult } from './last-ten.js';

// The UpNDown Daily picture, 1200 by 630 (the size link previews use), as SVG text. It shows the sample board, never the day's
// own, and beside it either an invitation or a result. The server turns it into a PNG; places without the server draw it on
// a canvas. Everything in it is a number or a fixed phrase, so nothing needs escaping.
export const LAST_TEN_CARD_SIZE = { width: 1200, height: 630 } as const;
// The number goes up when the picture changes, so that nobody is served an old one: pictures are kept for a year.
export const lastTenCardPath = (name: string): string => `/daily/card/${name}.png?v=2`;
export const LAST_TEN_INK = '#0c1f3f';
export const LAST_TEN_UP = '#087f72';
export const LAST_TEN_DOWN = '#d43a30';
const AMBER = '#ffc247';
const FONT = `font-family="Outfit, 'Avenir Next', 'Segoe UI', sans-serif"`;

const text = (x: number, y: number, size: number, weight: number, fill: string, words: string, anchor = 'middle'): string =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" ${FONT}>${words}</text>`;
const card = (x: number, y: number, w: number, h: number, value: number, size: number): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${w * 0.13}" fill="#fff"/>${text(x + w / 2, y + h / 2 + size * 0.35, size, 800, LAST_TEN_INK, String(value))}`;
const arrow = (x: number, y: number, up: boolean): string =>
  `<path transform="translate(${x} ${y})${up ? '' : ' rotate(180)'}" d="M0-26 L25 3 H10 V26 H-10 V3 H-25 Z" fill="#fff"/>`;

// The ten steps, as tiles: a plain tick, or how many wrong turns were made there.
function steps(r: LastTenResult, x: number, y: number): string {
  return r.wrong.map((wrong, i) => {
    const left = x + (i % 5) * 86;
    const top = y + Math.floor(i / 5) * 86;
    const fill = wrong === 0 ? LAST_TEN_UP : wrong === 1 ? AMBER : LAST_TEN_DOWN;
    const mark = wrong === 0
      ? `<path d="M${left + 20} ${top + 38} l12 13 l23 -27" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`
      : text(left + 37, top + 51, 40, 800, wrong === 1 ? LAST_TEN_INK : '#fff', wrong === 9 ? '9+' : String(wrong));
    return `<rect x="${left}" y="${top}" width="74" height="74" rx="14" fill="${fill}"/>${mark}`;
  }).join('');
}

/** `tens`: how many plays of the answer are 10-backs. Said with a result, without saying which. */
export function lastTenCardSvg(no: number, result: LastTenResult | null, tens = 0, where = 'upndown.cloud/daily'): string {
  const { width, height } = LAST_TEN_CARD_SIZE;
  const split = 640;
  const board = [
    `<rect width="${split / 2}" height="262" fill="${LAST_TEN_UP}"/><rect x="${split / 2}" width="${split / 2}" height="262" fill="${LAST_TEN_DOWN}"/>`,
    arrow(66, 131, true), card(120, 46, 130, 170, LAST_TEN_SAMPLE.up, 76),
    arrow(split - 66, 131, false), card(split - 250, 46, 130, 170, LAST_TEN_SAMPLE.down, 62),
    ...LAST_TEN_SAMPLE.stacks.map((stack, s) => stack
      .map((value, i) => ({ value, y: 300 + (stack.length - 1 - i) * 56 }))
      .reverse()
      .map(({ value, y }, back, all) => {
        const front = back === all.length - 1;
        const x = 62 + s * 182;
        return front
          ? card(x, y, 152, 134, value, 76)
          : `<rect x="${x}" y="${y}" width="152" height="90" rx="16" fill="#c9d3e6" stroke="#0c1f3f" stroke-width="3"/>${text(x + 76, y + 43, 40, 700, LAST_TEN_INK, String(value))}`;
      }).join(''))
  ].join('');
  const mid = (split + width) / 2;
  const side = result
    ? [
        text(mid, 92, 40, 700, LAST_TEN_INK, `UpNDown Daily No. ${no}`),
        text(mid, 226, 150, 800, LAST_TEN_INK, lastTenClock(result.seconds)),
        text(mid, 284, 38, 600, LAST_TEN_INK, lastTenVerdict(result)),
        steps(result, mid - 209, 314),
        tens > 0 ? text(mid, 522, 30, 700, LAST_TEN_UP, `${tens} special play${tens === 1 ? '' : 's'} (10-back)`) : '',
        text(mid, 575, 30, 600, '#47587a', where)
      ].join('')
    : [
        text(mid, 140, 64, 800, LAST_TEN_INK, 'UpNDown Daily'),
        text(mid, 214, 38, 600, LAST_TEN_INK, `Puzzle No. ${no}`),
        text(mid, 326, 40, 600, LAST_TEN_INK, 'Ten cards. Two piles.'),
        text(mid, 380, 40, 600, LAST_TEN_INK, 'One answer.'),
        `<rect x="${mid - 190}" y="424" width="380" height="82" rx="41" fill="${LAST_TEN_INK}"/>`,
        text(mid, 479, 38, 700, '#fff', 'Can you find it?'),
        text(mid, 575, 30, 600, '#47587a', where)
      ].join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#fff"/><rect width="${split}" height="${height}" fill="${LAST_TEN_INK}"/>${board}${side}</svg>`;
}
