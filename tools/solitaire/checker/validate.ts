// Checks ./check against the engine. Run from the repository root: npx tsx tools/solitaire/checker/validate.ts [deals per setting]
//  1. Deals from seeds are the same as shuffleWith(buildDeck(settings), seededRandom(seed)).
//  2. On small decks "plain", "pruned" and a narrow beam agree with the engine's own exact solver.
//  3. Every winning line, replayed through the real engine, ends in a win.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalSolitaireSettings, type Card, type GameSettings } from '../../../packages/shared-types/src/index.js';
import { buildDeck } from '../../../packages/engine/src/init.js';
import { seededRandom, shuffleWith } from '../../../packages/engine/src/simulate.js';
import { solveSolitaire } from '../../../packages/engine/src/solver.js';
import { createStartedGameState, playCard } from '../../../packages/engine/src/transitions.js';

const here = dirname(fileURLToPath(import.meta.url));
const check = (args: Array<string | number>, input = ''): string[] =>
  execFileSync(join(here, 'check'), args.map(String), { input, maxBuffer: 1 << 28 }).toString().trim().split('\n');
// The hand is always given: 7 was the standard when this was written, and normalSolitaireSettings has 8 now.
const settingsFor = (lo: number, hi: number, hand: number): GameSettings => ({ ...normalSolitaireSettings, minCardValue: lo, maxCardValue: hi, handSize: hand });
const deal = (s: GameSettings, seed: number): Card[] => shuffleWith(buildDeck(s), seededRandom(seed));
const text = (deck: Card[]): string => deck.map((c) => c.value).join(' ');

function replay(settings: GameSettings, deck: Card[], line: string): string {
  let state = createStartedGameState({ gameId: 'CHECK', hostId: 'p1', players: [{ id: 'p1', name: 'P1' }], settings, isSolitaire: true, deck });
  for (const move of line.split(',')) {
    const [card, pile] = move.split('@');
    state = playCard(state, 'p1', `c-${card}`, Number(pile));
  }
  return state.gamePhase;
}

let bad = 0;
const fail = (message: string): void => { bad += 1; console.log(`FAIL ${message}`); };

for (const [first, count] of [[0, 2000], [2147483000, 1000], [4294966000, 1296]] as const) {
  const full = settingsFor(2, 99, 7);
  const lines = check(['--lo', 2, '--hi', 99, '--seed', first, '--count', count]);
  if (lines.length !== count) fail('wrong number of deals');
  lines.forEach((line, i) => { if (line !== text(deal(full, first + i))) fail(`deal of seed ${first + i}`); });
}
console.log('deals from seeds compared: 4296');

const perSetting = Number(process.argv[2] ?? 100);
const totals = { deals: 0, won: 0, unwinnable: 0, replayed: 0 };
for (const [lo, hi, hand] of [[2, 26, 1], [2, 31, 1], [2, 36, 1], [2, 41, 1], [2, 46, 2], [2, 51, 2], [10, 62, 2], [2, 56, 2], [2, 61, 2], [2, 26, 3]] as const) {
  const settings = settingsFor(lo, hi, hand);
  const decks = Array.from({ length: perSetting }, (_, i) => deal(settings, 1000 * hi + i));
  const input = decks.map(text).join('\n');
  const base = ['--lo', lo, '--hi', hi, '--hand', hand, '--mem', 1000];
  const runs = { plain: check(base, input), pruned: check([...base, '--mode', 'pruned'], input), beam: check([...base, '--beam', 5, '--beam-only'], input) };
  let won = 0, beamWon = 0, beamUndecided = 0;
  decks.forEach((deck, i) => {
    const want = solveSolitaire(settings, deck, 20_000_000).outcome === 'won' ? 'won' : 'unwinnable';
    if (want === 'won') won += 1;
    for (const [name, lines] of Object.entries(runs)) {
      const line = lines[i] ?? '';
      const got = line.split(' ')[0];
      if (got === 'undecided' && name === 'beam') { beamUndecided += 1; continue; }
      if (got !== want) { fail(`${lo}..${hi} hand ${hand} deal ${i}: engine ${want}, ${name} ${got}`); continue; }
      if (got !== 'won') continue;
      if (name === 'beam') beamWon += 1;
      totals.replayed += 1;
      if (replay(settings, deck, line.split('line=')[1] ?? '') !== 'won') fail(`${lo}..${hi} hand ${hand} deal ${i}: the ${name} line does not win`);
    }
  });
  totals.deals += perSetting; totals.won += won; totals.unwinnable += perSetting - won;
  console.log(`${lo}..${hi} hand ${hand}: ${won} won, ${perSetting - won} unwinnable; beam of 5 won ${beamWon}, undecided ${beamUndecided}`);
}
console.log(JSON.stringify(totals), bad ? `${bad} FAILURES` : 'all agree');
process.exit(bad ? 1 : 0);
