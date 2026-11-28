import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Live-update safety: every build gets an id, baked into the bundle and written to dist/build.json for the server.
 * An open screen whose id differs from the server's knows a new version is live and reloads when it's safe.
 */
const BUILD_ID = process.env.ZS_BUILD_ID || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const buildId: Plugin = {
  name: 'gn-build-id',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ id: BUILD_ID }) });
  },
};

// One build, several entries (spec §24). All assets are bundled: no internet at runtime.
export default defineConfig({
  plugins: [svelte(), buildId],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  resolve: { alias: { '@copy': r('../../copy'), '@shared': r('./src/shared') } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      input: { index: r('index.html'), gm: r('gm.html'), display: r('display.html'), play: r('play.html') },
    },
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:8080', '/socket.io': { target: 'http://localhost:8080', ws: true } },
  },
});
