import { createRequire } from 'node:module';
import type { Plugin } from 'vite';
import solid from 'vite-plugin-solid';
import { defineConfig } from 'vitest/config';

const require = createRequire(import.meta.url);

// solid-js's DOM (browser) builds. Under vitest the jsdom suite still runs through Vite's SSR module
// runner, whose default conditions otherwise pick solid-js's `node` export — the `server.js` stub
// that throws "Client-only API called on the server side" the instant `render()` runs. We pin the
// DOM build for the jsdom project so the Solid renderer is exercised exactly as the shipped client
// bundle is.
const solidDomBuilds: Record<string, string> = {
  'solid-js': require.resolve('solid-js/dist/dev.js'),
  'solid-js/web': require.resolve('solid-js/web/dist/dev.js'),
  'solid-js/store': require.resolve('solid-js/store/dist/dev.js'),
};

/** A high-priority resolver that pins solid-js subpaths to their DOM builds (jsdom project). */
const forceSolidDom = (): Plugin => ({
  name: 'ever:force-solid-dom',
  enforce: 'pre',
  resolveId(id) {
    return solidDomBuilds[id] ?? null;
  },
});

// Three vitest projects so each renderer is compiled + resolved in the right mode:
//  - "node": the headless-core `.ts` suites + the SSR Solid tests (`*.ssr.test.tsx`). Here
//    vite-plugin-solid runs with `ssr: true`, so the `.tsx` components compile to Solid's SSR
//    `renderToString` build (no DOM/client-only APIs on the server).
//  - "dom": the browser-path Solid tests (`*.dom.test.tsx`) in jsdom, with the DOM Solid build (via
//    `forceSolidDom` + the `browser`/`development` conditions + an exact alias), exercising
//    `render()`/`hydrate()` exactly as the shipped client bundle does.
//  - "react": the React-renderer tests (`*.react.test.tsx` + the cross-renderer `*.parity.test.tsx`).
//    React `.tsx` is transformed by Vite's built-in Oxc with the automatic runtime pinned to
//    `react` (the package tsconfig defaults to `solid-js`, so Oxc must be told explicitly). This
//    project runs WITHOUT vite-plugin-solid so React JSX is never fed to the Solid babel preset; the
//    parity test renders Solid via its SSR build (`solid-js/web` `renderToString`, resolved through
//    the `node` conditions Vite uses by default here) and React via `react-dom/server`.
//
// NOTE: each
// entry below is a full sub-config.
export default defineConfig({
  test: {
    projects: [
      {
        plugins: [solid({ ssr: true })],
        test: {
          name: 'node',
          environment: 'node',
          include: ['test/**/*.test.ts', 'test/**/*.ssr.test.tsx'],
        },
      },
      {
        // React renderer: no Solid plugin. Vite's Oxc transform handles `.tsx` with the automatic React runtime
        // (the per-file `@jsxImportSource react` pragma in the renderer sources reinforces this).
        oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
        test: {
          name: 'react',
          environment: 'jsdom',
          include: ['test/**/*.react.test.tsx'],
        },
      },
      {
        // Cross-renderer parity: renders the SAME IR through BOTH the React renderer and the Solid SSR
        // renderer in one test, comparing normalized HTML. vite-plugin-solid (ssr:true) compiles ONLY the
        // Solid `.tsx` sources (scoped via `include` to `render-solid/**`) to their SSR build; the React
        // renderer + the test file are left to Vite's Oxc transform with the automatic React runtime. Scoping
        // the Solid plugin is REQUIRED — babel-preset-solid does NOT honour a `@jsxImportSource react`
        // pragma and would otherwise mis-compile React JSX into Solid `createComponent` calls.
        // `solid-js` is routed through Vite (noExternal) so its SSR `web` entry resolves under
        // `renderToString` rather than the bare `node` stub.
        plugins: [solid({ ssr: true, include: ['**/render-solid/**'] })],
        oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
        ssr: { noExternal: [/solid-js/] },
        test: {
          name: 'parity',
          environment: 'node',
          include: ['test/**/*.parity.test.tsx'],
          server: { deps: { inline: [/solid-js/, /@solidjs/] } },
        },
      },
      {
        plugins: [forceSolidDom(), solid()],
        // Pin solid-js to its DOM build three ways (belt-and-braces, because vite-plugin-solid
        // externalizes solid-js in test mode, which would otherwise bypass Vite's resolver and let
        // node's default `node` condition pick `server.js`):
        //  1. `forceSolidDom` plugin resolves the bare ids to the absolute dev-build paths.
        //  2. an exact-match `resolve.alias` to the same absolute paths (highest-priority Vite resolver).
        //  3. the `browser`/`development` export conditions for any remaining solid-js subpaths.
        resolve: {
          conditions: ['browser', 'development'],
          alias: Object.entries(solidDomBuilds).map(([find, replacement]) => ({
            find: new RegExp(`^${find}$`),
            replacement,
          })),
        },
        ssr: {
          // Route solid-js through Vite (not raw node resolution) so the alias + conditions apply.
          noExternal: [/solid-js/],
          resolve: { conditions: ['browser', 'development'] },
        },
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['test/**/*.dom.test.tsx'],
          server: { deps: { external: [], inline: [/solid-js/, /@solidjs/] } },
        },
      },
    ],
    // Surface every project's results under one run + keep the default reporter quiet about the
    // (intentional) two-project split.
    passWithNoTests: false,
    coverage: {
      // `src/workspace/model.ts` is a TYPE-ONLY module — every export is an `interface`/`type`, so it
      // compiles to ZERO executable code. v8 still loads the (empty) emitted module and reports it as
      // 0%, which is a measurement artifact, not an honest gap. Excluding a zero-executable type-only
      // barrel is the documented package-local exception (it has no coverable line). Its shapes are
      // exercised indirectly everywhere they are consumed (render/registry/serve).
      exclude: ['src/workspace/model.ts'],
    },
  },
});
