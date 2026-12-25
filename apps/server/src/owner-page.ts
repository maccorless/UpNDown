import type { Response } from 'express';

// What the owner's two statistics pages (/stats and /daily/stats) share: plain HTML with no script, sent whole and only to the owner.
export const STATS_PERIODS = [7, 30, 90, 365] as const;
export const periodOf = (asked: unknown): number => STATS_PERIODS.find((n) => String(n) === asked) ?? 30;

export function sendOwnerPage(res: Response, status: number, html: string): void {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
  res.status(status).type('html').send(html);
}

// Player names are whatever people typed.
export const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const count = (n: number): string => n.toLocaleString('en-US');
export const percent = (rate: number | null): string => (rate === null ? '–' : `${Math.round(rate * 100)}%`);
export const dayText = (date: string | Date): string => new Date(date).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).replace(' ', '\u00a0');

const CSS = `*{box-sizing:border-box}body{margin:0;background:#f4f6fa;color:#0c1f3f;font:16px/1.45 system-ui,sans-serif}
main{max-width:1000px;margin:0 auto;padding:20px 16px 48px}header{display:flex;flex-wrap:wrap;gap:8px 20px;align-items:baseline;justify-content:space-between}
h1{margin:0;font-size:26px}h2{margin:36px 0 4px;font-size:19px}p{margin:4px 0 10px;max-width:68ch}.quiet{color:#47587a}a{color:#0b5c9c}
nav{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0}nav a{padding:9px 14px;border:1px solid #b9c5da;border-radius:20px;background:#fff;text-decoration:none}nav a[aria-current]{background:#0c1f3f;border-color:#0c1f3f;color:#fff}
.goals,.tiles{display:grid;gap:12px}.goals{grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}.tiles{grid-template-columns:repeat(auto-fit,minmax(130px,1fr));margin-top:12px}
.goals div,.tiles div{padding:14px 16px;border-radius:12px;background:#fff}.goals b,.tiles b{display:block;font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums}.goals b{font-size:36px}
.met{color:#066357}.short{color:#a82a21}.table{overflow-x:auto;border-radius:12px;background:#fff}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:9px 12px;text-align:right;white-space:nowrap;border-top:1px solid #e3e8f1}thead th{border-top:0;font-size:14px;color:#47587a}th:first-child,td:first-child,.l{text-align:left}tbody th{font-weight:600}.l,tbody th{white-space:normal}@media(max-width:480px){th,td{padding:9px 8px}}
.go{display:inline-block;margin:12px 0;padding:13px 22px;border-radius:26px;background:#0c1f3f;color:#fff;text-decoration:none;font-weight:600}a:focus-visible,.table:focus-visible{outline:3px solid #d98e00;outline-offset:2px}`;

export const page = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;

/** What everybody else gets. */
export const privatePage = (owned: boolean, refused: boolean): string => page('Private page', `<h1>This page is private</h1>
<p>${refused ? 'That Google account cannot open it.' : 'Only the owner of UpNDown can open it.'}</p>
${owned ? `<a class="go" href="/auth/google/start?owner=1">${refused ? 'Try another Google account' : 'I am the owner: check with Google'}</a>
<p class="quiet">Google is asked for your email address, only to check it. It is not kept.</p>` : ''}<p><a href="/">UpNDown</a> &middot; <a href="/daily">UpNDown Daily</a></p>`);

export function table(label: string, heads: readonly string[], rows: ReadonlyArray<readonly string[]>, empty: string, words = 1): string {
  if (rows.length === 0) return `<p class="quiet">${empty}</p>`;
  const left = (i: number): string => (i > 0 && i < words ? ' class="l"' : '');
  return `<div class="table" tabindex="0" role="region" aria-label="${label}"><table><thead><tr>${heads.map((h, i) => `<th scope="col"${left(i)}>${h}</th>`).join('')}</tr></thead><tbody>${
    rows.map((row) => `<tr>${row.map((cell, i) => (i === 0 ? `<th scope="row">${cell}</th>` : `<td${left(i)}>${cell}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export const tile = (name: string, n: string): string => `<div>${name}<b>${n}</b></div>`;
export const periods = (days: number): string =>
  `<nav aria-label="Period">${STATS_PERIODS.map((n) => `<a href="?days=${n}"${n === days ? ' aria-current="page"' : ''}>${n === 365 ? 'A year' : `${n} days`}</a>`).join('')}</nav>`;
