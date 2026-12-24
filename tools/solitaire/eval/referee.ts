// Plays whole solitaire games through the engine, every player on the same deals, and compares them.
//   npx tsx tools/solitaire/eval/referee.ts --players hint,robot,written --deals 1000 --first 0 --procs 2 --out /tmp/r.json
//   npx tsx tools/solitaire/eval/referee.ts --players hint,"cmd:python3 my_robot.py" --deals 1000 --procs 2 --out r.json [--resume]
//   (add --hand 8 for games with a hand of 8; those have sealed deals of their own)
//   npx tsx tools/solitaire/eval/referee.ts --sealed --purpose "final test" --players hint,"cmd:..." --procs 8 --out final.json
// Other options: --timeout ms (per move of a cmd: robot, default 120000), --no-sandbox.
import { fork } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEV_SEED_BASE, devDeck, ensureDir, fingerprint, HAND, makePlayer, parseArgs, parsePlayers, playOne, readSealed, USAGE_MD, type GameResult, type Player } from './lib.js';
import { comparePair, summarise } from './statistics.js';

interface Job { index: number; deck: number[]; players: string[] }
interface WorkerSetup { specs: string[]; timeoutMs: number; sandbox: boolean }
type ToWorker = { setup: WorkerSetup } | { job: Job };
type FromWorker = { ready: true } | { index: number; player: string; result: GameResult } | { done: number } | { fatal: string };
interface ResultFile {
  meta: { deals: 'development' | 'sealed'; seedBase: number | null; sealHash: string | null; fingerprint: Record<string, string>; created: string; updated: string };
  // results[player][deal index]
  results: Record<string, Record<string, GameResult>>;
}

function worker(): void {
  const players = new Map<string, Player>();
  const send = (m: FromWorker): void => { process.send!(m); };
  const stop = (): void => { for (const p of players.values()) p.close(); process.exit(0); };
  process.on('disconnect', stop);
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('message', (message: ToWorker) => {
    void (async () => {
      if ('setup' in message) {
        for (const spec of message.setup.specs) players.set(spec, makePlayer(spec, message.setup));
        send({ ready: true });
        return;
      }
      for (const spec of message.job.players) send({ index: message.job.index, player: spec, result: await playOne(players.get(spec)!, message.job.deck) });
      send({ done: message.job.index });
    })().catch((e: unknown) => { send({ fatal: e instanceof Error ? e.message : String(e) }); });
  });
}

const pct = (x: number): string => `${(100 * x).toFixed(2)}%`;
const label = (spec: string): string => (spec.length > 60 ? `${spec.slice(0, 57)}...` : spec);

