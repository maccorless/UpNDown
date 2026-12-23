import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [
    react(),
    // The dev server answers UpNDown Daily's addresses with its page, as the game server does in production.
    { name: 'last-ten-page', configureServer(server) { server.middlewares.use((req, _res, next) => { if (/^\/daily(?:$|[/?])/.test(req.url ?? '') && !/^\/daily\/(?:card\/|embed\.js)/.test(req.url!)) req.url = '/last-ten.html'; next(); }); } }
  ],
  resolve: {
    alias: {
      '@upndown/engine': fileURLToPath(new URL('../../packages/engine/src/index.ts', import.meta.url)),
      '@upndown/profile': fileURLToPath(new URL('../../packages/profile/src/index.ts', import.meta.url)),
      '@upndown/shared-types': fileURLToPath(new URL('../../packages/shared-types/src/index.ts', import.meta.url))
    }
  },
  // Two pages: the game, and UpNDown Daily, which loads on its own so a shared link opens fast.
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        lastTen: fileURLToPath(new URL('./last-ten.html', import.meta.url))
      }
    }
  },
  server: {
    port: 5173,
    allowedHosts: ['localhost', '127.0.0.1'],
    // Login and its API are same-origin in production; in dev the server is on :3001.
    proxy: { '/auth': 'http://localhost:3001', '/api': 'http://localhost:3001', '/feed': 'http://localhost:3001', '^/daily/(card/|embed\\.js)': 'http://localhost:3001' }
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: []
  }
});
