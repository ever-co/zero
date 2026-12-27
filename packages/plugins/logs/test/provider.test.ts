/**
 * 050 FR-011/FR-012/FR-013 + NFR-007 (invariants I1/I6): `LogsProvider.query` composes filters and
 * returns `[]` (never throws) for no matches; `tail` yields the matching backlog + live appends in
 * APPEND order, honours the filter, drops-oldest past its bound, and ends CLEANLY when the
 * consumer stops iterating (the store subscription is released — no leak). The plugin build wires
 * provider + sink + page together and honours the FR-026 default-on / explicit-none precedence.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { LogEntry } from '@ever-zero/core';
import { LogsProviderRef, UiSurfacePoint, ObservabilityPoint } from '@ever-zero/plugin';
import type { ExtensionPoint, Registrar, UiSurfaceContribution } from '@ever-zero/plugin';
import { createLogsPlugin } from '../src/plugin.js';
import { createLogsProvider } from '../src/provider.js';
import { LocalJsonlLogStore } from '../src/store/local-store.js';
import { at, fixtureEntries } from './fixtures.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ever-logs-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function seededProvider() {
  const store = new LocalJsonlLogStore({ dir });
  for (const e of fixtureEntries()) store.append(e);
  return { store, provider: createLogsProvider(store) };
}

describe('LogsProvider.query (FR-011/FR-012)', () => {
  it('filters compose; newest-first; [] for no matches (never throws)', async () => {
    const { provider } = seededProvider();
    const warnConsole = await provider.query({ level: 'warn', source: 'console' });
    expect(warnConsole).toHaveLength(1);
    expect(warnConsole[0]!.level).toBe('error');

    const all = await provider.query({});
    expect(all[0]!.timestamp).toBe(at(5));

    expect(await provider.query({ deployment: 'nope' })).toEqual([]);
    // The additive sync facet answers identically (the 048 sync request path).
    expect(provider.querySync({ level: 'warn', source: 'console' })).toHaveLength(1);
  });
});

describe('LogsProvider.tail (NFR-007, I6)', () => {
  it('yields the matching backlog then live appends, in APPEND order, then ends cleanly', async () => {
    const { store, provider } = seededProvider();
    const seen: LogEntry[] = [];
    const live: LogEntry = {
      requestId: 'req_9',
      route: '/live',
      tier: 'static',
      cacheHit: false,
      provenance: { model: '', version: '', seed: 0 },
      timestamp: at(7),
      level: 'error',
      source: 'console',
      message: 'live tail entry',
    };

    const iterable = provider.tail({ source: 'console' })[Symbol.asyncIterator]();
    // Backlog first (append order): at(0), at(4), at(5) are the console fixtures.
    seen.push((await iterable.next()).value as LogEntry);
    seen.push((await iterable.next()).value as LogEntry);
    seen.push((await iterable.next()).value as LogEntry);
    expect(seen.map((e) => e.timestamp)).toEqual([at(0), at(4), at(5)]);

    // A LIVE append wakes the pending next() — and a non-matching one is filtered out.
    const pending = iterable.next();
    store.append({ ...live, source: 'build', requestId: 'req_x' }); // filtered (source mismatch)
    store.append(live); // matches
    const fourth = await pending;
    expect(fourth.done).toBe(false);
    expect((fourth.value as LogEntry).requestId).toBe('req_9');

    // The consumer stops — the subscription ends cleanly (no leak; further appends unseen).
    await iterable.return!();
    store.append({ ...live, requestId: 'req_10', timestamp: at(8) });
    const after = await iterable.next();
    expect(after.done).toBe(true);
  });

  it('a for-await break releases the subscription (the clean-unsubscribe path)', async () => {
    const { store, provider } = seededProvider();
    let count = 0;
    for await (const _entry of provider.tail({})) {
      count += 1;
      if (count >= 2) break; // the consumer stops mid-backlog
    }
    expect(count).toBe(2);
    // The store keeps working and no zombie consumer observes this append.
    expect(
      store.append({
        requestId: 'post',
        route: '',
        tier: 'static',
        cacheHit: false,
        provenance: { model: '', version: '', seed: 0 },
        timestamp: at(9),
        level: 'info',
        source: 'runtime',
      }),
    ).toBe(true);
  });

  it('bounds a slow consumer drop-OLDEST (the documented back-pressure policy)', async () => {
    const store = new LocalJsonlLogStore({ dir });
    const provider = createLogsProvider(store, { tailBufferSize: 2 });
    const it2 = provider.tail({})[Symbol.asyncIterator]();
    // Producer runs ahead while the consumer never reads: 4 appends into a 2-bound buffer.
    for (let i = 0; i < 4; i += 1) {
      store.append({
        requestId: `r${i}`,
        route: '',
        tier: 'static',
        cacheHit: false,
        provenance: { model: '', version: '', seed: 0 },
        timestamp: at(i),
        level: 'info',
        source: 'runtime',
      });
    }
    const a = (await it2.next()).value as LogEntry;
    const b = (await it2.next()).value as LogEntry;
    expect([a.requestId, b.requestId]).toEqual(['r2', 'r3']); // oldest dropped, order kept
    await it2.return!();
  });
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

describe('the plugin build (FR-020/FR-026/FR-027 wiring)', () => {
  it('default-on: provides the provider under ever.logs + registers sink and /logs page', () => {
    const build = createLogsPlugin({ dir });
    expect(build.store).toBeDefined();
    expect(build.provider).toBeDefined();
    expect(build.plugin.name).toBe('@ever-zero/plugin-logs');
    expect(build.plugin.provides?.[0]?.ref).toBe(LogsProviderRef);

    const { reg, items } = recordingRegistrar();
    build.plugin.register?.(reg);
    expect(items.get(ObservabilityPoint.id)).toHaveLength(1);
    const surface = items.get(UiSurfacePoint.id) as UiSurfaceContribution[];
    expect(surface).toHaveLength(1);
    expect(surface[0]!.plugin).toBe('@ever-zero/plugin-logs');
    expect(surface[0]!.pages[0]!.route).toBe('/logs');
    expect(surface[0]!.pages[0]!.nav).toEqual({ group: 'Observability', label: 'Logs' });
  });

  it("explicit 'none' opts out: NO provider, NO sink — the page still registers and degrades", () => {
    const build = createLogsPlugin({ dir, exporterToken: 'none' });
    expect(build.store).toBeUndefined();
    expect(build.provider).toBeUndefined();
    expect(build.plugin.provides).toBeUndefined();
    const { reg, items } = recordingRegistrar();
    build.plugin.register?.(reg);
    expect(items.get(ObservabilityPoint.id)).toBeUndefined();
    expect(items.get(UiSurfacePoint.id)).toHaveLength(1); // /logs stays routed (honest empty state)
  });
});