function report(file: ResultFile, specs: readonly string[], indices: readonly number[]): void {
  const shared = indices.filter((i) => specs.every((s) => file.results[s]?.[i]));
  console.log(`\n${shared.length} ${file.meta.deals} deals with a hand of ${HAND} finished by every player${shared.length < indices.length ? ` (of ${indices.length} asked for)` : ''}`);
  const rows = specs.map((s) => shared.map((i) => file.results[s]![i]!));
  specs.forEach((s, k) => {
    const r = summarise(rows[k]!);
    const faults = Object.entries(r.faults).map(([f, n]) => `${f} ${n}`).join(', ') || 'none';
    console.log(`${label(s)}: ${r.wins}/${r.games} won = ${pct(r.rate)} (95% ${pct(r.low)} to ${pct(r.high)}) | cards left ${r.cardsLeft.toFixed(2)} | ${r.msPerMove.toFixed(3)} ms a move (slowest ${r.maxMs.toFixed(1)}), ${r.msPerGame.toFixed(1)} ms a game | faults: ${faults}`);
    const example = rows[k]!.find((x) => x.fault);
    if (example) console.log(`  first fault: ${example.fault}: ${example.detail}`);
  });
  for (let a = 0; a < specs.length; a += 1) for (let b = a + 1; b < specs.length; b += 1) {
    const c = comparePair(rows[a]!, rows[b]!);
    console.log(`A=${label(specs[a]!)} vs B=${label(specs[b]!)}: both won ${c.both}, only A ${c.onlyA}, only B ${c.onlyB}, neither ${c.neither} | A minus B ${pct(c.diff)} (95% ${pct(c.low)} to ${pct(c.high)}) | exact McNemar p ${c.p < 1e-3 ? c.p.toExponential(2) : c.p.toFixed(4)}`);
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2), ['sealed', 'resume', 'no-sandbox'], ['deals', 'first', 'procs', 'players', 'out', 'purpose', 'timeout', 'hand']);
  const specs = parsePlayers(args.get('players') ?? 'hint,robot,written');
  const sealed = args.has('sealed');
  const purpose = args.get('purpose')?.replace(/\s+/g, ' ').trim();
  if (sealed && !purpose) throw new Error('--sealed needs --purpose "why this use"');
  if (!args.get('out')) throw new Error('--out file.json is needed');
  const out = path.resolve(args.get('out')!);
  const procs = Math.max(1, args.int('procs', 1));
  const first = args.int('first', 0);
  const print = fingerprint(specs);

  // Everything that can be refused is refused before the sealed file is opened or a use is recorded.
  let old: ResultFile | null = null;
  if (existsSync(out)) {
    if (!args.has('resume')) throw new Error(`${out} exists; add --resume to continue it, or choose another file`);
    old = JSON.parse(readFileSync(out, 'utf8')) as ResultFile;
    if (old.meta.deals !== (sealed ? 'sealed' : 'development')) throw new Error('That result file is for the other kind of deals');
    for (const [k, v] of Object.entries(print)) if (old.meta.fingerprint[k] !== undefined && old.meta.fingerprint[k] !== v) throw new Error(`"${k}" has changed since that result file was made; start a new one`);
  }

  let deckOf = devDeck;
  let count = args.int('deals', 1000);
  let sealHash: string | null = null;
  if (sealed) {
    if (existsSync(USAGE_MD)) console.warn('WARNING: the sealed deals have been used before; see their USAGE file');
    else writeFileSync(USAGE_MD, '# Uses of the sealed deals\n');
    appendFileSync(USAGE_MD, `\n- ${new Date().toISOString()}${args.has('resume') ? ' (resumed)' : ''}\n  - purpose: ${purpose}\n  - players: \`${specs.join(' , ')}\`\n  - results: \`${out}\`\n`);
    const { decks, hash } = readSealed(true);
    sealHash = hash;
    count = args.int('deals', decks.length);
    if (first + count > decks.length) throw new Error(`There are ${decks.length} sealed deals`);
    if (old && old.meta.sealHash !== hash) throw new Error('That result file is for another seal');
    deckOf = (i) => decks[i]!;
  }

  const now = new Date().toISOString();
  const file: ResultFile = old ?? { meta: { deals: sealed ? 'sealed' : 'development', seedBase: sealed ? null : DEV_SEED_BASE, sealHash, fingerprint: {}, created: now, updated: now }, results: {} };
  Object.assign(file.meta.fingerprint, print);
  for (const s of specs) file.results[s] ??= {};
  const save = (): void => {
    file.meta.updated = new Date().toISOString();
    ensureDir(out);
    writeFileSync(`${out}.tmp`, JSON.stringify(file));
    renameSync(`${out}.tmp`, out);
  };

  const indices = Array.from({ length: count }, (_, i) => first + i);
  const todo = indices.map((index) => ({ index, players: specs.filter((s) => !file.results[s]![index]) })).filter((j) => j.players.length > 0);
  if (old) console.log(`Resuming: ${indices.length - todo.length} of ${indices.length} deals already finished`);
  const started = Date.now();
  let next = 0, finished = 0, lastSave = Date.now(), lastNote = Date.now();
  save();
  try {
    await Promise.all(Array.from({ length: Math.min(procs, todo.length) }, () => new Promise<void>((resolve, reject) => {
      const child = fork(fileURLToPath(import.meta.url), [], { env: { ...process.env, REFEREE_WORKER: '1' } });
      let over = false;
      const give = (): void => {
        const job = todo[next];
        next += 1;
        if (job) child.send({ job: { ...job, deck: deckOf(job.index) } } satisfies ToWorker);
        else { over = true; child.disconnect(); resolve(); }
      };
      child.on('message', (m: FromWorker) => {
        if ('fatal' in m) { over = true; child.disconnect(); reject(new Error(m.fatal)); return; }
        if ('result' in m) { file.results[m.player]![m.index] = m.result; return; }
        if ('done' in m) finished += 1;
        if (Date.now() - lastSave > 5000) { save(); lastSave = Date.now(); }
        if (Date.now() - lastNote > 30_000) { console.error(`${finished}/${todo.length} deals, ${((Date.now() - started) / 1000).toFixed(0)} s`); lastNote = Date.now(); }
        give();
      });
      child.on('error', reject);
      child.on('exit', (code) => { if (!over) reject(new Error(`A worker stopped (${code})`)); });
      child.send({ setup: { specs, timeoutMs: args.int('timeout', 120_000), sandbox: !args.has('no-sandbox') } } satisfies ToWorker);
    })));
  } finally {
    save();
  }
  report(file, specs, indices);
  console.log(`Wall time ${((Date.now() - started) / 1000).toFixed(1)} s, ${Math.min(procs, todo.length)} processes. Results: ${out}`);
}

if (process.env.REFEREE_WORKER === '1' && process.send) worker();
else main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
