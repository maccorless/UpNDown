// The smallest useful cmd: robot: plays the legal move that advances a pile least (a backward 10 first).
//   --players "cmd:node tools/solitaire/eval/example-robot.mjs"
// The argument is for the self tests: illegal, garbage, chatty, crash or hang makes it misbehave from its third answer on.
import { createInterface } from 'node:readline';

const mode = process.argv[2];
let answers = 0;
createInterface({ input: process.stdin }).on('line', (line) => {
  const { tops, hand } = JSON.parse(line);
  let best = null;
  for (const card of hand) tops.forEach((top, pile) => {
    const step = pile < 2 ? card - top : top - card;
    if ((step > 0 || step === -10) && (!best || step < best.step)) best = { card, pile, step };
  });
  const reply = JSON.stringify({ card: best.card, pile: best.pile });
  answers += 1;
  if (answers < 3 || !mode) console.log(reply);
  else if (mode === 'illegal') console.log(JSON.stringify({ card: 1000, pile: 0 }));
  else if (mode === 'garbage') console.log('hello');
  else if (mode === 'chatty') process.stdout.write(`${reply}\n${reply}\n`);
  else if (mode === 'crash') process.exit(3);
});
