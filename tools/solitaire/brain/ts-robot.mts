// The game's own TypeScript robot (packages/engine/src/solo-brain.ts) as a process for the referee. Same JSON lines as src/bin/robot.rs.
// Usage: tsx ts-robot.mts <robot file> [--two plays,near,draws,replies,gap,sure[,further,close[,inner]]] [--three ...] up to [--nine ...] [--leaf n] [--mid n] [--width n] [--near x] [--keep n]
// [--gap x] [--step n] [--exact n] [--alpha x] [--both 1] [--ms time limit for a move]. With no levels, one draw ahead. `--look site` is the setting the game uses.
// The robot file says which hand it was made for. A game with another hand is refused, unless `--hand n --other-hand 1` says it is meant.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { loadSoloBrain, soloBrainRank, type SoloLevel, type SoloSearchOptions } from '../../../packages/engine/src/solo-brain.ts';
const [file, ...rest] = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = rest.indexOf(`--${name}`); return i < 0 ? undefined : rest[i + 1]; };
const level = (name: string): SoloLevel[] => {
  const s = arg(name); if (!s) return [];
  const [plays, near, draws, replies, gap, sure, further = 2, close = 0.8, inner = draws] = s.split(',').map(Number) as [number, number, number, number, number, number, number?, number?, number?];
  return [{ plays, near, draws, replies, gap, sure, further, close, inner }];
};
const options: SoloSearchOptions = arg('look') === 'site' ? {} : { leaf: 99, mid: 99, levels: ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'].flatMap(level), both: arg('both') === '1' };
for (const [name, key] of [['leaf', 'leaf'], ['mid', 'mid'], ['width', 'width'], ['near', 'near'], ['keep', 'keep'], ['gap', 'gap'], ['step', 'step'], ['exact', 'exactAt'], ['alpha', 'alpha'], ['ms', 'limitMs']] as const) {
  const x = arg(name); if (x !== undefined) options[key] = Number(x);
}
const b = readFileSync(file!);
const data = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
// The hand is kept above the number of heads (bits 16 up; nothing there means 7). The game's own loader does not know that yet, so it is taken out here.
const heads = new Uint32Array(data, 16, 1), made = heads[0]! >>> 16 || 7, hands = Number(arg('hand') ?? made);
heads[0]! &= 0xffff;
if (hands !== made && arg('other-hand') !== '1') throw new Error(`This robot is for a hand of ${made}, not ${hands}`);
const net = loadSoloBrain(data);
for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const { tops, hand, unseen } = JSON.parse(line);
  if (hand.length > hands || (unseen.length > 0 && hand.length !== hands)) throw new Error(`A hand of ${hand.length} for a robot that plays ${hands}`);
  const t = performance.now(), best = soloBrainRank(net, { tops, hand, unseen }, options)[0]!;
  process.stdout.write(`${JSON.stringify({ ...best, us: Math.round((performance.now() - t) * 1000) })}\n`);
}
