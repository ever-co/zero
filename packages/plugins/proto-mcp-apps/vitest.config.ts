import { defineConfig } from 'vitest/config';

/**
 * Vitest over the package's `test/` directory. Golden-snapshot tests live under
 * `test/__snapshots__/` and pin the byte-exact `ui://` bundle + the exact `_meta.ui.csp`
 * allow-lists, so any non-determinism leaking from the `ext-apps` scaffolding (ordering,
 * generated ids, timestamps) breaks the snapshot (FR-012, NFR-002). The literal-type guards
 * (`ui://`/`mimeType` template-literal types, the `Visibility` tuple) are enforced by the
 * separate `typecheck` script (`tsc --noEmit`), not by the runner.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      include: ['src/**'],
      exclude: [
        // external-ui/fetcher.ts is the injected fetch SEAM contract: `export interface` +
        // `export type` ONLY, with ZERO executable statements (the compiler emits nothing for it).
        // v8 reports it as 0% because there is no runtime code to execute.
        'src/external-ui/fetcher.ts',
      ],
    },
  },
});
