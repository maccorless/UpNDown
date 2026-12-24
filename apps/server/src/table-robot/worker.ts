import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { chooseAmongMany } from './many.js';
import { Net } from './net.js';
import { Robot } from './robot.js';
import type { Question, Reply } from './thread.js';

// The thread a table robot thinks in: one for all tables of two, one for all larger ones, each with its own network. A question goes in, a move comes out, and nothing is kept between questions, so it can be
// ended and started again at any time. It imports the robot only, not the game engine, so that it starts quickly.
const port = parentPort!;
const net = new Net(readFileSync((workerData as { network: string }).network));
port.on('message', ({ id, view, seed, byMs }: Question) => {
  const from = Date.now();
  try {
    // Time spent waiting in line counts. With none left the network's own first choice is the answer, which takes about a millisecond.
    const { action, worlds, cutShort } = view.public.people.length > 2 ? chooseAmongMany(net, view) : new Robot(net).choose(view, seed, { limitMs: Math.max(0, byMs - from) });
    port.postMessage({ id, answer: { action, worlds, cutShort, ms: Date.now() - from } } satisfies Reply);
  } catch (err) {
    port.postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies Reply);
  }
});
port.postMessage({ id: 0 } satisfies Reply);
