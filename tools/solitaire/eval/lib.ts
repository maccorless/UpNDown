// Shared by the seal, the referee and the hidden-information check. The engine is the only judge: every game here is dealt by
// createStartedGameState and moved by playCard.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDeck, buildNetInput, chooseAction, createStartedGameState, isValidPlay, loadNetwork, NET_END, networkLogits, observe, playCard,
  seededRandom, shuffleWith, tableById, type Network, type NetworkWeights
} from '../../../packages/engine/src/index.js';

export type GameState = ReturnType<typeof createStartedGameState>;

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '../../..');
// The hand: `--hand 7` (the default) or `--hand 8`, for every program here. Passed on to the referee's own processes through the environment.
export const HAND = Number(process.argv.includes('--hand') ? process.argv[process.argv.indexOf('--hand') + 1] : process.env.SOLO_HAND ?? 7);
if (HAND !== 7 && HAND !== 8) throw new Error('--hand must be 7 or 8');
process.env.SOLO_HAND = String(HAND);
// Each hand has its own sealed deals, seal and record of uses; those for 7 were there first and keep their plain names.
const forHand = HAND === 7 ? '' : `-h${HAND}`;
export const SEALED_DIR = path.join(HERE, '../sealed');
export const SEALED_FILE = path.join(SEALED_DIR, `deals${forHand}.json`);
export const SEAL_MD = path.join(HERE, `SEAL${forHand}.md`);
export const USAGE_MD = path.join(HERE, `USAGE${forHand}.md`);

// Solitaire on the full deck: 2 to 99, hand of 7 (the standard when this was written) or 8 (the standard now), refill after each card, no wild cards, no cheats, no undo.
export const SETTINGS = { ...tableById('s3-solo-99-h7').settings, handSize: HAND };
export const PLAYER = 'p1';
export const DEV_SEED_BASE = 700_000_000;

export const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

export const devSeed = (index: number): number => DEV_SEED_BASE + index;
export const devDeck = (index: number): number[] => shuffleWith(buildDeck(SETTINGS), seededRandom(devSeed(index))).map((c) => c.value);

export function assertDeck(values: readonly number[]): void {
  const want = buildDeck(SETTINGS).map((c) => c.value);
  if (values.length !== want.length || new Set(values).size !== want.length || !want.every((v) => values.includes(v))) throw new Error('Not a full deck');
}

export function deal(values: readonly number[]): GameState {
  const byValue = new Map(buildDeck(SETTINGS).map((c) => [c.value, c]));
  return createStartedGameState({
    gameId: 'REFREE', hostId: PLAYER, players: [{ id: PLAYER, name: 'P1' }], settings: SETTINGS, isSolitaire: true,
    deck: values.map((v) => byValue.get(v)!)
  });
}

// ---- what an external robot is told, and nothing else ----

export interface Request { tops: number[]; hand: number[]; drawCount: number; unseen: number[] }
export interface Move { card: number; pile: number }

const ascending = (a: number, b: number): number => a - b;

export function requestOf(state: GameState): Request {
  return {
    tops: [0, 1, 2, 3].map((id) => state.foundationPiles.find((p) => p.id === id)!.topCard.value),
    hand: state.players[0]!.hand.map((c) => c.value).sort(ascending),
    drawCount: state.drawPile.length,
    // Sorted, so the order of the draw pile does not get out.
    unseen: state.drawPile.map((c) => c.value).sort(ascending)
  };
}

export function parseReply(line: string): Move | null {
  try {
    const r = JSON.parse(line) as Partial<Move> | null;
    return r && Number.isInteger(r.card) && Number.isInteger(r.pile) ? { card: r.card!, pile: r.pile! } : null;
  } catch { return null; }
}

export function legalMoves(state: GameState): Move[] {
  return state.players[0]!.hand.flatMap((c) => state.foundationPiles.filter((p) => isValidPlay(c, p)).map((p) => ({ card: c.value, pile: p.id })));
}

// The engine's own playCard decides; null when it refuses the move.
export function applyMove(state: GameState, move: Move): GameState | null {
  const card = state.players[0]!.hand.find((c) => c.value === move.card);
  if (!card) return null;
  try { return playCard(state, PLAYER, card.id, move.pile); } catch { return null; }
}

// ---- players ----

export type Fault = 'illegal' | 'malformed' | 'timeout' | 'crash';
export type Choice = Move | { fault: Fault; detail: string };
export interface Player { name: string; choose(state: GameState): Promise<Choice>; close(): void }

const modelPath = (file: string): string => path.join(ROOT, 'packages/engine/models', file);
const loadModel = (file: string): Network => loadNetwork(JSON.parse(readFileSync(modelPath(file), 'utf8')) as NetworkWeights);

function writtenMove(state: GameState): Move | null {
  const action = chooseAction(observe(state, PLAYER));
  if (action.type !== 'play') return null;
  return { card: state.players[0]!.hand.find((c) => c.id === action.cardId)!.value, pile: action.pileId };
}

