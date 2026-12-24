// Makes the sealed deals, once. It never prints a deck and refuses to replace an existing seal.
//   npx tsx tools/solitaire/eval/seal.ts --hand 8
// To try the script itself: --trial /some/empty/folder writes three deals and their seal there, and leaves the real ones alone.
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildDeck, shuffle } from '../../../packages/engine/src/index.js';
import { assertDeck, ensureDir, HAND, HERE, parseArgs, SEAL_MD, SEALED_FILE, SETTINGS, sha256 } from './lib.js';

const trial = parseArgs(process.argv.slice(2), [], ['hand', 'trial']).get('trial');
const COUNT = trial ? 3 : 10_000;
const [file, md] = [SEALED_FILE, SEAL_MD].map((f) => (trial ? path.join(trial, path.basename(f)) : f)) as [string, string];
if (existsSync(file) || existsSync(md)) throw new Error('A seal already exists; it is not replaced');

const ignore = path.join(HERE, '../.gitignore');
const ignored = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
if (!trial && !ignored.split('\n').includes('sealed/')) writeFileSync(ignore, `${ignored}${ignored && !ignored.endsWith('\n') ? '\n' : ''}sealed/\n`);

// The engine's shuffle takes fresh random numbers from Web Crypto for every swap; no seed exists.
const decks = Array.from({ length: COUNT }, () => shuffle(buildDeck(SETTINGS)).map((c) => c.value));
decks.forEach(assertDeck);
const created = new Date().toISOString();
const body = JSON.stringify({ format: 1, created, count: COUNT, decks });
ensureDir(file);
writeFileSync(file, body, { flag: 'wx' });
chmodSync(file, 0o444);
const hash = sha256(readFileSync(file));
writeFileSync(md, `# Sealed solitaire deals

- file: \`tools/solitaire/sealed/${path.basename(file)}\` (not in git)
- sha256: \`${hash}\`
- created: ${created}
- deals: ${COUNT}, standard solitaire (2 to 99, hand of ${HAND}, no wild cards)
- made by: \`seal.ts\`, each deck shuffled with cryptographic random numbers, no seed

For one final use. Only \`referee.ts --sealed${HAND === 7 ? '' : ` --hand ${HAND}`}\` opens the file; it checks the hash and records each use in \`${path.basename(md).replace('SEAL', 'USAGE')}\`.
`, { flag: 'wx' });
console.log(`Sealed ${COUNT} deals (hand of ${HAND}), sha256 ${hash}, ${created}`);
