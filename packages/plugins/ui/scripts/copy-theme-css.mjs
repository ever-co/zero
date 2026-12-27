// Copy the canonical theme CSS assets into dist so the published package's
// `@ever-zero/plugin-ui/theme/tokens.css` + `tailwind-theme.css` subpaths resolve.
// tsc does not copy non-TS files; this runs after the tsc build.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(here, '../src/theme');
const distDir = resolve(here, '../dist/theme');

mkdirSync(distDir, { recursive: true });
for (const file of ['tokens.css', 'tailwind-theme.css']) {
  copyFileSync(resolve(srcDir, file), resolve(distDir, file));
}
