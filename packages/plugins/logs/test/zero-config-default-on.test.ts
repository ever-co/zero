/**
 * 050 FR-026 / Acceptance Scenario 13 — the audit-mandated DEFAULT-ON proof, end-to-end and
 * zero-config: a fresh project with `@ever-zero/plugin-logs` present and NO `observability.exporter`
 * token set shows its OWN traces on `/logs` — NOT an empty "not configured" state.
 *
 * The loop under test is the REAL wiring, no fakes on the seams:
 *   1. `createLogsPlugin({ dir })` with NO token ⇒ the local `ever.output/logs.jsonl` store is
 *      DEFAULT-ON (FR-026) and the plugin provides the `LogsProvider` + registers the sink + page.
 *   2. The REAL `@ever-zero/runtime` observe seam (`makeEmit`/`emitStep` — the exact functions the
 *      materialize driver calls) fires step events INTO the registered sink; the events carry the
 *      additive `kind:'log'` LogEvent keys, so they land in the store automatically (FR-006/FR-026).
 *   3. A dev render trace lifts through `logEntryFromRenderTrace` into the same store (FR-008).
 *   4. The REAL 048 machinery (`createPageRegistry` + `foldContributions` + `createPageDataResolver`
 *      + `projectPageView`) serves `/logs` with the plugin's OWN provider bound under `ever.logs`
 *      — and the table is NON-EMPTY, showing both the runtime step entry and the request entry.
 *   5. The same provider answers the `0 logs` query path (`query({})` newest-first).
 *   6. Explicit `observability.exporter: none` turns it all off (the opt-out stays a user choice).
 */

import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { logEntryFromRenderTrace } from '@ever-zero/core';
import type { LogEntry } from '@ever-zero/core';
import { ObservabilityPoint, UiSurfacePoint } from '@ever-zero/plugin';
import type { ExtensionPoint, ObservabilityContribution, Registrar, UiSurfaceContribution } from '@ever-zero/plugin';
import {
  createPageDataResolver,
  createPageRegistry,
  foldContributions,
  projectPageView,
} from '@ever-zero/plugin-ui';
import type { TableNode } from '@ever-zero/plugin-ui';
import { emitStep, makeEmit } from '@ever-zero/runtime';

import { createLogsPlugin } from '../src/plugin.js';
import { LOGS_JSONL_FILE } from '../src/store/local-store.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ever-logs-fresh-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A minimal registrar that records contributions per point id (the kernel twin). */
function recordingRegistrar() {
  const items = new Map<string, unknown[]>();
  const reg: Registrar = {
    get<T>(point: ExtensionPoint<T>) {
      return {
        add(item: T) {
          const list = items.get(point.id) ?? [];
          list.push(item);
          items.set(point.id, list);
        },
      };
    },
  };
  return { reg, items };
}

describe('FR-026 zero-config DEFAULT-ON (Acceptance Scenario 13 — the audit-mandated fix)', () => {
  it('a fresh project (no exporter token) shows its OWN runtime + request traces on /logs', async () => {
    // 1. ZERO CONFIG: no `observability.exporter` token anywhere.
    const build = createLogsPlugin({ dir });
    const { reg, items } = recordingRegistrar();
    build.plugin.register?.(reg);
    const sink = (items.get(ObservabilityPoint.id) as ObservabilityContribution[])[0]!;
    const surface = (items.get(UiSurfacePoint.id) as UiSurfaceContribution[])[0]!;

    // 2. The REAL runtime observe seam fires its step events through the registered sink —
    //    the exact `makeEmit`/`emitStep` pair the materialize driver uses (no fake event shapes).
    const emit = makeEmit(sink);
    emitStep(emit, 'gather', 'page', { facts: 3 });
    emitStep(emit, 'cache-miss', 'page', { artifact: 'index.html' });

    // 3. A dev render trace lifts into the SAME store with no field loss (FR-008).
    build.store!.append(
      logEntryFromRenderTrace({
        requestId: 'req_dev_1',
        route: '/',
        tier: 'cached',
        cacheHit: true,
        provenance: { model: 'offline-dev', version: 'v1', seed: 42 },
        timestamp: new Date().toISOString(),
      }),
    );

    // The entries persisted to the conventional zero-config location.
    expect(existsSync(join(dir, LOGS_JSONL_FILE))).toBe(true);

    // 4. The REAL 048 registry + resolver serve /logs with the plugin's OWN provider bound.
    const registry = createPageRegistry();
    const fold = foldContributions(registry, [surface]);
    expect(fold.added).toBe(1);
    const resolver = createPageDataResolver({ 'ever.logs': build.provider! });
    const match = registry.match('/logs')!;
    const view = projectPageView(
      match,
      { route: '/logs', data: null, socketUrl: (n) => `ws://127.0.0.1:9/${n}?t=tok` },
      resolver,
    );
    const table = view.nodes.find((n) => n.kind === 'table') as TableNode;
    expect(table).toBeDefined();
    // NON-EMPTY with zero config — the audit-mandated behavior (NOT the "not configured" state).
    expect(table.rows.length).toBe(3);
    const sources = table.rows.map((r) => r['source']);
    expect(sources).toContain('runtime'); // the runtime's own step events
    expect(sources).toContain('request'); // the lifted dev render trace

    // 5. The SAME provider answers the `0 logs` query path (newest-first, source filter works).
    const runtimeEntries = (await build.provider!.query({ source: 'runtime' })) as readonly LogEntry[];
    expect(runtimeEntries).toHaveLength(2);
    expect(runtimeEntries.map((e) => e.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('gather'),
        expect.stringContaining('cache-miss'),
      ]),
    );
    expect(runtimeEntries.every((e) => e.level === 'info')).toBe(true); // conservative, never fabricated
  });

  it("explicit 'none' stays the opt-out: same wiring, no store, /logs degrades honestly", () => {
    const build = createLogsPlugin({ dir, exporterToken: 'none' });
    expect(build.store).toBeUndefined();
    const { reg, items } = recordingRegistrar();
    build.plugin.register?.(reg);
    expect(items.get(ObservabilityPoint.id)).toBeUndefined(); // no sink ⇒ nothing persisted
    const surface = (items.get(UiSurfacePoint.id) as UiSurfaceContribution[])[0]!;
    const registry = createPageRegistry();
    foldContributions(registry, [surface]);
    const view = projectPageView(
      registry.match('/logs')!,
      { route: '/logs', data: null, socketUrl: (n) => `ws://127.0.0.1:9/${n}` },
      createPageDataResolver({}), // nothing bound — ctx.resolve yields undefined
    );
    const table = view.nodes.find((n) => n.kind === 'table') as TableNode;
    expect(table.rows).toHaveLength(0);
    expect(table.emptyText).toContain('not configured'); // FR-013 — honest, never a hard error
  });
});
