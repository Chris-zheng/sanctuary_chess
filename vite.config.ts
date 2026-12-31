import path from 'path';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Injects the build's hashed asset names into `dist/sw.js`.
 *
 * Without this the worker only learns about `index-ABC123.js` the first time a
 * *controlled* page requests it — and the first page load is never controlled, because
 * the worker installs after the scripts have been fetched. The result is a shell that
 * opens offline but renders nothing. Precache fixes the window.
 */
function serviceWorkerPrecache(): Plugin {
  return {
    name: 'sw-precache',
    apply: 'build',
    closeBundle() {
      const dist = path.resolve('dist');
      const assetsDir = path.join(dist, 'assets');
      const assets = readdirSync(assetsDir)
        .filter((file) => /\.(js|css)$/.test(file))
        .map((file) => `/assets/${file}`);

      const swPath = path.join(dist, 'sw.js');
      const files = ['/', '/index.html', '/manifest.webmanifest', '/logo.svg', '/logo-mark.svg', ...assets];
      const source = readFileSync(swPath, 'utf8');
      if (!source.includes('__PRECACHE__')) {
        throw new Error('sw.js is missing the __PRECACHE__ placeholder');
      }
      writeFileSync(swPath, source.replace('"__PRECACHE__"', JSON.stringify(files)));
      console.log(`[sw-precache] ${files.length} URLs precached`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    server: {
      port: 3000,
      host: '0.0.0.0',
    },
    plugins: [react(), serviceWorkerPrecache()],
    resolve: {
      alias: {
        '@': path.resolve('./src'),
      },
    },
    build: {
      // three.js is a single tightly-coupled module graph, so ~743 kB minified is
      // the floor for this chunk; everything else is split below. Keep the warning
      // threshold just above it so real regressions still surface.
      chunkSizeWarningLimit: 800,
      // Split the two large, rarely-changing vendor trees out of the app chunk so
      // the browser can cache them across deploys and download them in parallel.
      // three.js alone is the bulk of the previous single 1.3 MB bundle.
      // Rolldown requires manualChunks to be a function (the object form is
      // rejected with "manualChunks is not a function").
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/three')) return 'three';
            if (id.includes('node_modules/react')) return 'react';
            if (id.includes('node_modules/chess.js')) return 'chess';
            return undefined;
          },
        },
      },
    },
  };
});
