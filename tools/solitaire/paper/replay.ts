// Plays recorded lines through the game's own engine. From the repository root:
//   python3 tools/solitaire/paper/confirm.py lines 2500 20261223 | npx tsx tools/solitaire/paper/replay.ts
// Input: "seed,hand,max,result,line" as dataset/upnd.py csv prints it. The deck is made by the engine from the seed.
import { readFileSync } from 'node:fs';
import { normalSolitaireSettings, type GameSettings } from '../../../packages/shared-types/src/index.js';
import { buildDeck } from '../../../packages/engine/src/init.js';
import { seededRandom, shuffleWith } from '../../../packages/engine/src/simulate.js';
import { createStartedGameState, playCard } from '../../../packages/engine/src/transitions.js';

let won = 0;
for (const row of readFileSync(0, 'utf8').trim().split('\n').slice(1)) {
  const [seed, hand, max, , line] = row.split(',');
  // The hand is always given: 7 was the standard when this was written, and normalSolitaireSettings has 8 now.
  const settings: GameSettings = { ...normalSolitaireSettings, maxCardValue: Number(max), handSize: Number(hand) };
  const deck = shuffleWith(buildDeck(settings), seededRandom(Number(seed)));
  let state = createStartedGameState({ gameId: 'REPLAY', hostId: 'p1', players: [{ id: 'p1', name: 'P1' }], settings, isSolitaire: true, deck });
  for (const play of line!.split(' ')) {
    const [card, pile] = play.split('@');
    state = playCard(state, 'p1', `c-${card}`, Number(pile));
  }
  if (state.gamePhase !== 'won') throw new Error(`seed ${seed}: the engine says ${state.gamePhase}`);
  won += 1;
}
console.log(`lines replayed in the engine: ${won}, all won`);
