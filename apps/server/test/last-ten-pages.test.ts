import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { packLastTenResult } from '@upndown/shared-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMBED_SCRIPT } from '../src/last-ten/embed-script.js';
import { PicturesBusy, PictureStore } from '../src/last-ten/pictures.js';
import { fillPreview, previewTags, siteBase } from '../src/last-ten/previews.js';
import { lastTenRig, type LastTenRig } from './helpers/last-ten.js';

const CODE = packLastTenResult({ no: 12, seconds: 102, wrong: [0, 0, 1, 0, 0, 2, 0, 0, 0, 0], nudges: 0 });
const content = (html: string, name: string): string | undefined => new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(html)?.[1];

describe('pages and their link previews', () => {
  let rig: LastTenRig;
  afterEach(() => rig.stop());

  it('previews today\'s puzzle with absolute addresses, whatever the Host header says', async () => {
    rig = await lastTenRig({ day: 40 });
    const reply = await rig.get('/daily', { host: 'evil.example', 'x-forwarded-host': 'evil.example' });
    expect(reply.status).toBe(200);
    expect(reply.text).not.toContain('evil');
    expect(reply.text).not.toContain('<!--preview-->');
    expect(reply.text.match(/<title>/g)).toHaveLength(1);
    expect(reply.text).toContain('<link rel="canonical" href="https://play.example/daily" />');
    expect(content(reply.text, 'og:title')).toContain('UpNDown Daily No. 40');
    expect(content(reply.text, 'og:image')).toBe('https://play.example/daily/card/day-40.png?v=2');
    expect(content(reply.text, 'og:image:width')).toBe('1200');
    expect(content(reply.text, 'og:image:height')).toBe('630');
    expect(content(reply.text, 'og:image:alt')).toBeTruthy();
    expect(content(reply.text, 'twitter:card')).toBe('summary_large_image');
    expect(content(reply.text, 'twitter:image')).toBe('https://play.example/daily/card/day-40.png?v=2');
    expect(reply.headers['cache-control']).toBe('no-cache');
    expect(reply.headers['x-frame-options']).toBe('DENY');
    expect(reply.headers['content-security-policy']).toBeUndefined();
  });

  it('previews a result with its time and its own picture', async () => {
    rig = await lastTenRig({ day: 40 });
    const { text } = await rig.get(`/daily/r/${CODE}`);
    expect(content(text, 'og:title')).toBe('1:42 on UpNDown Daily No. 12. Can you beat it?');
    expect(content(text, 'og:image')).toBe(`https://play.example/daily/card/${CODE}.png?v=2`);
    // Facebook reads the preview of og:url, so it must be this link and not the plain page.
    expect(content(text, 'og:url')).toBe(`https://play.example/daily/r/${CODE}`);
    expect(content(text, 'og:description')).toContain('3 wrong turns');
  });

  it('falls back to today for a code that is broken, of a coming day, or an attack', async () => {
    rig = await lastTenRig({ day: 40 });
    const today = (await rig.get('/daily')).text;
    for (const code of ['nonsense', CODE.replace('12-', '41-'), CODE.replace('12-', '101-'), '%22%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E', '$%26']) {
      const reply = await rig.get(`/daily/r/${code}`);
      expect(reply.status).toBe(200);
      expect(reply.text).toBe(today);
    }
  });

  it('fills in the main site\'s preview at every address it answers', async () => {
    rig = await lastTenRig({ day: 40 });
    for (const target of ['/', '/index.html', '/?game=ABC123', '/some/route']) {
      const { text } = await rig.get(target);
      expect(content(text, 'og:title')).toContain('UpNDown');
      expect(content(text, 'og:url')).toBe('https://play.example/');
      expect(content(text, 'og:image')).toBe('https://play.example/daily/card/site.png?v=2');
      expect(text).not.toContain('<!--preview-->');
    }
    expect((await rig.get('/last-ten.html')).headers.location).toBe('/daily');
    // Links shared under its first name.
    expect((await rig.get('/last-ten')).headers.location).toBe('/daily');
    expect((await rig.get(`/last-ten/r/${CODE}`)).headers.location).toBe(`/daily/r/${CODE}`);
    expect((await rig.get(`/last-ten/card/${CODE}.png`)).status).toBe(200);
    expect((await rig.get('/last-ten/embed.js')).text).toContain('/daily/embed');
    expect((await rig.get('/last-ten/embed')).status).toBe(200);
    expect((await rig.get('/daily/whatever')).headers.location).toBe('/daily');
  });

  it('says so when the page is not there', async () => {
    rig = await lastTenRig({ day: 40 });
    rmSync(path.join(rig.distDir, 'last-ten.html'));
    expect((await rig.get('/daily')).status).toBe(404);
    expect((await rig.get('/')).status).toBe(200);
  });

  it('lets other sites frame the embed page and nothing else', async () => {
    rig = await lastTenRig({ day: 40 });
    const embed = await rig.get('/daily/embed');
    expect(embed.status).toBe(200);
    expect(embed.headers['x-frame-options']).toBeUndefined();
    expect(embed.headers['content-security-policy']).toBe('frame-ancestors *');
    for (const target of ['/', '/daily', `/daily/r/${CODE}`, '/daily/embed.js', '/daily/card/day-1.png', '/api/last-ten/today', '/health', '/daily/embed/x', '/privacy.html']) {
      expect((await rig.get(target)).headers['x-frame-options']).toBe('DENY');
    }
    const script = await rig.get('/daily/embed.js', { origin: 'https://someone.example' });
    expect(script.headers['content-type']).toMatch(/javascript/);
    expect(script.headers['access-control-allow-origin']).toBe('*');
  });

  it('draws the day\'s and a result\'s picture as small PNGs, kept for good', async () => {
    rig = await lastTenRig({ day: 40 });
    for (const target of ['/daily/card/day-40.png', `/daily/card/${CODE}.png`, '/daily/card/site.png']) {
      const reply = await rig.get(target, { origin: 'https://someone.example' });
      expect(reply.status).toBe(200);
      expect(reply.headers['content-type']).toBe('image/png');
      expect([reply.body.readUInt32BE(16), reply.body.readUInt32BE(20)]).toEqual([1200, 630]);
      // WhatsApp shows no picture for a big one. Under 25 KB the words would be missing: a card without fonts is that small.
      expect(reply.body.length).toBeLessThan(300_000);
      expect(reply.body.length).toBeGreaterThan(25_000);
      expect(reply.headers['cache-control']).toMatch(/^public, max-age=/);
    }
    expect((await rig.get('/daily/card/day-1.png')).headers['cache-control']).toBe('public, max-age=31536000, immutable');
    for (const bad of ['day-0.png', 'day-1.svg', 'x.png', 'day-1.png.png', '..%2f..%2fpackage.png']) expect((await rig.get(`/daily/card/${bad}`)).status).toBe(404);
  });

  it('answers a result with the day\'s picture when too many are being drawn, and nobody keeps it as the result\'s', async () => {
    rig = await lastTenRig({ day: 40 });
    // Slowed down, so a fast machine does not keep up.
    vi.doMock('@resvg/resvg-js', async (original) => {
      const real = await original<typeof import('@resvg/resvg-js')>();
      return { ...real, renderAsync: async (...args: Parameters<typeof real.renderAsync>) => { await new Promise((resolve) => { setTimeout(resolve, 100); }); return real.renderAsync(...args); } };
    });
    const replies = await Promise.all(Array.from({ length: 40 }, (_, i) => rig.get(`/daily/card/12-${100 + i}-0000000000-0.png`)));
    expect(replies.map((r) => r.status)).toEqual(Array(40).fill(200));
    const plain = replies.filter((r) => r.headers['x-last-ten-picture'] === 'plain');
    expect(plain.length).toBeGreaterThan(0);
    const day = await rig.get('/daily/card/day-12.png');
    for (const reply of plain) {
      expect(reply.headers['cache-control']).toBe('no-store');
      expect(reply.body.equals(day.body)).toBe(true);
    }
    for (const reply of replies.filter((r) => !plain.includes(r))) expect(reply.headers['cache-control']).toMatch(/immutable/);
    vi.doUnmock('@resvg/resvg-js');
  }, 60_000);

  it('leaves a page without the mark as it is', async () => {
    rig = await lastTenRig({ day: 40 });
    writeFileSync(path.join(rig.distDir, 'index.html'), '<title>Plain</title>');
    expect((await rig.get('/')).text).toBe('<title>Plain</title>');
  });
});

