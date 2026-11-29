import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    server: {
      port: 3000,
      host: '0.0.0.0',
    },
    plugins: [react()],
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
            return undefined;
          },
        },
      },
    },
  };
});