// The choice in soloHint (apps/client/src/cheats.ts), without the words. A self test compares the two.
function networkMove(net: Network, state: GameState): Move | null {
  const input = buildNetInput(state, { tierB: net.tierB, reactionsOn: net.reactions, pairRule: net.pairRule });
  const logits = networkLogits(net, input);
  let best = -1;
  for (let a = 0; a < input.mask.length; a += 1) if (input.mask[a] === 1 && a !== NET_END && (best < 0 || logits[a]! > logits[best]!)) best = a;
  const card = state.players[0]!.hand[Math.floor(best / 4)];
  const pile = input.canon[best % 4];
  return best >= 0 && card && pile !== undefined ? { card: card.value, pile } : null;
}

const local = (name: string, pick: (state: GameState) => Move | null): Player => ({
  name,
  choose: (state) => Promise.resolve(pick(state) ?? { fault: 'illegal', detail: 'no move chosen' }),
  close: () => undefined
});

// For the positive control only: looks at the next card of the draw pile and leaves it the best landing place.
export const cheater = (): Player => local('cheater', (state) => {
  const next = state.drawPile[0];
  let best: Move | null = null;
  let bestGap = Infinity;
  for (const move of legalMoves(state)) {
    if (!next) return move;
    for (const p of state.foundationPiles) {
      const top = p.id === move.pile ? move.card : p.topCard.value;
      const forward = p.type === 'ascending' ? next.value - top : top - next.value;
      const gap = forward === -10 ? -10 : forward > 0 ? forward : 200;
      if (gap < bestGap) { bestGap = gap; best = move; }
    }
  }
  return best;
});

export class RobotDidNotStart extends Error {}

// An external robot: one JSON line out, one JSON line back. It is kept running from game to game and restarted after a crash,
// a timeout or stray output, so that a late line can never be taken as the answer to a later question.
export class CommandPlayer implements Player {
  private child: ChildProcessWithoutNullStreams | null = null;
  private lines: string[] = [];
  private partial = '';
  private wake: (() => void) | null = null;
  private dead: string | null = null;
  private everAnswered = false;

  constructor(readonly name: string, private readonly command: string, private readonly timeoutMs: number, private readonly sandbox = true) {}

  private start(): void {
    this.lines = []; this.partial = ''; this.dead = null;
    let file = '/bin/sh';
    let args = ['-c', this.command];
    // On a Mac the robot's process is also barred from opening the sealed deals.
    if (this.sandbox && existsSync('/usr/bin/sandbox-exec')) {
      const sealed = existsSync(SEALED_DIR) ? realpathSync.native(SEALED_DIR) : SEALED_DIR;
      args = ['-p', `(version 1)(allow default)(deny file-read* file-write* (subpath ${JSON.stringify(sealed)}))`, file, ...args];
      file = '/usr/bin/sandbox-exec';
    }
    const child = spawn(file, args, { cwd: ROOT, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    const died = (why: string): void => { if (this.child === child) { this.dead ??= why; this.wake?.(); } };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text: string) => {
      if (this.child !== child) return;
      const parts = (this.partial + text).split('\n');
      this.partial = parts.pop()!;
      this.lines.push(...parts.filter((l) => l.trim() !== ''));
      if (this.lines.length > 0) this.wake?.();
    });
    child.stderr.on('data', (d: Buffer) => process.stderr.write(d));
    child.stdin.on('error', () => died('its input closed'));
    child.on('error', (e) => died(e.message));
    // 'close' comes after all output has been read, so an answer given just before leaving is not lost.
    child.on('close', (code, signal) => died(`exited (${signal ?? code})`));
  }

  async ask(line: string): Promise<{ line: string } | { fault: Fault; detail: string }> {
    if (this.child && this.lines.length > 0) {
      const detail = `unasked output: ${this.lines[0]!.slice(0, 200)}`;
      this.close();
      return { fault: 'malformed', detail };
    }
    if (!this.child || this.dead) { this.close(); this.start(); }
    this.child!.stdin.write(`${line}\n`);
    const deadline = Date.now() + this.timeoutMs;
    while (this.lines.length === 0 && !this.dead && Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.max(1, deadline - Date.now()));
        this.wake = () => { clearTimeout(timer); resolve(); };
      });
      this.wake = null;
    }
    const answer = this.lines.shift();
    if (answer !== undefined) { this.everAnswered = true; return { line: answer }; }
    const why = this.dead;
    this.close();
    if (why && !this.everAnswered) throw new RobotDidNotStart(`Robot never answered: ${why}. Command: ${this.command}`);
    return why ? { fault: 'crash', detail: why } : { fault: 'timeout', detail: `no answer in ${this.timeoutMs} ms` };
  }

  async choose(state: GameState): Promise<Choice> {
    const got = await this.ask(JSON.stringify(requestOf(state)));
    if ('fault' in got) return got;
    return parseReply(got.line) ?? { fault: 'malformed', detail: got.line.slice(0, 200) };
  }

  close(): void {
    const child = this.child;
    this.child = null;
    if (!child) return;
    child.stdin.destroy();
    // Only the process group this class started.
    if (child.pid && child.exitCode === null && child.signalCode === null) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } }
  }
}

