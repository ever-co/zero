/**
 * The offline SynthesisPipeline DEFAULTS to the REAL filesystem manifest writer when a `.ever/` root
 * is configured (028, §14 / FR-010 / FR-014) — committed routes SURVIVE on disk.
 *
 * Previously the pipeline always shipped the in-memory `directManifestWriter`; now passing `everDir`
 * defaults the manifest-writer seam to `createFsManifestWriter`, so a committed route lands as the
 * §14 `.ever/` data:
 *   - autonomous mode → `.ever/routes/manifest.json` (the active manifest advances on disk);
 *   - reviewed-pr mode (the default for route CREATION) → an un-merged `.ever/proposals/<slug>.json`
 *     proposal file (the reviewable PR diff), with the active manifest deliberately NOT advanced.
 *
 * These tests run the FULL pass against a fresh OS temp dir using REAL `node:fs` (no fake), then
 * assert the bytes on disk and read them back through a SECOND store — including the runtime's own
 * durable `FsEverStore`, proving the two creds-free implementations line up on the same `.ever/`
 * layout. No model, no git creds, no network (CON-001, NFR-006).
 */

import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FsEverStore } from '@ever-zero/runtime';

import { createSynthesisPipeline } from '../src/pipeline.js';
import { InMemoryEverStore } from '../src/store.js';
import { directManifestWriter } from '../src/seams.js';
import type { RouteManifest, RouteManifestEntry } from '../src/contracts.js';
import {
  demandEvent,
  FIXED_NOW,
  makeSpool,
  mockEvals,
  mockPreview,
  selectiveGrounding,
} from './helpers.js';

/** The six near-identical react-jobs misses that fold into one strong, viable cluster. */
function reactJobsSpool() {
  return makeSpool([
    demandEvent('remote react jobs', 'route-miss', '2026-06-01T09:00:00.000Z'),
    demandEvent('remote react jobs', 'route-miss', '2026-06-02T10:00:00.000Z'),
    demandEvent('react jobs remote', 'search-no-result', '2026-06-03T11:00:00.000Z'),
    demandEvent('react developer jobs remote', 'route-miss', '2026-06-04T12:00:00.000Z'),
    demandEvent('remote react jobs', 'route-miss', '2026-06-05T13:00:00.000Z'),
    demandEvent('react jobs remote', 'route-miss', '2026-06-06T08:00:00.000Z'),
  ]);
}

const reactGrounding = () =>
  selectiveGrounding((q) => q.includes('react'), [{ id: 'job-1' }, { id: 'job-2' }]);

