/**
 * END-TO-END SynthesisPipeline over the DURABLE FsEverStore — the offline pass's committed `.ever/`
 * DATA (demand ledger + route manifest + content-gap log) really lands on disk and round-trips across
 * a process boundary (028, §14 / FR-003 / FR-007 / FR-010 / FR-014; NFR-006).
 *
 * WHY THIS EXISTS (audited gap): `pipeline-e2e.test.ts` runs the full `runSynthesis()` chain
 * (rollup → cluster → ground-check → propose/gap → gate → commit) but over the in-memory
 * `InMemoryEverStore` — so the store side of the chain (ledger read/accumulate/write, gap append,
 * manifest commit) is never proven to actually persist. `pipeline-fs-writer.test.ts` exercises the fs
 * MANIFEST WRITER, but still passes an `InMemoryEverStore` as the pipeline's `store`, so the demand
 * ledger and the gap log are never written to or read back from disk. Here the pipeline's `store` IS
 * the runtime's durable {@link FsEverStore} backed by REAL `node:fs` under a fresh OS temp dir, and we
 * assert the bytes on disk AND read them back through a SECOND, independent `FsEverStore` — the "later
 * process" reads what this one committed.
 *
 * The spool is a real in-memory fixture the rollup drains; the grounding/eval/preview seams are the
 * injected mocks (CON-001 externals — there is intentionally no model, no git, no network). Everything
 * the framework OWNS (the rollup fold, the cluster join, the propose/gap guardrail, the gate, and the
 * `.ever/` store) runs for real, on disk.
 */

import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FsEverStore } from '@ever-zero/runtime';

import { createSynthesisPipeline } from '../src/pipeline.js';
import type { DemandLedger, RouteManifest } from '../src/contracts.js';
import {
  demandEvent,
  FIXED_NOW,
  makeSpool,
  mockEvals,
  mockPreview,
  selectiveGrounding,
} from './helpers.js';

/**
 * A spool carrying TWO organic intent families:
 *   - VIABLE: six near-identical "remote react jobs" misses (the grounding data backs "react").
 *   - UNVIABLE: six "unicorn farm" misses (real demand the data cannot back → a logged gap).
 * The two families each coalesce into one cluster under a lowered (deterministic) clustering bar.
 */
function mixedDemandSpool() {
  return makeSpool([
    demandEvent('remote react jobs', 'route-miss', '2026-06-01T09:00:00.000Z'),
    demandEvent('remote react jobs', 'route-miss', '2026-06-02T10:00:00.000Z'),
    demandEvent('react jobs remote', 'search-no-result', '2026-06-03T11:00:00.000Z'),
    demandEvent('react developer jobs remote', 'route-miss', '2026-06-04T12:00:00.000Z'),
    demandEvent('remote react jobs', 'route-miss', '2026-06-05T13:00:00.000Z'),
    demandEvent('react jobs remote', 'route-miss', '2026-06-06T08:00:00.000Z'),
    demandEvent('unicorn farms near me', 'route-miss', '2026-06-01T09:00:00.000Z'),
    demandEvent('unicorn farms list', 'search-no-result', '2026-06-02T10:00:00.000Z'),
    demandEvent('buy a unicorn farm', 'route-miss', '2026-06-03T11:00:00.000Z'),
    demandEvent('unicorn farms near me', 'route-miss', '2026-06-04T12:00:00.000Z'),
    demandEvent('unicorn farms list', 'route-miss', '2026-06-05T13:00:00.000Z'),
    demandEvent('unicorn farm directory', 'route-miss', '2026-06-06T08:00:00.000Z'),
  ]);
}

const reactGrounding = () =>
  selectiveGrounding((q) => q.includes('react'), [{ id: 'job-1' }, { id: 'job-2' }]);