// "hint,robot,cmd:foo --x 1,2" -> three players: a comma only separates when a player follows it.
export const parsePlayers = (list: string): string[] => {
  const specs = list.split(/,(?=(?:hint|robot|written)(?:,|$)|cmd:)/).map((s) => s.trim());
  for (const s of specs) if (!['hint', 'robot', 'written'].includes(s) && !/^cmd:\s*\S/.test(s)) throw new Error(`Unknown player "${s}"`);
  if (new Set(specs).size !== specs.length) throw new Error('The same player is listed twice');
  return specs;
};

export function makePlayer(spec: string, options: { timeoutMs?: number; sandbox?: boolean } = {}): Player {
  if (spec === 'written') return local(spec, writtenMove);
  if (spec === 'hint') {
    const net = loadModel('hint.json');
    if (net.tierB) throw new Error('hint.json must not use the played-card record');
    return local(spec, (state) => {
      const rule = writtenMove(state);
      return rule && (networkMove(net, state) ?? rule);
    });
  }
  if (spec === 'robot') {
    const net = loadModel('robot.json');
    return local(spec, (state) => networkMove(net, state));
  }
  if (spec.startsWith('cmd:')) return new CommandPlayer(spec, spec.slice(4).trim(), options.timeoutMs ?? 120_000, options.sandbox ?? true);
  throw new Error(`Unknown player "${spec}"`);
}

// What a player and the engine were when a result was made, so that a resumed run cannot mix versions. The program behind a
// cmd: player is not covered: only its command line is known here.
export function fingerprint(specs: readonly string[]): Record<string, string> {
  const sources = (dir: string): string => readdirSync(dir).filter((f) => f.endsWith('.ts') || f.endsWith('.js')).sort()
    .map((f) => `${f}\n${readFileSync(path.join(dir, f), 'utf8')}`).join('\n');
  const out: Record<string, string> = {
    engine: sha256(sources(path.join(ROOT, 'packages/engine/src'))),
    settings: sha256(JSON.stringify(SETTINGS))
  };
  for (const s of specs) if (s === 'hint' || s === 'robot') out[s] = sha256(readFileSync(modelPath(`${s}.json`)));
  return out;
}

// ---- one game ----

export interface GameResult {
  won: boolean;
  cardsLeft: number;
  drawLeft: number;
  moves: number;
  // Time spent choosing, all moves together, and the slowest move.
  ms: number;
  maxMs: number;
  fault?: Fault;
  detail?: string;
}

export async function playOne(player: Player, deck: readonly number[]): Promise<GameResult> {
  let state = deal(deck);
  let moves = 0, ms = 0, maxMs = 0;
  const end = (extra: Partial<GameResult> = {}): GameResult => ({
    won: state.gamePhase === 'won', cardsLeft: state.drawPile.length + state.players[0]!.hand.length, drawLeft: state.drawPile.length, moves, ms, maxMs, ...extra
  });
  while (state.gamePhase === 'playing') {
    const t = performance.now();
    const choice = await player.choose(state);
    const took = performance.now() - t;
    ms += took;
    maxMs = Math.max(maxMs, took);
    if ('fault' in choice) return end({ fault: choice.fault, detail: choice.detail });
    const next = applyMove(state, choice);
    if (!next) return end({ fault: 'illegal', detail: JSON.stringify(choice) });
    state = next;
    moves += 1;
  }
  return end();
}

// ---- sealed deals ----

export function readSealed(sealed: boolean): { decks: number[][]; hash: string } {
  if (!sealed) throw new Error('The sealed deals open only with --sealed');
  const want = /sha256: `([0-9a-f]{64})`/.exec(readFileSync(SEAL_MD, 'utf8'))?.[1];
  const data = readFileSync(SEALED_FILE);
  const hash = sha256(data);
  if (!want || hash !== want) throw new Error(`The sealed deals do not match the hash in ${path.basename(SEAL_MD)}`);
  const decks = (JSON.parse(data.toString('utf8')) as { decks: number[][] }).decks;
  decks.forEach(assertDeck);
  return { decks, hash };
}

export const ensureDir = (file: string): void => { mkdirSync(path.dirname(file), { recursive: true }); };

// ---- command line ----

export function parseArgs(argv: readonly string[], flags: readonly string[], values: readonly string[]): { has(name: string): boolean; get(name: string): string | undefined; int(name: string, fallback: number): number } {
  const got = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i]!.replace(/^--/, '');
    if (!argv[i]!.startsWith('--') || (!flags.includes(name) && !values.includes(name))) throw new Error(`Unknown option ${argv[i]}`);
    if (flags.includes(name)) got.set(name, '');
    else if (i + 1 < argv.length) got.set(name, argv[i += 1]!);
    else throw new Error(`--${name} needs a value`);
  }
  return {
    has: (name) => got.has(name),
    get: (name) => got.get(name),
    int: (name, fallback) => {
      const n = got.has(name) ? Number(got.get(name)) : fallback;
      if (!Number.isSafeInteger(n) || n < 0) throw new Error(`--${name} must be a whole number`);
      return n;
    }
  };
}
