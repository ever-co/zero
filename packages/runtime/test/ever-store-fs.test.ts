/**
 * The DURABLE filesystem-backed `.ever/` store (028, §14 / FR-014) — REAL on-disk round-trips.
 *
 * These tests use the REAL `node:fs` (no injected fake) against a fresh OS temp dir, then assert the
 * data ACTUALLY SURVIVES on disk: a SECOND `FsEverStore` constructed over the same `.ever/` root —
 * standing in for a later process / offline turn — reads back exactly what the first one wrote, and
 * the raw bytes on disk are the §14 layout (manifest at `.ever/routes/manifest.json`, ledger at
 * `.ever/demand/ledger.json`, gaps appended JSON-lines at `.ever/gaps/gaps.jsonl`). No DB, no git
 * creds, no network — only the local filesystem (CON-001, NFR-006).
 *
 * The in-memory default is also covered so both shipped implementations are exercised against the
 * same `EverStore` contract.
 */

import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FsEverStore, InMemoryEverStore } from '../src/index.js';
import type {
  EverStore,
  ContentGap,
  DemandLedger,
  SelfBuildingRouteManifest as RouteManifest,
} from '../src/index.js';

function manifest(version: string, urls: string[]): RouteManifest {
  return {
    version,
    routes: urls.map((url) => ({
      url,
      intent: url.slice(1).replace(/-/g, ' '),
      groundingQuery: url.slice(1).replace(/-/g, ' '),
      layout: { kit: 'html', islands: ['directory-index'] },
      origin: 'synthesis',
      status: 'active',
      indexing: 'noindex',
    })),
  };
}

function ledger(version: string, intent: string, count: number): DemandLedger {
  return {
    version,
    entries: [
      { intent, signal: 'route-miss', count, lastSeen: '2026-06-08T00:00:00.000Z', exemplars: ['a'] },
    ],
  };
}

const gap = (intent: string, demand: number): ContentGap => ({
  intent,
  demand,
  reason: 'no-backing-data',
  exemplars: [`${intent}-exemplar`],
});

