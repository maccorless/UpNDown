import { bundledModel } from '../robot-brain.js';
import { RobotThread, type ThreadOptions } from './thread.js';
import type { Action, View } from './table.js';

// The stronger robot for tables it was trained for, and the only file the rest of the server imports. A new network, or a wider input, changes this folder
// and the file in packages/engine/models, and nothing else: which tables fit and what a seat knows (log.ts), how it thinks (robot.ts, chance.ts, net.ts,
// table.ts, random.ts, kept the same as tools/tables/site), and where (thread.ts, worker.ts).
export { addDeed, readLog, startLog, tableRobotFits, undoDeed, viewOf, type Deed, type TableLog } from './log.js';
export type { Action as TableRobotAction, View } from './table.js';

export interface TableRobot {
  // Called when a game it will play in starts or is restored, so that it is ready by its first turn.
  warm(): void;
  // Its move, or null when there is none in time; the older robot then plays. Never rejects.
  choose(view: View): Promise<Action | null>;
  stop(): void;
}

const FILE = 'table-two.bin';

// Null when switched off (TABLE_ROBOT=off, or ROBOT_BRAIN=heuristic, which asks for the written strategy everywhere) or the file is missing, which is
// logged as a warning, like any failure of the thread (a file that will not load is found out there, when the first game for it starts).
export function loadTableRobot(env: NodeJS.ProcessEnv = process.env, log: (message: string, level: 'info' | 'warn') => void = () => undefined, options: ThreadOptions = {}): TableRobot | null {
  if (env.TABLE_ROBOT === 'off' || env.ROBOT_BRAIN === 'heuristic') { log('the table robot is switched off; the older robot plays every table', 'info'); return null; }
  const network = bundledModel(FILE, env, 'TABLE_ROBOT_PATH');
  if (!network) { log('table robot model not found; the older robot plays every table', 'warn'); return null; }
  const thread = new RobotThread(network, options, (message) => log(message, 'warn'));
  log(`tables of two with cards 2 to 99 and a hand of 7 use the table robot (${FILE})`, 'info');
  return {
    warm: () => { thread.warm(); },
    choose: async (view) => (await thread.ask(view))?.action ?? null,
    stop: () => thread.stop()
  };
}
