import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

// The package root (this test lives in `<root>/test/`).
const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const clientJs = resolve(pkgRoot, 'dist/client/client.js');
const clientCss = resolve(pkgRoot, 'dist/client/client.css');

// Build the client bundle once (idempotent). This is the same `build:client` the package `build`
// runs; we invoke it here so the artifact assertions don't depend on test ordering. `pnpm` resolves
// the script + its local bins. Generous timeout: Vite + the tailwind CLI cold-start.
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

describe('client bundle build', () => {
  beforeAll(() => {
    // `shell: true` is required for the `.cmd` shim on Windows (spawnSync EINVAL otherwise).
    execFileSync(pnpm, ['run', 'build:client'], { cwd: pkgRoot, stdio: 'pipe', shell: true });
  }, 180_000);

  it('emits a browser JS bundle', () => {
    expect(existsSync(clientJs)).toBe(true);
    const js = readFileSync(clientJs, 'utf8');
    // Browser-clean: no Node globals smuggled into the bundle.
    expect(js).not.toMatch(/\brequire\(/);
    expect(js).not.toMatch(/process\.env\.NODE/);
  });

  it('emits a tailwind CSS bundle containing the shared utilities', () => {
    expect(existsSync(clientCss)).toBe(true);
    const css = readFileSync(clientCss, 'utf8');
    // cardClasses() uses `rounded-xl`; if tailwind scanned the renderer sources it must be present.
    expect(css).toContain('rounded-xl');
  });
});
