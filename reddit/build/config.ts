import { fileURLToPath } from 'node:url';
import type { Plugin, InlineConfig } from 'vite';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
// The game, its rules and its look come straight from the main project; react and zod always from this folder.
export const alias = [
  { find: '@last-ten', replacement: here('../../apps/client/src/last-ten') },
  { find: '@upndown/shared-types/last-ten', replacement: here('../../packages/shared-types/src/last-ten.ts') },
  { find: '@upndown/shared-types', replacement: here('../../packages/shared-types/src/index.ts') },
  { find: '@upndown/engine', replacement: here('../../packages/engine/src/index.ts') },
  { find: /^react(?=$|\/)/, replacement: here('../node_modules/react') },
  { find: /^react-dom(?=$|\/)/, replacement: here('../node_modules/react-dom') },
  { find: /^zod$/, replacement: here('../node_modules/zod') }
];

// The shared picture prints the game's own web address by default. Reddit does not allow an app to point to the same game
// elsewhere, so here it prints the subreddit (src/client/game.tsx sets it). build/check.ts fails the build if an address is left.
const picture: Plugin = {
  name: 'last-ten-picture',
  enforce: 'pre',
  transform: (code, id) => (id.endsWith('/last-ten-card.ts') ? code.replace(/where = 'upndown\.cloud[^']*'/, 'where = globalThis.lastTenWhere ?? \'\'') : null)
};

export const clientConfig: InlineConfig = {
  configFile: false,
  root: here('../src/client'),
  base: './',
  resolve: { alias, conditions: ['browser', 'module', 'import', 'default'] },
  plugins: [picture],
  build: {
    outDir: here('../dist/client'), emptyOutDir: true, sourcemap: false, target: 'es2022', assetsInlineLimit: 0, modulePreload: false,
    rollupOptions: { input: { splash: here('../src/client/splash.html'), game: here('../src/client/game.html') } }
  }
};
