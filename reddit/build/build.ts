import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build as bundle, context as watchBundle, type BuildOptions } from 'esbuild';
import { build as vite } from 'vite';
import { writeArt } from './art.js';
import { writeBank } from './bank.js';
import { checkBuild } from './check.js';
import { clientConfig } from './config.js';

//   npm run build    a build to try out; without LAST_TEN_KEY it holds only the first weeks
//   npm run release  what `devvit upload` and `devvit publish` run; refuses to go without LAST_TEN_KEY
//   npm run dev      builds, then builds again on every change (`devvit playtest` runs this)
const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const watch = process.argv.includes('--watch');
const lines = writeBank(process.argv.includes('--release') && process.env.LAST_TEN_SHORT !== 'yes');
writeArt();
mkdirSync(here('../dist/server'), { recursive: true });

const server: BuildOptions = {
  entryPoints: [here('../src/server/index.ts')], outfile: here('../dist/server/index.cjs'),
  bundle: true, platform: 'node', format: 'cjs', target: 'node22', minify: false, legalComments: 'none', logLevel: 'warning',
  tsconfig: here('../tsconfig.json'), alias: { zod: here('../node_modules/zod') }
};
if (watch) {
  await (await watchBundle(server)).watch();
  await vite({ ...clientConfig, build: { ...clientConfig.build, watch: {} } });
} else {
  await Promise.all([bundle(server), vite({ ...clientConfig, logLevel: 'warn' })]);
  const wrong = await checkBuild(lines);
  if (wrong.length > 0) {
    console.error(`\nThis build must not be uploaded:\n${wrong.map((w) => `  - ${w}`).join('\n')}`);
    process.exit(1);
  }
}