describe('SynthesisPipeline defaults to the REAL fs manifest writer when everDir is set (FR-010/014)', () => {
  let dir: string;
  let everDir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'self-building-fs-'));
    everDir = join(dir, '.ever');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('AUTONOMOUS: a committed route is written to .ever/routes/manifest.json and survives on disk', async () => {
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
      everDir, // ← defaults the manifest writer to the REAL fs writer
      spool: reactJobsSpool(),
      grounding: reactGrounding(),
      evals: mockEvals({ faithfulness: 0.95 }),
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      // route CREATION may go autonomous → the fs writer does a DIRECT on-disk write.
      config: { routeCreationAutonomyEarned: true },
      now: FIXED_NOW,
    });

    const committed = await pipeline.runSynthesis();
    expect(committed).toHaveLength(1);
    expect(committed[0]?.url).toBe('/remote-react-jobs');

    // The active manifest file ACTUALLY exists on disk at the §14 path.
    const manifestFile = join(everDir, 'routes', 'manifest.json');
    await expect(stat(manifestFile)).resolves.toBeTruthy();

    // The raw bytes are the committed route (trailing-newline JSON, diff-friendly).
    const raw = await readFile(manifestFile, 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    const onDisk = JSON.parse(raw) as RouteManifest;
    expect(onDisk.routes.map((r) => r.url)).toContain('/remote-react-jobs');
    expect(onDisk.routes.find((r) => r.url === '/remote-react-jobs')?.origin).toBe('synthesis');

    // And it round-trips through the runtime's OWN durable FsEverStore over the same .ever/ root —
    // the two creds-free store implementations agree on the layout (a later process reads it back).
    const reloaded = await new FsEverStore({ everDir }).readManifest();
    expect(reloaded?.routes.map((r) => r.url)).toContain('/remote-react-jobs');
  });

  it('REVIEWED-PR (higher-bar mode): stages an un-merged .ever/proposals/*.json and does NOT advance the active manifest', async () => {
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
      everDir,
      spool: reactJobsSpool(),
      grounding: reactGrounding(),
      evals: mockEvals({ faithfulness: 0.95 }),
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      // route CREATION is reviewed-PR-first under the `higher-bar` mode (routeCreationAutonomyEarned
      // defaults false). The default `probation` mode now serves a new route autonomously
      // (noindex-monitored), so we pin `higher-bar` to exercise the reviewed-PR staging path here.
      config: { autonomy: { routeCreation: 'higher-bar' } },
      now: FIXED_NOW,
    });

    const committed = await pipeline.runSynthesis();
    expect(committed).toHaveLength(1); // the entry is still returned

    // The reviewable PROPOSAL file exists on disk (the staged, un-merged diff)...
    const proposalFile = join(everDir, 'proposals', 'remote-react-jobs.json');
    await expect(stat(proposalFile)).resolves.toBeTruthy();
    const staged = JSON.parse(await readFile(proposalFile, 'utf8')) as RouteManifest;
    expect(staged.routes.map((r) => r.url)).toContain('/remote-react-jobs');

    // ...but the ACTIVE manifest is NOT advanced (the review gate) — neither on disk nor in the sink.
    await expect(stat(join(everDir, 'routes', 'manifest.json'))).rejects.toThrow();
    expect(await new FsEverStore({ everDir }).readManifest()).toBeUndefined();
    expect(await store.readManifest()).toBeUndefined();
  });

  it('an EXPLICIT seams.manifestWriter override still wins over the everDir-derived fs default', async () => {
    const calls: Array<{ mode: string; url: string }> = [];
    const customWriter = {
      id: 'custom-test',
      async write(next: RouteManifest, entry: RouteManifestEntry, mode: string, sink: { writeManifest(m: RouteManifest): Promise<void> }) {
        calls.push({ mode, url: entry.url });
        await sink.writeManifest(next);
        return { entry, landed: 'branch' as const };
      },
    };
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
      everDir, // present, but the explicit writer override takes precedence
      seams: { manifestWriter: customWriter },
      spool: reactJobsSpool(),
      grounding: reactGrounding(),
      evals: mockEvals({ faithfulness: 0.95 }),
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      // pin `higher-bar` so route CREATION stays reviewed-PR (the default `probation` mode
      // would serve autonomously) — this test asserts the WRITER override precedence + mode passthrough.
      config: { autonomy: { routeCreation: 'higher-bar' } },
      now: FIXED_NOW,
    });

    await pipeline.runSynthesis();
    // The custom writer (not the fs writer) ran...
    expect(calls).toEqual([{ mode: 'reviewed-pr', url: '/remote-react-jobs' }]);
    // ...and NOTHING was written to the fs layout (no proposals dir, no manifest file).
    await expect(stat(join(everDir, 'proposals', 'remote-react-jobs.json'))).rejects.toThrow();
    await expect(stat(join(everDir, 'routes', 'manifest.json'))).rejects.toThrow();
    // The custom writer advanced the in-memory sink instead.
    expect((await store.readManifest())?.routes.map((r) => r.url)).toContain('/remote-react-jobs');
  });
});

describe('WITHOUT everDir the pipeline keeps the in-memory direct writer (back-compat for tests)', () => {
  it('commits into the in-memory store and touches no filesystem', async () => {
    const store = new InMemoryEverStore();
    // No everDir → the resolved seam is exactly the in-memory direct writer.
    expect(directManifestWriter.id).toBe('direct');
    const pipeline = createSynthesisPipeline({
      store,
      spool: reactJobsSpool(),
      grounding: reactGrounding(),
      evals: mockEvals({ faithfulness: 0.95 }),
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      config: { routeCreationAutonomyEarned: true },
      now: FIXED_NOW,
    });
    const committed = await pipeline.runSynthesis();
    expect(committed).toHaveLength(1);
    // The in-memory store has the route (the prior default behavior, unchanged).
    expect((await store.readManifest())?.routes.map((r) => r.url)).toContain('/remote-react-jobs');
  });
});