describe('FsEverStore — durable, creds-free .ever/ store (REAL filesystem round-trip)', () => {
  let dir: string;
  let everDir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ever-store-fs-'));
    everDir = join(dir, '.ever');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes the manifest to disk and a SECOND store over the same .ever/ reads it back', async () => {
    const writer = new FsEverStore({ everDir });
    const written = manifest('v1', ['/remote-react-jobs']);
    await writer.writeManifest(written);

    // The file actually exists on disk at the §14 path.
    const manifestFile = join(everDir, 'routes', 'manifest.json');
    await expect(stat(manifestFile)).resolves.toBeTruthy();

    // A brand-new store instance (a later process/turn) reads the SAME data back — it survived.
    const reader = new FsEverStore({ everDir });
    const roundTripped = await reader.readManifest();
    expect(roundTripped).toEqual(written);
    expect(roundTripped?.routes[0]?.url).toBe('/remote-react-jobs');

    // The raw bytes are pretty-printed, trailing-newline JSON (diff-friendly).
    const raw = await readFile(manifestFile, 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    expect(JSON.parse(raw)).toEqual(written);
    expect(raw).toContain('\n  "version"'); // 2-space indentation
  });

  it('round-trips the demand ledger through disk', async () => {
    const writer = new FsEverStore({ everDir });
    const written = ledger('1', 'remote react jobs', 6);
    await writer.writeLedger(written);

    const ledgerFile = join(everDir, 'demand', 'ledger.json');
    await expect(stat(ledgerFile)).resolves.toBeTruthy();

    const reader = new FsEverStore({ everDir });
    expect(await reader.readLedger()).toEqual(written);
  });

  it('appends gaps as JSON-lines that survive on disk and accumulate (append-only)', async () => {
    const writer = new FsEverStore({ everDir });
    await writer.appendGap(gap('unicorn farms', 7));
    await writer.appendGap(gap('dragon stables', 3));

    const gapsFile = join(everDir, 'gaps', 'gaps.jsonl');
    const raw = await readFile(gapsFile, 'utf8');
    // Exactly two non-empty JSON-lines, one object per line.
    const lines = raw.split('\n').filter((l) => l.trim().length > 0);
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] as string).intent).toBe('unicorn farms');
    expect(JSON.parse(lines[1] as string).intent).toBe('dragon stables');

    // A second store reads the durable gap log back, in order.
    const reader = new FsEverStore({ everDir });
    const gaps = await reader.listGaps();
    expect(gaps.map((g) => g.intent)).toEqual(['unicorn farms', 'dragon stables']);
    expect(gaps[0]?.demand).toBe(7);

    // Appending again from a THIRD store keeps the prior lines (append-only, never rewrites).
    const appender = new FsEverStore({ everDir });
    await appender.appendGap(gap('phoenix nests', 1));
    expect((await new FsEverStore({ everDir }).listGaps()).map((g) => g.intent)).toEqual([
      'unicorn farms',
      'dragon stables',
      'phoenix nests',
    ]);
  });

  it('reads undefined for a not-yet-written manifest/ledger and [] for an empty gap log', async () => {
    const store = new FsEverStore({ everDir });
    expect(await store.readManifest()).toBeUndefined();
    expect(await store.readLedger()).toBeUndefined();
    expect(await store.listGaps()).toEqual([]);
  });

  it('a later write REPLACES the manifest on disk (the committed state advances)', async () => {
    const store = new FsEverStore({ everDir });
    await store.writeManifest(manifest('v1', ['/a']));
    await store.writeManifest(manifest('v2', ['/a', '/b']));
    const reloaded = await new FsEverStore({ everDir }).readManifest();
    expect(reloaded?.version).toBe('v2');
    expect(reloaded?.routes.map((r) => r.url)).toEqual(['/a', '/b']);
  });

  it('honors custom layout paths within the .ever/ root', async () => {
    const store = new FsEverStore({
      everDir,
      manifestPath: 'manifest.json',
      ledgerPath: 'ledger.json',
      gapsPath: 'gaps.jsonl',
    });
    await store.writeManifest(manifest('v1', ['/x']));
    await store.appendGap(gap('y', 2));
    await expect(stat(join(everDir, 'manifest.json'))).resolves.toBeTruthy();
    await expect(stat(join(everDir, 'gaps.jsonl'))).resolves.toBeTruthy();
    expect((await new FsEverStore({ everDir, manifestPath: 'manifest.json' }).readManifest())?.routes[0]?.url).toBe('/x');
  });

  it('rejects an empty everDir (a misconfigured store fails loudly, not silently)', () => {
    expect(() => new FsEverStore({ everDir: '' })).toThrow(/everDir/);
  });
});

describe('InMemoryEverStore — the in-process default (same EverStore contract)', () => {
  it('holds the manifest, ledger, and an append-only gap log in process', async () => {
    const store: EverStore = new InMemoryEverStore();
    expect(await store.readManifest()).toBeUndefined();
    await store.writeManifest(manifest('v1', ['/a']));
    expect((await store.readManifest())?.routes[0]?.url).toBe('/a');
    await store.writeLedger(ledger('1', 'a', 3));
    expect((await store.readLedger())?.entries[0]?.count).toBe(3);
    await store.appendGap(gap('g', 1));
    expect((store as InMemoryEverStore).listGaps()).toHaveLength(1);
  });

  it('does NOT persist across instances (this is the non-durable default; FsEverStore is durable)', async () => {
    const a = new InMemoryEverStore();
    await a.writeManifest(manifest('v1', ['/a']));
    // A fresh in-memory store shares no state — the contrast that motivates FsEverStore.
    expect(await new InMemoryEverStore().readManifest()).toBeUndefined();
  });
});
