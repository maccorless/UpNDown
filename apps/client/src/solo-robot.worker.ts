import { loadSoloBrain, soloBrainRank, type SoloBrain } from '@upndown/engine';
import type { RobotAnswer, RobotQuestion, RobotStart } from './solo-robot.js';

// The solitaire robot runs here, off the page's own thread, so thinking never freezes the page. It knows only what the question carries: the pile tops, the
// hand and the set of unseen cards. The first message names its
// network's file, which is fetched once; a worker only ever holds that one.
const answer = (message: RobotAnswer): void => { (self as unknown as { postMessage: (m: RobotAnswer) => void }).postMessage(message); };

// A file that arrives sooner than this (from the browser's cache, or a very fast connection) is not worth a notice.
const QUIET_MS = 300;
// With nothing arriving for this long, the download has failed.
const STALL_MS = 30_000;

// A move usually takes well under a tenth of a second on a computer. A slow phone stops looking further after this long and gives the best so far.
const THINK_MS = 1500;

async function download(from: string): Promise<ArrayBuffer | null> {
  const stop = new AbortController();
  let stall = setTimeout(() => stop.abort(), STALL_MS);
  let quiet: ReturnType<typeof setTimeout> | undefined;
  try {
    const started = performance.now();
    const response = await fetch(from, { signal: stop.signal });
    if (!response.ok || !response.body) return null;
    // A compressed answer's length is not the file's, so then no share is given.
    const total = response.headers.get('content-encoding') ? 0 : Number(response.headers.get('content-length'));
    const parts: Uint8Array[] = [];
    let got = 0;
    let told: number | null | undefined;
    const tell = (): void => {
      const percent = total > 0 ? Math.min(100, Math.floor((100 * got) / total)) : null;
      if (got > 0 && percent !== told) { told = percent; answer({ downloading: { percent } }); }
    };
    const reader = response.body.getReader();
    quiet = setTimeout(tell, Math.max(0, QUIET_MS - (performance.now() - started)));
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(stall);
      stall = setTimeout(() => stop.abort(), STALL_MS);
      parts.push(value);
      got += value.length;
      if (performance.now() - started >= QUIET_MS) tell();
    }
    const file = new Uint8Array(got);
    let at = 0;
    for (const part of parts) { file.set(part, at); at += part.length; }
    return file.buffer;
  } finally {
    clearTimeout(stall);
    clearTimeout(quiet);
  }
}

let brain: Promise<SoloBrain | null> = Promise.resolve(null);

self.onmessage = async ({ data }: MessageEvent<RobotStart | RobotQuestion>): Promise<void> => {
  if ('file' in data) {
    brain = download(data.file).then((file) => (file ? loadSoloBrain(file) : null)).catch(() => null);
    answer(await brain ? { downloading: null } : { failed: true });
    return;
  }
  const net = await brain;
  if (!net) return;
  try { answer({ id: data.id, ranked: soloBrainRank(net, data.view, { limitMs: THINK_MS }) }); } catch { answer({ failed: true }); }
};
