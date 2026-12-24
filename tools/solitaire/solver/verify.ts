// Checks the Rust solver against the project's real engine. Run from the repository root:
//   npx tsx tools/solitaire/solver/verify.ts decks  [count]            decks equal the engine's, for several deck sizes
//   npx tsx tools/solitaire/solver/verify.ts oracle [count]            won/unwinnable equals solveSolitaire on small decks
//   npx tsx tools/solitaire/solver/verify.ts replay <n> <file...>      n random won lines a file, through playCard
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalSolitaireSettings, type GameSettings } from '../../../packages/shared-types/src/index.js';
import { buildDeck } from '../../../packages/engine/src/init.js';
import { seededRandom, shuffleWith } from '../../../packages/engine/src/simulate.js';
import { solveSolitaire } from '../../../packages/engine/src/solver.js';
import { createStartedGameState, playCard } from '../../../packages/engine/src/transitions.js';

const solver = fileURLToPath(new URL('target/release/solitaire-solver', import.meta.url));
const run = (...args: Array<string | number>): string[] =>
  execFileSync(solver, args.map(String), { encoding: 'utf8', maxBuffer: 1 << 30 }).trim().split('\n');
// The hand is always given: 7 was the standard when this was written, and normalSolitaireSettings has 8 now.
const settingsFor = (maxCardValue: number, handSize: number): GameSettings => ({ ...normalSolitaireSettings, maxCardValue, handSize });
const deckOf = (settings: GameSettings, seed: number) => shuffleWith(buildDeck(settings), seededRandom(seed));

function decks(count: number): void {
  let checked = 0;
  for (const max of [29, 59, 79, 99]) {
    for (const first of [0, 1_000_000_000, 1_000_990_000, 4_294_000_000]) {
      for (const line of run('deck', '--max', max, '--first', first, '--count', count)) {
        const [seed, ...cards] = line.split(' ').map(Number);
        const ours = deckOf(settingsFor(max, 7), seed!).map((c) => c.value);
        if (ours.join() !== cards.join()) throw new Error(`Deck differs: max ${max}, seed ${seed}`);
        checked += 1;
      }
    }
  }
  console.log(`decks equal: ${checked}`);
}

function oracle(count: number): void {
  for (const [max, hand] of [[19, 1], [24, 1], [29, 1], [34, 1], [39, 1], [29, 2], [39, 2], [44, 2], [24, 3]] as const) {
    const settings = settingsFor(max, hand);
    const seen: Record<string, number> = {};
    // Narrow widths first, so both the truncated and the complete passes are exercised.
    for (const line of run('sample', '--max', max, '--hand', hand, '--first', 5000, '--count', count, '--list', 1, '--threads', 1, '--widths', '2,100000')) {
      const match = /^(\d+) (Won|Unwinnable|Undecided)$/.exec(line);
      if (!match) continue;
      const truth = solveSolitaire(settings, deckOf(settings, Number(match[1]))).outcome === 'won' ? 'Won' : 'Unwinnable';
      if (truth !== match[2]) throw new Error(`max ${max} hand ${hand} seed ${match[1]}: solver ${match[2]}, engine ${truth}`);
      seen[truth] = (seen[truth] ?? 0) + 1;
    }
    console.log(`max ${max} hand ${hand}: agree on ${JSON.stringify(seen)}`);
  }
}

function replay(sample: number, files: string[]): void {
  let lines = 0;
  for (const file of files) {
    const data = readFileSync(file);
    if (data.toString('latin1', 0, 4) !== 'UPND' || data[4] !== 1) throw new Error(`${file}: not a version 1 file`);
    const [max, hand, moves] = [data[5]!, data[6]!, data[7]!];
    const count = data.readUInt32LE(12);
    const settings = settingsFor(max, hand);
    const picks = sample >= count ? Array.from({ length: count }, (_, i) => i) : Array.from({ length: sample }, () => Math.floor(Math.random() * count));
    for (const index of picks) {
      const at = 16 + index * (5 + moves);
      const seed = data.readUInt32LE(at);
      if (data[at + 4] !== 1) continue;
      let state = createStartedGameState({
        gameId: 'REPLAY', hostId: 'p1', players: [{ id: 'p1', name: 'P1' }], settings, isSolitaire: true, deck: deckOf(settings, seed)
      });
      for (let i = 0; i < moves; i += 1) {
        const move = data[at + 5 + i]!;
        const card = [...state.players[0]!.hand].sort((a, b) => a.value - b.value)[move >> 2];
        if (!card) throw new Error(`${file} seed ${seed} move ${i}: no such card`);
        state = playCard(state, 'p1', card.id, move & 3);
      }
      if (state.gamePhase !== 'won') throw new Error(`${file} seed ${seed}: ended ${state.gamePhase}`);
      lines += 1;
    }
  }
  console.log(`replayed to 'won' in the engine: ${lines} lines from ${files.length} files`);
}

const [command, n, ...files] = process.argv.slice(2);
if (command === 'decks') decks(Number(n ?? 500));
else if (command === 'oracle') oracle(Number(n ?? 200));
else if (command === 'replay' && n && files.length > 0) replay(Number(n), files);
else throw new Error('Usage: verify.ts decks [count] | oracle [count] | replay <n> <file...>');
