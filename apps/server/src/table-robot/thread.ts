import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import type { Seed } from './random.js';
import type { Action, View } from './table.js';

export interface Answer { action: Action; worlds: number; cutShort: boolean; ms: number }
// `byMs` is the clock time by which the thinking must be over.
export interface Question { id: number; view: View; seed: Seed; byMs: number }
export interface Reply { id: number; answer?: Answer; error?: string }

export interface ThreadOptions {
  // For thinking, counted from the moment of asking, so a line of questions is not each given the full time.
  limitMs?: number;
  // After limitMs + graceMs the asker is told there is no answer.
  graceMs?: number;
  // A thread that says nothing for this long while a question is open is taken for dead.
  silentMs?: number;
  // After a failure no thread is started for this long, so a thread that dies at once cannot keep the server busy starting it.
  restMs?: number;
  // Tests put a program that hangs or dies in its place.
  program?: URL;
}

// The built server has worker.js next to this file; run from source (dev, tests) it is worker.ts.
const PROGRAM = new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url);
// A new thread cannot load TypeScript by itself, so from source it starts with two lines that set up tsx first. The built server never does this.
function startWorker(program: URL, network: string): Worker {
  const options = { workerData: { network }, resourceLimits: { maxOldGenerationSizeMb: 128 } };
  if (!program.pathname.endsWith('.ts')) return new Worker(program, options);
  const tsx = createRequire(import.meta.url).resolve('tsx/esm/api');
  return new Worker(`require(${JSON.stringify(tsx)}).register(); import(${JSON.stringify(program.href)});`, { ...options, eval: true });
}
const randomSeed = (): Seed => { const b = randomBytes(8); return { hi: b.readUInt32LE(0), lo: b.readUInt32LE(4) }; };

// Asks the thinking thread. `ask` always settles, and in time: with the answer, or with null when it is late, has failed or is resting.
export class RobotThread {
  private worker: Worker | null = null;
  private lastId = 0;
  private heardAt = 0;
  private restUntil = 0;
  private stopped = false;
  private readonly open = new Map<number, (answer: Answer | null) => void>();
  private readonly limits: { limitMs: number; graceMs: number; silentMs: number; restMs: number };
  private readonly program: URL;

  constructor(private readonly network: string, options: ThreadOptions = {}, private readonly log: (message: string) => void = () => undefined) {
    this.limits = { limitMs: options.limitMs ?? 250, graceMs: options.graceMs ?? 150, silentMs: options.silentMs ?? 3000, restMs: options.restMs ?? 10_000 };
    this.program = options.program ?? PROGRAM;
  }

  // Starts the thread if there is none, so that it has read its network before the first question. False while it rests after a failure, and once stopped.
  warm(): boolean {
    if (this.stopped) return false;
    if (this.worker) return true;
    if (Date.now() < this.restUntil) return false;
    try {
      const worker = startWorker(this.program, this.network);
      worker.unref();
      worker.on('message', (reply: Reply) => {
        this.heardAt = Date.now();
        if (reply.error) this.log(`table robot could not answer: ${reply.error}`);
        this.settle(reply.id, reply.answer ?? null);
      });
      worker.on('error', (err) => this.fail(worker, err.message));
      worker.on('exit', (code) => this.fail(worker, `it ended with code ${code}`));
      this.worker = worker;
      this.heardAt = 0; // nothing heard from this one yet
      return true;
    } catch (err) {
      this.restUntil = Date.now() + this.limits.restMs;
      this.log(`table robot thread could not start: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  ask(view: View, seed: Seed = randomSeed()): Promise<Answer | null> {
    if (!this.warm()) return Promise.resolve(null);
    const worker = this.worker!;
    const id = (this.lastId += 1);
    const { limitMs, graceMs, silentMs } = this.limits;
    const asked = Date.now();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.settle(id, null);
        // Late is not dead: the thread is ended only when it has been silent for long, checked again later for the last question asked.
        const check = setTimeout(() => { if (this.heardAt < asked) this.fail(worker, 'it stopped answering'); }, Math.max(0, silentMs - limitMs - graceMs));
        check.unref();
      }, limitMs + graceMs);
      this.open.set(id, (answer) => { clearTimeout(timer); resolve(answer); });
      try {
        worker.postMessage({ id, view, seed, byMs: asked + limitMs } satisfies Question);
      } catch (err) {
        this.fail(worker, err instanceof Error ? err.message : String(err));
      }
    });
  }

  // For good: a question that comes while the server shuts down must not start a new thread.
  stop(): void {
    this.stopped = true;
    this.end();
  }

  private end(): void {
    const worker = this.worker;
    this.worker = null;
    for (const id of [...this.open.keys()]) this.settle(id, null);
    void worker?.terminate();
  }

  private settle(id: number, answer: Answer | null): void {
    const done = this.open.get(id);
    this.open.delete(id);
    done?.(answer);
  }

  private fail(worker: Worker, why: string): void {
    if (this.worker !== worker) return;
    this.restUntil = Date.now() + this.limits.restMs;
    this.log(`table robot thread failed (${why}); the older robot plays, and a new thread may start in ${this.limits.restMs / 1000} s`);
    this.end();
  }
}