describe('runSynthesis over the durable FsEverStore: ledger + manifest + gaps round-trip on disk (FR-003/007/010/014)', () => {
  let dir: string;
  let everDir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'self-building-fs-store-'));
    everDir = join(dir, '.ever');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('commits the demand ledger, the grounded route, and the unbacked gap to .ever/ — and a FRESH store reads them all back', async () => {
    // The pipeline's STORE is the runtime's durable fs store (real node:fs), AND `everDir` defaults
    // the manifest-writer seam to the fs writer. route CREATION goes autonomous so the manifest is
    // advanced on disk (reviewed-pr is covered separately in pipeline-fs-writer.test.ts).
    const store = new FsEverStore({ everDir });
    const pipeline = createSynthesisPipeline({
      store,
      everDir,
      spool: mixedDemandSpool(),
      grounding: reactGrounding(),
      evals: mockEvals({ faithfulness: 0.95 }),
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      config: { routeCreationAutonomyEarned: true },
      now: FIXED_NOW,
    });

    const committed = await pipeline.runSynthesis();

    // VIABLE → exactly one grounded route committed.
    expect(committed).toHaveLength(1);
    expect(committed[0]?.url).toBe('/remote-react-jobs');
    expect(committed[0]?.origin).toBe('synthesis');

    // (1) The DEMAND LEDGER was written to .ever/demand/ledger.json by pipeline.rollup() → store.writeLedger.
    const ledgerFile = join(everDir, 'demand', 'ledger.json');
    await expect(stat(ledgerFile)).resolves.toBeTruthy();
    const ledgerRaw = await readFile(ledgerFile, 'utf8');
    expect(ledgerRaw.endsWith('\n')).toBe(true); // trailing-newline, diff-friendly
    const onDiskLedger = JSON.parse(ledgerRaw) as DemandLedger;
    // Both intent families folded into counted entries; the strongest react miss counts 3.
    const reactEntry = onDiskLedger.entries.find((e) => e.intent === 'remote react jobs' && e.signal === 'route-miss');
    expect(reactEntry?.count).toBe(3);
    expect(onDiskLedger.entries.some((e) => e.intent.includes('unicorn'))).toBe(true);

    // (2) The ROUTE MANIFEST was written to .ever/routes/manifest.json (autonomous on-disk write).
    const manifestFile = join(everDir, 'routes', 'manifest.json');
    await expect(stat(manifestFile)).resolves.toBeTruthy();
    const onDiskManifest = JSON.parse(await readFile(manifestFile, 'utf8')) as RouteManifest;
    expect(onDiskManifest.routes.map((r) => r.url)).toContain('/remote-react-jobs');
    // NO thin page for the unbacked intent — no unicorn route on disk (the anti-thin-content invariant).
    expect(onDiskManifest.routes.some((r) => r.url.includes('unicorn'))).toBe(false);

    // (3) The unbacked demand was APPENDED to the gap log at .ever/gaps/gaps.jsonl (JSON-lines).
    const gapsFile = join(everDir, 'gaps', 'gaps.jsonl');
    await expect(stat(gapsFile)).resolves.toBeTruthy();

    // A SECOND, independent FsEverStore over the SAME .ever/ root reads EVERYTHING back — the "later
    // process" sees exactly what this pass committed (genuine durability, FR-014).
    const reloaded = new FsEverStore({ everDir });
    expect((await reloaded.readManifest())?.routes.map((r) => r.url)).toContain('/remote-react-jobs');
    const reloadedLedger = await reloaded.readLedger();
    expect(reloadedLedger?.entries.find((e) => e.intent === 'remote react jobs')?.count).toBe(3);
    const reloadedGaps = await reloaded.listGaps();
    expect(reloadedGaps.some((g) => g.intent.includes('unicorn') && g.reason === 'no-backing-data')).toBe(true);
    // The gap carries the real, observable demand weight (never silently dropped).
    expect(reloadedGaps.find((g) => g.intent.includes('unicorn'))?.demand).toBeGreaterThan(0);
  });

  it('a below-bar route degrades to a gap on disk — never a thin page in the on-disk manifest (FR-017)', async () => {
    const store = new FsEverStore({ everDir });
    const pipeline = createSynthesisPipeline({
      store,
      everDir,
      // data EXISTS for everything, but the judge scores it just under the route-creation bar.
      grounding: selectiveGrounding(() => true, [{ id: 'sparse' }]),
      spool: makeSpool([
        demandEvent('niche topic', 'route-miss', '2026-06-01T09:00:00.000Z'),
        demandEvent('niche subject', 'route-miss', '2026-06-02T10:00:00.000Z'),
        demandEvent('niche area', 'search-no-result', '2026-06-03T11:00:00.000Z'),
        demandEvent('niche topic', 'route-miss', '2026-06-04T12:00:00.000Z'),
        demandEvent('niche subject', 'route-miss', '2026-06-05T13:00:00.000Z'),
        demandEvent('niche area', 'route-miss', '2026-06-06T08:00:00.000Z'),
      ]),
      evals: mockEvals({ faithfulness: 0.72 }), // >= floor 0.7 (ground-check passes); < route bar 0.8
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      config: { routeCreationAutonomyEarned: true },
      now: FIXED_NOW,
    });

    const committed = await pipeline.runSynthesis();
    expect(committed).toHaveLength(0); // nothing shipped

    // No manifest was ever written (no route cleared the bar) → the file is absent on disk.
    await expect(stat(join(everDir, 'routes', 'manifest.json'))).rejects.toThrow();
    // The gate degraded the below-bar candidate to a content gap, persisted on disk.
    const reloaded = new FsEverStore({ everDir });
    expect(await reloaded.readManifest()).toBeUndefined();
    const gaps = await reloaded.listGaps();
    expect(gaps.some((g) => g.reason === 'below-faithfulness-floor')).toBe(true);
  });

  it('accumulates demand ACROSS rollups on disk — the second pass reads the prior committed ledger from disk and folds onto it (FR-003)', async () => {
    // First pass: harvest three "remote react jobs" misses, run the full chain, commit to disk.
    const store = new FsEverStore({ everDir });
    const pipeline = createSynthesisPipeline({
      store,
      everDir,
      spool: makeSpool([
        demandEvent('remote react jobs', 'route-miss', '2026-06-01T09:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-02T10:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-03T11:00:00.000Z'),
      ]),
      grounding: reactGrounding(),
      evals: mockEvals({ faithfulness: 0.95 }),
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      config: { routeCreationAutonomyEarned: true },
      now: FIXED_NOW,
    });
    await pipeline.runSynthesis();

    // The committed ledger on disk counts the three misses.
    const firstLedger = await new FsEverStore({ everDir }).readLedger();
    expect(firstLedger?.entries.find((e) => e.intent === 'remote react jobs')?.count).toBe(3);

    // Second pass: a BRAND-NEW pipeline + a fresh spool with two MORE misses of the same intent.
    // pipeline.rollup() must read the PRIOR committed ledger BACK FROM DISK and accumulate onto it.
    const store2 = new FsEverStore({ everDir });
    const pipeline2 = createSynthesisPipeline({
      store: store2,
      everDir,
      spool: makeSpool([
        demandEvent('remote react jobs', 'route-miss', '2026-06-07T09:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-08T10:00:00.000Z'),
      ]),
      grounding: reactGrounding(),
      evals: mockEvals({ faithfulness: 0.95 }),
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      config: { routeCreationAutonomyEarned: true },
      now: FIXED_NOW,
    });
    const ledger2 = await pipeline2.rollup();

    // 3 (persisted) + 2 (new) = 5 — the count accumulated ACROSS the process-boundary-on-disk ledger.
    expect(ledger2.entries.find((e) => e.intent === 'remote react jobs')?.count).toBe(5);
    // And the accumulated total is what is now committed on disk (a third store reads 5 back).
    const reloaded = await new FsEverStore({ everDir }).readLedger();
    expect(reloaded?.entries.find((e) => e.intent === 'remote react jobs')?.count).toBe(5);
  });
});
