import { resolve } from 'node:path';
import solid from 'vite-plugin-solid';
import { defineConfig } from 'vite';

// Build-only config for the browser client bundle (Phase 4.4). Vite is a BUILD tool here, never a
// runtime server — the headless Node core stays on node:http (Constitution P8). This compiles the
// Solid client entry to a single ES module shipped as a static asset (`dist/client/client.js`); the
// matching tailwind CSS (`dist/client/client.css`) is produced separately by the `@tailwindcss/cli`
// step in the `build:client` script (tailwind v4 scans the renderer sources for utilities).
//
// The bundle is self-contained (solid-js + @wterm/dom are bundled in, not externalized) so the CLI
// can serve it offline with no node_modules on the client.
export default defineConfig({
  plugins: [solid()],
  // Force the browser/development conditions so solid-js resolves to its DOM build, mirroring the
  // jsdom test project.
  resolve: { conditions: ['browser', 'development'] },
  build: {
    outDir: 'dist/client',
    emptyOutDir: false, // keep the tailwind-built client.css that the CSS step writes here
    target: 'es2022',
    lib: {
      entry: resolve(__dirname, 'src/client/entry.tsx'),
      formats: ['es'],
      fileName: () => 'client.js',
    },
    rollupOptions: {
      // Bundle everything (no React/Node externals); the client must run standalone in the browser.
      external: [],
      output: { assetFileNames: 'client.[ext]' },
    },
  },
});
