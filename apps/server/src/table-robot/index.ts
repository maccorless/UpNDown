import { bundledModel } from '../robot-brain.js';
import { RobotThread, type ThreadOptions } from './thread.js';
import type { Action, View } from './table.js';

// The stronger robots for the tables where they are better, and the only file the rest of the server imports. A new network, or a wider input, changes this folder
// and the file in packages/engine/models, and nothing else: which tables fit and what a seat knows (log.ts), how it thinks (robot.ts for two, many.ts for
// more, chance.ts, net.ts, table.ts, random.ts), and where (thread.ts, worker.ts).
export { addDeed, readLog, startLog, tableRobotFits, undoDeed, viewOf, type Deed, type TableLog } from './log.js';
export type { Action as TableRobotAction, View } from './table.js';

export interface TableRobot {
  // Called when a game it will play in starts or is restored, with the number of players, so that it is ready by its first turn.
  warm(seats: number): void;
  // Its move, or null when there is none in time; the older robot then plays. Never rejects.
  choose(view: View): Promise<Action | null>;
  stop(): void;
}

const TWO = { file: 'table-two.bin', override: 'TABLE_ROBOT_PATH', tables: 'tables of two with cards 2 to 99 and a hand of 7' };
const MANY = { file: 'table-many.bin', override: 'TABLE_ROBOT_MANY_PATH', tables: 'tables of three to six, mostly robots, with wild cards or at Hard' };

// Null when switched off (TABLE_ROBOT=off, or ROBOT_BRAIN=heuristic, which asks for the written strategy everywhere) or both files are missing. A missing
// file is logged as a warning, like any failure of a thread (a file that will not load is found out there, when the first game for it starts).
export function loadTableRobot(env: NodeJS.ProcessEnv = process.env, log: (message: string, level: 'info' | 'warn') => void = () => undefined, options: ThreadOptions = {}): TableRobot | null {
  if (env.TABLE_ROBOT === 'off' || env.ROBOT_BRAIN === 'heuristic') { log('the table robot is switched off; the older robot plays every table', 'info'); return null; }
  const start = ({ file, override, tables }: typeof TWO): RobotThread | null => {
    const network = bundledModel(file, env, override);
    if (!network) { log(`table robot model not found (${file}); the older robot plays ${tables}`, 'warn'); return null; }
    log(`${tables} use the table robot (${file})`, 'info');
    return new RobotThread(network, options, (message) => log(message, 'warn'));
  };
  const two = start(TWO);
  const many = start(MANY);
  if (!two && !many) return null;
  const threadFor = (seats: number): RobotThread | null => (seats > 2 ? many : two);
  return {
    warm: (seats) => { threadFor(seats)?.warm(); },
    choose: async (view) => (await threadFor(view.public.people.length)?.ask(view))?.action ?? null,
    stop: () => { two?.stop(); many?.stop(); }
  };
}
