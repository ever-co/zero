/**
 * Phase 5 import-isolation + export-shape invariants.
 *
 * The package must keep its renderers strictly opt-in: the core `.` entry (and every module it
 * transitively imports) loads NEITHER `react` NOR `solid-js`. Only `./solid` may import solid-js and
 * only `./react` may import react — so a consumer that wants just the headless model/IR pays for no
 * framework runtime. This test reads the source statically (no actual import of the framework, which
 * may be an absent optional peer) and asserts the package.json `exports` map mirrors `./solid` for
 * the new `./react` subpath (dev `.tsx` + dist mapping).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(resolve(pkgRoot, rel), 'utf8');

describe('renderer import isolation (Phase 5)', () => {
  it('the core `.` entry imports neither react nor solid-js', () => {
    const core = read('src/index.ts');
    expect(core).not.toMatch(/from\s+['"]react['"]/);
    expect(core).not.toMatch(/from\s+['"]react-dom/);
    expect(core).not.toMatch(/from\s+['"]solid-js/);
    // It must also not re-export from the framework-specific renderer folders.
    expect(core).not.toMatch(/render-solid/);
    expect(core).not.toMatch(/render-react/);
  });

  it('only ./solid imports solid-js (the react renderer must not)', () => {
    const reactComponents = read('src/render-react/components.tsx');
    const reactIndex = read('src/render-react/index.tsx');
    expect(reactComponents).not.toMatch(/from\s+['"]solid-js/);
    expect(reactIndex).not.toMatch(/from\s+['"]solid-js/);
  });

  it('only ./react imports react (the solid renderer must not)', () => {
    const solidComponents = read('src/render-solid/components.tsx');
    const solidIndex = read('src/render-solid/index.tsx');
    expect(solidComponents).not.toMatch(/from\s+['"]react['"]/);
    expect(solidIndex).not.toMatch(/from\s+['"]react['"]/);
  });
});

describe('package.json renderer exports (Phase 5)', () => {
  const pkg = JSON.parse(read('package.json')) as {
    exports: Record<string, Record<string, string>>;
    peerDependencies: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    publishConfig: { access?: string; exports?: Record<string, unknown> };
  };

  // The exports map must point CONSUMERS at COMPILED dist, never raw `./src/*.ts` — a malformed
  // map that `default`ed to `./src/render-react/index.tsx` shipped raw TS to node_modules, which
  // Turbopack/`next build` refuses to transpile ("Unknown module type"). Every subpath maps to
  // `./dist/<path>.{js,jsx}` with a matching `.d.ts`.
  it('the ./react subpath maps to compiled dist (not raw src), mirroring ./solid', () => {
    const react = pkg.exports['./react'] as Record<string, string>;
    expect(react).toBeDefined();
    expect(react.types).toBe('./dist/render-react/index.d.ts');
    expect(react.default).toBe('./dist/render-react/index.js');
    expect(react.default).not.toMatch(/^\.\/src\//);

    const solid = pkg.exports['./solid'] as Record<string, string>;
    expect(solid).toBeDefined();
    expect(solid.types).toBe('./dist/render-solid/index.d.ts');
    expect(solid.solid).toBe('./dist/render-solid/index.jsx');
    expect(solid.solid).not.toMatch(/^\.\/src\//);
  });

  it('every exports subpath points at dist, with no raw ./src/*.ts runtime pointers', () => {
    for (const [subpath, entry] of Object.entries(pkg.exports)) {
      if (typeof entry === 'string') {
        expect(entry, `${subpath} must resolve to dist`).toMatch(/^\.\/dist\//);
        continue;
      }
      for (const [condition, target] of Object.entries(entry)) {
        expect(target, `${subpath} (${condition}) must resolve to dist`).toMatch(/^\.\/dist\//);
        expect(target, `${subpath} (${condition}) must not ship raw src`).not.toMatch(/^\.\/src\//);
      }
    }
  });

  // The earlier bug nested the correct dist map under a SECOND `publishConfig.exports` key (which
  // Node/bundlers ignore) while the top-level `exports` shipped raw src. The fix is a single,
  // top-level, dist-pointing map; publishConfig only carries the restricted-access flag.
  it('publishConfig carries access:restricted and no bogus nested exports map', () => {
    expect(pkg.publishConfig.access).toBe('restricted');
    expect(pkg.publishConfig.exports).toBeUndefined();
  });

  it('declares react + react-dom as OPTIONAL peer dependencies', () => {
    expect(pkg.peerDependencies.react).toBeDefined();
    expect(pkg.peerDependencies['react-dom']).toBeDefined();
    expect(pkg.peerDependenciesMeta?.react?.optional).toBe(true);
    expect(pkg.peerDependenciesMeta?.['react-dom']?.optional).toBe(true);
  });
});
