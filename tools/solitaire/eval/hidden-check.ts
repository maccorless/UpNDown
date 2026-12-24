// Checks that a player's request and move do not depend on the order of the draw pile.
//   npx tsx tools/solitaire/eval/hidden-check.ts --players hint,robot,written,"cmd:..." [--positions 2000] [--shuffles 4] [--first 100000] [--hand 8]
// Exit code 0 only if every player passes and both cheating controls are caught.
import { cheater, makePlayer, parseArgs, parsePlayers, requestOf } from './lib.js';
import { checkHidden, midGamePositions, passes, type CheckResult } from './hidden.js';

const args = parseArgs(process.argv.slice(2), ['no-sandbox'], ['players', 'positions', 'shuffles', 'first', 'timeout', 'hand']);
const specs = parsePlayers(args.get('players') ?? 'hint,robot,written');
const shuffles = args.int('shuffles', 4);
const positions = await midGamePositions(args.int('positions', 2000), args.int('first', 100_000));
if (positions.length === 0 || shuffles === 0) throw new Error('Nothing to check');
let good = true;
const show = (name: string, verdict: string, r: CheckResult): void => {
  console.log(`${verdict} ${name}: ${r.positions} positions, ${r.asked} questions | request changed ${r.requestLeaks}, move changed ${r.moveLeaks}, unsteady ${r.unsteady}, faults ${r.faults}`);
};

for (const spec of specs) {
  const player = makePlayer(spec, { timeoutMs: args.int('timeout', 120_000), sandbox: !args.has('no-sandbox') });
  const r = await checkHidden(player, positions, shuffles);
  player.close();
  const ok = passes(r);
  if (!ok) good = false;
  show(spec, ok ? 'PASS' : r.requestLeaks + r.moveLeaks === 0 && r.faults === 0 ? 'INCONCLUSIVE (not deterministic)' : 'FAIL', r);
}
const peek = await checkHidden(cheater(), positions, shuffles);
if (peek.moveLeaks === 0) good = false;
show('control, a player that peeks at the next card', peek.moveLeaks > 0 ? 'CAUGHT' : 'MISSED', peek);
const leaky = await checkHidden(makePlayer('written'), positions, shuffles, (s) => ({ ...requestOf(s), unseen: s.drawPile.map((c) => c.value) }));
if (leaky.requestLeaks === 0) good = false;
show('control, a request with the unseen cards in pile order', leaky.requestLeaks > 0 ? 'CAUGHT' : 'MISSED', leaky);
process.exitCode = good ? 0 : 1;
