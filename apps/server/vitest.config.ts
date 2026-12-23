import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@upndown/engine': fileURLToPath(new URL('../../packages/engine/src/index.ts', import.meta.url)),
      '@upndown/profile': fileURLToPath(new URL('../../packages/profile/src/index.ts', import.meta.url)),
      '@upndown/shared-types': fileURLToPath(new URL('../../packages/shared-types/src/index.ts', import.meta.url))
    }
  },
  test: {
    environment: 'node',
    globals: true,
    // Some tests play thousands of games, which takes GitHub's machines far longer than the 5 seconds a test gets by default.
    testTimeout: 120_000
  }
});