describe('preview text', () => {
  const nasty = `"><script>alert('x')</script>&$&$1`;
  it('cannot break out of an attribute or a title', () => {
    const preview = { title: nasty, description: nasty, canonical: nasty, url: nasty, image: nasty, alt: nasty, index: true };
    const tags = previewTags(preview);
    expect(tags).not.toContain('<script>');
    expect(tags).not.toContain('content=""');
    // The replacement patterns of String.replace must stay plain text.
    expect(fillPreview('<head><!--preview--></head>', preview)).toBe(`<head>${tags}</head>`);
  });
  it('takes the site\'s address from settings, and skips what is not one', () => {
    expect(siteBase('https://a.example/', ['https://b.example'])).toBe('https://a.example');
    expect(siteBase(undefined, ['*', 'https://b.example', 'https://c.example'])).toBe('https://b.example');
    expect(siteBase('javascript:alert(1)', [])).toBe('https://upndown.cloud');
  });
});

describe('PictureStore', () => {
  it('draws at most two at once, one picture once, and turns the overflow away', async () => {
    let active = 0;
    let most = 0;
    let drawn = 0;
    const finish: Array<() => void> = [];
    const store = new PictureStore(async (svg) => {
      active += 1;
      drawn += 1;
      most = Math.max(most, active);
      await new Promise<void>((resolve) => { finish.push(resolve); });
      active -= 1;
      if (svg === 'fails') throw new Error('no');
      return Buffer.from(svg);
    }, 5);
    const all = Array.from({ length: 22 }, (_, i) => store.get(`p${i}`, () => (i === 3 ? 'fails' : `p${i}`)).then((b) => b.toString(), () => 'failed'));
    const same = store.get('p0', () => 'other');
    await expect(store.get('one too many', () => 'x')).rejects.toBeInstanceOf(PicturesBusy);
    const urgent = store.get('day', () => 'day', true);
    while (drawn < 23 || finish.length > 0) { finish.shift()?.(); await new Promise((resolve) => { setImmediate(resolve); }); }
    expect((await Promise.all(all)).filter((r) => r === 'failed')).toHaveLength(1);
    expect((await same).toString()).toBe('p0');
    expect(most).toBe(2);
    expect(drawn).toBe(23);
    expect((await urgent).toString()).toBe('day');
    // Five kept: the oldest are gone, and a failure is not kept.
    expect([store.has('p21'), store.has('p17'), store.has('p16'), store.has('p3')]).toEqual([true, true, false, false]);
  });
});

