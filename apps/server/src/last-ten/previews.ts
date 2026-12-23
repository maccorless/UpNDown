import { LAST_TEN_CARD_SIZE, lastTenCardPath, lastTenClock, lastTenVerdict, packLastTenResult, type LastTenDay, type LastTenResult } from '@upndown/shared-types';

export const PREVIEW_MARK = '<!--preview-->';

export interface Preview {
  title: string;
  description: string;
  /** Where search engines should send people. */
  canonical: string;
  /** This page's own address. Facebook reads the preview from here, so for a result it must be the result's link. */
  url: string;
  image: string;
  alt: string;
  index: boolean;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

export function previewTags(p: Preview): string {
  const meta = (attr: 'name' | 'property', name: string, content: string | number): string => `<meta ${attr}="${name}" content="${escapeHtml(String(content))}" />`;
  return [
    `<title>${escapeHtml(p.title)}</title>`,
    meta('name', 'description', p.description),
    `<link rel="canonical" href="${escapeHtml(p.canonical)}" />`,
    ...(p.index ? [] : [meta('name', 'robots', 'noindex')]),
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', 'UpNDown'),
    meta('property', 'og:title', p.title),
    meta('property', 'og:description', p.description),
    meta('property', 'og:url', p.url),
    meta('property', 'og:image', p.image),
    meta('property', 'og:image:type', 'image/png'),
    meta('property', 'og:image:width', LAST_TEN_CARD_SIZE.width),
    meta('property', 'og:image:height', LAST_TEN_CARD_SIZE.height),
    meta('property', 'og:image:alt', p.alt),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'twitter:title', p.title),
    meta('name', 'twitter:description', p.description),
    meta('name', 'twitter:image', p.image),
    meta('name', 'twitter:image:alt', p.alt)
  ].join('\n    ');
}

// Puts the tags in place of the mark. The page's own title and description go: a page must not have two. A page without the mark is left as it is.
export function fillPreview(html: string, preview: Preview): string {
  if (!html.includes(PREVIEW_MARK)) return html;
  return html
    .replace(/<title>[^<]*<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[^>]*>\s*/i, '')
    .replace(PREVIEW_MARK, () => previewTags(preview));
}

const RULES = 'Ten cards, two piles, one answer. A new two-minute card puzzle every day, free and with no sign-up.';

export function sitePreview(base: string): Preview {
  return {
    title: 'UpNDown: a card game you win together',
    description: 'Play cards up and down four piles until none are left, alone or with up to six people, or solve the daily puzzle, UpNDown Daily. Free, in your browser.',
    canonical: `${base}/`, url: `${base}/`, image: `${base}${lastTenCardPath('site')}`,
    alt: 'UpNDown: a card game you win together, and one small puzzle a day.', index: true
  };
}

// `today` is null when there is no puzzle to show; the page then says so itself.
export function lastTenPreview(base: string, today: LastTenDay | null, embed = false): Preview {
  const home = `${base}/daily`;
  const shared = { description: RULES, canonical: home, url: home, index: !embed };
  if (!today) return { ...shared, title: 'UpNDown Daily, the two-minute card puzzle', image: `${base}${lastTenCardPath('site')}`, alt: 'UpNDown, the home of UpNDown Daily.' };
  return {
    ...shared, title: `UpNDown Daily No. ${today.no}: can you find the one answer?`, image: `${base}${lastTenCardPath(`day-${today.no}`)}`,
    alt: `UpNDown Daily puzzle No. ${today.no}: ten cards in three stacks, to be placed on an Up pile and a Down pile. The cards shown are a sample.`
  };
}

export function resultPreview(base: string, result: LastTenResult): Preview {
  const code = packLastTenResult(result);
  const clock = lastTenClock(result.seconds);
  return {
    title: `${clock} on UpNDown Daily No. ${result.no}. Can you beat it?`,
    description: `${lastTenVerdict(result)}. ${RULES}`,
    canonical: `${base}/daily`, url: `${base}/daily/r/${code}`, image: `${base}${lastTenCardPath(code)}`,
    alt: `UpNDown Daily No. ${result.no} solved in ${clock}. ${lastTenVerdict(result)}.`, index: false
  };
}

// The site's own address, from settings only: a Host header can say anything. PUBLIC_BASE_URL first, then the first allowed origin.
export function siteBase(publicBaseUrl: string | undefined, allowedOrigins: readonly string[]): string {
  for (const candidate of [publicBaseUrl?.trim(), ...allowedOrigins]) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin;
    } catch { /* Not an address: try the next. */ }
  }
  return 'https://upndown.cloud';
}

// The address printed in the picture. The space holds about 36 letters.
export function printedAddress(base: string): string | undefined {
  const { host, hostname } = new URL(base);
  if (hostname === 'localhost' || hostname === '127.0.0.1') return undefined;
  return host.length > 27 ? 'UpNDown Daily' : `${host}/daily`;
}
