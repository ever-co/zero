/**
 * 050 FR-026 — the PACKAGE-DEFAULT-EXPORT contract the kernel's on-disk discovery loads.
 *
 * REGRESSION GUARD (real bug found by end-to-end user-flow testing): the kernel's on-disk plugin
 * loader (`packages/kernel/src/discovery/discover.ts#defaultImport`) unwraps `mod.default ?? mod`
 * and REQUIRES it to be an OBJECT with a string `name`; a function/undefined default THROWS and the
 * plugin is DROPPED. @ever-zero/plugin-logs used to re-export only a NAMED factory (`export { default as
 * logsPlugin }`) with NO package `export default`, so a real `0` boot NEVER bound `LogsProviderRef`
 * and `0 logs` always reported `notConfigured` — the FR-026 DEFAULT-ON store never loaded.
 *
 * The prior suites (`zero-config-default-on.test.ts`) exercise the `createLogsPlugin` FACTORY, which
 * is why the gap shipped: nothing asserted the SHAPE the kernel actually imports. This test replicates
 * the kernel's exact `defaultImport` acceptance check against the package entry's default export.
 */

import { describe, expect, it } from 'vitest';
import { LogsProviderRef } from '@ever-zero/plugin';
import type { EverPlugin } from '@ever-zero/plugin';

import * as pkg from '../src/index.js';
import pkgDefault from '../src/index.js';

describe('050 FR-026 — @ever-zero/plugin-logs package default export (kernel defaultImport contract)', () => {
  it('exposes a STATIC EverPlugin object as the package default export', () => {
    // The exact acceptance the kernel's defaultImport applies: `plugin = mod.default ?? mod`, then it
    // must be a non-null OBJECT with a string `name` (else it throws and drops the plugin).
    const plugin = ((pkg as { default?: unknown }).default ?? pkg) as EverPlugin;
    expect(plugin).not.toBeNull();
    expect(typeof plugin).toBe('object');
    expect(typeof plugin.name).toBe('string');
    expect(plugin.name).toBe('@ever-zero/plugin-logs');
    // A FUNCTION default (the pre-fix factory shape) would fail the object check above — guard it.
    expect(typeof pkgDefault).toBe('object');
    expect(pkgDefault).toBe(plugin);
  });

  it('the default plugin binds LogsProviderRef (FR-026 DEFAULT-ON — the local store is provided)', () => {
    const plugin = pkgDefault as EverPlugin;
    const provides = (plugin as { provides?: ReadonlyArray<{ ref: { id: string } }> }).provides ?? [];
    expect(provides.some((p) => p.ref.id === LogsProviderRef.id)).toBe(true);
  });

  it('keeps the NAMED factory export for programmatic callers (additive — never removed)', () => {
    // `createLogsPlugin({ exporterToken })` stays the way hosts pass options (e.g. the `none` opt-out),
    // alongside the new static default. Both surfaces coexist.
    expect(typeof pkg.createLogsPlugin).toBe('function');
    const built = pkg.createLogsPlugin();
    expect(built.plugin.name).toBe('@ever-zero/plugin-logs');
  });
});