describe('the embed script', () => {
  // Runs the script against just enough of a page to see what it does.
  function load(attributes: Record<string, string> = {}) {
    const frame = { style: {} as Record<string, string>, contentWindow: {}, src: '' };
    const listeners: Array<(event: unknown) => void> = [];
    const parentNode = { insertBefore: vi.fn() };
    const script = { src: 'https://play.example/daily/embed.js', getAttribute: (name: string) => attributes[name] ?? null, parentNode, nextSibling: null };
    const target = { appendChild: vi.fn() };
    const document = { currentScript: script, head: {}, body: {}, readyState: 'complete', createElement: () => frame, querySelector: () => target, addEventListener: vi.fn() };
    new Function('document', 'window', EMBED_SCRIPT)(document, { addEventListener: (_type: string, listener: (event: unknown) => void) => listeners.push(listener) });
    return { frame, parentNode, target, say: (event: unknown) => listeners.forEach((listener) => listener(event)) };
  }
  it('puts the frame where the script stands, or in the element named', () => {
    const plain = load();
    expect(plain.frame.src).toBe('https://play.example/daily/embed');
    expect(plain.parentNode.insertBefore).toHaveBeenCalledWith(plain.frame, null);
    const named = load({ 'data-target': '#puzzle' });
    expect(named.target.appendChild).toHaveBeenCalledWith(named.frame);
  });
  it('takes its height from the puzzle only, and within reason', () => {
    const { frame, say } = load();
    const good = { source: frame.contentWindow, origin: 'https://play.example', data: { type: 'last-ten:height', height: 640.2 } };
    say(good);
    expect(frame.style.height).toBe('641px');
    say({ ...good, source: {}, data: { type: 'last-ten:height', height: 900 } });
    say({ ...good, origin: 'https://evil.example', data: { type: 'last-ten:height', height: 900 } });
    say({ ...good, data: { type: 'other', height: 900 } });
    say({ ...good, data: { type: 'last-ten:height', height: '900px;position:fixed' } });
    say({ ...good, data: null });
    expect(frame.style.height).toBe('641px');
    say({ ...good, data: { type: 'last-ten:height', height: 1e9 } });
    expect(frame.style.height).toBe('3000px');
  });
});
