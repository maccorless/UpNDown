import { fileURLToPath } from 'node:url';

const at = (p: string): string => fileURLToPath(new URL(`../../../packages/${p}/src/index.ts`, import.meta.url));

export default {
  resolve: { alias: { '@upndown/shared-types': at('shared-types'), '@upndown/engine': at('engine') } },
  test: { environment: 'node', testTimeout: 60_000 }
};
