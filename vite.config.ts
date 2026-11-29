import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

// One marker per build, embedded in the JS bundle (define) and written to
// /version.json. Netlify sets COMMIT_REF; the timestamp fallback keeps local
// builds unique. src/lib/appVersion.ts compares the two to flag stale shells.
const buildId = process.env.COMMIT_REF?.slice(0, 12) || `local-${Date.now()}`;

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'emit-version-json',
        writeBundle(options) {
          fs.writeFileSync(
            path.join(options.dir || 'dist', 'version.json'),
            JSON.stringify({ buildId }) + '\n'
          );
        },
      },
    ],
    define: {
      __APP_BUILD_ID__: JSON.stringify(buildId),
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
