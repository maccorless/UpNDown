import { explainSoloChoice, isValidPlay, soloBrainFits, soloViewOf, type Action, type SoloChoice, type SoloView } from '@upndown/engine';
import type { GameState } from '@upndown/shared-types';

// The solitaire robot, for hints in the solitaire games it has a network for. It thinks in a worker (solo-robot.worker.ts).

// The networks: each is made for one set of rules, in a file of its own, downloaded only for a game with those rules.
interface RobotModel { fits: (state: GameState) => boolean; file: string }
const MODELS: readonly RobotModel[] = [
  { fits: soloBrainFits, file: '/models/solo-brain.bin' } // standard: cards 2 to 99, a hand of 7, no wild cards
];
const modelFor = (state: GameState): RobotModel | undefined => MODELS.find((model) => model.fits(state));

// All the robot is ever told. The unseen cards are a set, listed from low to high: the order of the draw pile must never be sent.
export interface RobotQuestion { id: number; view: SoloView }
// The first message to a new worker: which network to download.
export interface RobotStart { file: string }
export type RobotAnswer = { id: number; ranked: SoloChoice[] } | { failed: true } | { downloading: RobotDownload | null };
// The robot's file on its way: how much has arrived, or null when its size is not known.
export interface RobotDownload { percent: number | null }

// How long a hint waits, for the robot's file (about 8 MB) and its thinking together. After that the older hint answers, and the file goes on loading for the
// next hint.
export const ROBOT_WAIT_MS = 4000;

// The one worker, with the network it holds. There are never two.
let robot: { worker: Worker; model: RobotModel } | null = null;
let nextId = 1;
const waiting = new Map<number, (ranked: SoloChoice[] | null) => void>();

// The download going on now, for the notice on screen (HintBanner.tsx). The worker reports one only when it takes long enough to notice.
let download: RobotDownload | null = null;
const watchers = new Set<() => void>();
export const robotDownload = (): RobotDownload | null => download;
export function watchRobotDownload(changed: () => void): () => void {
  watchers.add(changed);
  return () => { watchers.delete(changed); };
}
function setDownload(next: RobotDownload | null): void {
  download = next;
  for (const changed of watchers) changed();
}

// Throws the worker away, with its network and any download still going. After a failure, the next hint then tries again from the start.
function drop(): void {
  robot?.worker.terminate();
  robot = null;
  if (download) setDownload(null);
  for (const done of [...waiting.values()]) done(null);
}

// The worker holding this network, started (and its file with it) if need be. One holding another network goes first.
function workerFor(model: RobotModel): Worker {
  if (robot && robot.model !== model) drop();
  if (robot) return robot.worker;
  const worker = new Worker(new URL('./solo-robot.worker.ts', import.meta.url), { type: 'module' });
  // Nothing a worker says after it was thrown away counts.
  const current = (): boolean => robot?.worker === worker;
  worker.onmessage = ({ data }: MessageEvent<RobotAnswer>) => {
    if (!current()) return;
    if ('failed' in data) drop(); else if ('downloading' in data) setDownload(data.downloading); else waiting.get(data.id)?.(data.ranked);
  };
  worker.onerror = () => { if (current()) drop(); };
  robot = { worker, model };
  worker.postMessage({ file: model.file } satisfies RobotStart);
  return worker;
}

// Called when a solitaire game starts or is resumed: lets go of a network made for other rules and, if hints can be asked for, starts downloading the one for
// these. It waits for nothing, and a failure says nothing.
export function prepareSoloRobot(state: GameState, hints: boolean): void {
  const model = modelFor(state);
  if (robot && robot.model !== model) drop();
  if (!model || !hints || typeof Worker === 'undefined') return;
  try { workerFor(model); } catch { drop(); }
}

async function ask(model: RobotModel, view: SoloView): Promise<SoloChoice[] | null> {
  try {
    const worker = workerFor(model);
    return await new Promise((resolve) => {
      const id = nextId;
      nextId += 1;
      const done = (ranked: SoloChoice[] | null): void => { clearTimeout(timer); waiting.delete(id); resolve(ranked); };
      const timer = setTimeout(() => done(null), ROBOT_WAIT_MS);
      waiting.set(id, done);
      worker.postMessage({ id, view } satisfies RobotQuestion);
    });
  } catch {
    drop();
    return null;
  }
}

// The robot's play and its reasons, or null when it has none to give: another kind of game, no workers here, no file, or no answer in time.
export async function soloRobotHint(state: GameState): Promise<{ action: Action; reasons: string[] } | null> {
  const model = modelFor(state);
  if (!model || typeof Worker === 'undefined') return null;
  const view = soloViewOf(state);
  const ranked = await ask(model, view);
  const best = ranked?.[0];
  const card = state.players[0]?.hand.find((c) => c.value === best?.card);
  const pile = state.foundationPiles.find((p) => p.id === best?.pile);
  if (!ranked || !best || !Number.isFinite(best.value) || !card || !pile || !isValidPlay(card, pile)) return null;
  return { action: { type: 'play', cardId: card.id, pileId: pile.id }, reasons: explainSoloChoice(view, ranked) };
}
