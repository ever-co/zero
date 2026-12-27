/**
 * END-TO-END SynthesisPipeline — the full offline pass + the plugin surface.
 *
 * The headline spec-028 contrast, asserted on one pipeline run:
 *   - VIABLE demand (the grounding data can answer it faithfully) → a GROUNDED route committed to
 *     the .ever/ route manifest (Acceptance Scenarios 4/6/7; FR-006/008/010).
 *   - UNVIABLE demand (the grounding data cannot back it) → a LOGGED CONTENT GAP, and NO route /
 *     NO thin page (Acceptance Scenario 5; FR-007/017).
 *
 * Every external is mocked: the grounding path is selective (it backs some intents, not others),
 * the eval harness + preview are injected mocks, and the .ever/ store is in-memory. No model, no
 * git, no network, no fs, no MCP (CON-001, NFR-006).
 */

import { describe, expect, it } from 'vitest';
import {
  createSynthesisPipeline,
  registerSynthesisLoop,
  synthesisLoopRegistration,
  synthesisLoopStage,
  SYNTHESIS_LOOP_STAGE_NAME,
} from '../src/pipeline.js';
import { LoopPoint } from '../src/seams.js';
import type { LoopStageRegistration } from '../src/seams.js';
import selfBuildingPlugin, {
  isContentGap,
  isRouteProposal,
} from '../src/index.js';
import { CommandPoint } from '@ever-zero/plugin';
import type { ExtensionPoint, Registrar } from '@ever-zero/plugin';
import { InMemoryEverStore } from '../src/store.js';
import {
  cluster,
  demandEvent,
  FIXED_NOW,
  makeSpool,
  mockEvals,
  mockPreview,
  selectiveGrounding,
} from './helpers.js';

/** A minimal fake Registrar that records every `.add` per extension-point id (no kernel). */
function fakeRegistrar(): Registrar & { added: Map<string, unknown[]> } {
  const added = new Map<string, unknown[]>();
  return {
    added,
    get<T>(point: ExtensionPoint<T>) {
      const bucket = added.get(point.id) ?? [];
      added.set(point.id, bucket);
      return { add: (item: T) => void bucket.push(item) };
    },
  };
}

describe('runSynthesis: viable demand → grounded route; unviable demand → content gap (FR-006/007/017)', () => {
  it('commits a route for the backed intent and logs a gap for the unbacked one — in ONE pass', async () => {
    const store = new InMemoryEverStore();
    // The grounding data backs "remote react jobs" but NOT "unicorn farms".
    const grounding = selectiveGrounding((q) => q.includes('react'), [{ id: 'job-1' }, { id: 'job-2' }]);

    const pipeline = createSynthesisPipeline({
      store,
      spool: makeSpool([
        // viable: many near-identical misses fold into one strong, multi-source cluster.
        demandEvent('remote react jobs', 'route-miss', '2026-06-01T09:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-02T10:00:00.000Z'),
        demandEvent('react jobs remote', 'search-no-result', '2026-06-03T11:00:00.000Z'),
        demandEvent('react developer jobs remote', 'route-miss', '2026-06-04T12:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-05T13:00:00.000Z'),
        demandEvent('react jobs remote', 'route-miss', '2026-06-06T08:00:00.000Z'),
        // unviable: real, organic demand the data cannot back.
        demandEvent('unicorn farms near me', 'route-miss', '2026-06-01T09:00:00.000Z'),
        demandEvent('unicorn farms list', 'search-no-result', '2026-06-02T10:00:00.000Z'),
        demandEvent('buy a unicorn farm', 'route-miss', '2026-06-03T11:00:00.000Z'),
        demandEvent('unicorn farms near me', 'route-miss', '2026-06-04T12:00:00.000Z'),
        demandEvent('unicorn farms list', 'route-miss', '2026-06-05T13:00:00.000Z'),
        demandEvent('unicorn farm directory', 'route-miss', '2026-06-06T08:00:00.000Z'),
      ]),
      grounding,
      evals: mockEvals({ faithfulness: 0.95 }), // high faithfulness when data IS present
      preview: mockPreview(),
      // Lower the clustering bar so the two intent families each coalesce; thresholds are deterministic.
      cluster: { threshold: 0.3 },
      now: FIXED_NOW,
    });

    const committed = await pipeline.runSynthesis();

    // VIABLE → exactly one grounded route committed, carrying its grounding-query provenance.
    expect(committed).toHaveLength(1);
    expect(committed[0]?.url).toBe('/remote-react-jobs');
    expect(committed[0]?.origin).toBe('synthesis');
    expect(committed[0]?.groundingQuery).toContain('react');

    const manifest = await store.readManifest();
    expect(manifest?.routes.map((r) => r.url)).toContain('/remote-react-jobs');
    // NO thin page for the unbacked intent: no unicorn route exists.
    expect(manifest?.routes.some((r) => r.url.includes('unicorn'))).toBe(false);

    // UNVIABLE → a logged content gap (never a route, never a page).
    const gaps = store.listGaps();
    expect(gaps.some((g) => g.intent.includes('unicorn'))).toBe(true);
    const unicornGap = gaps.find((g) => g.intent.includes('unicorn'));
    expect(unicornGap?.reason).toBe('no-backing-data');
    expect(unicornGap?.demand).toBeGreaterThan(0); // the real demand stays observable
  });

  it('a route whose data is too thin to clear the route bar degrades to a gap, not a thin page', async () => {
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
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
      evals: mockEvals({ faithfulness: 0.72 }), // >= floor 0.7, ground-check passes; < route bar 0.8
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      now: FIXED_NOW,
    });

    const committed = await pipeline.runSynthesis();
    expect(committed).toHaveLength(0); // nothing shipped
    // The gate degraded it to a content gap rather than shipping a thin page.
    const gaps = store.listGaps();
    expect(gaps.some((g) => g.reason === 'below-faithfulness-floor')).toBe(true);
    expect((await store.readManifest())?.routes ?? []).toHaveLength(0);
  });
});

describe('pipeline propose() persists the gap branch (FR-007 observability)', () => {
  it('an unviable check routed through pipeline.propose logs a content gap to the store', async () => {
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
      spool: makeSpool(),
      grounding: selectiveGrounding(() => false),
      evals: mockEvals({}),
      preview: mockPreview(),
      now: FIXED_NOW,
    });
    const result = await pipeline.propose({
      cluster: cluster({ candidateIntent: 'unbacked thing', weight: 7 }),
      canAnswerFaithfully: false,
    });
    expect(isContentGap(result)).toBe(true);
    expect(isRouteProposal(result)).toBe(false);
    expect(store.listGaps()).toHaveLength(1);
  });
});

describe('synthesisLoopStage: the REALIZED self-improvement loop-stage kernel point (creds-free)', () => {
  function backedPipelineDeps() {
    const store = new InMemoryEverStore();
    return {
      store,
      spool: makeSpool([
        demandEvent('remote react jobs', 'route-miss', '2026-06-01T09:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-02T10:00:00.000Z'),
        demandEvent('react jobs remote', 'search-no-result', '2026-06-03T11:00:00.000Z'),
        demandEvent('react developer jobs remote', 'route-miss', '2026-06-04T12:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-05T13:00:00.000Z'),
        demandEvent('react jobs remote', 'route-miss', '2026-06-06T08:00:00.000Z'),
      ]),
      grounding: selectiveGrounding((q) => q.includes('react'), [{ id: 'job-1' }, { id: 'job-2' }]),
      evals: mockEvals({ faithfulness: 0.95 }),
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      now: FIXED_NOW,
    } as const;
  }

  it('exposes a named stage whose run() drives one offline turn and commits the route', async () => {
    const deps = backedPipelineDeps();
    const stage = synthesisLoopStage(deps);
    expect(stage.name).toBe(SYNTHESIS_LOOP_STAGE_NAME);

    const committed = await stage.run();
    expect(committed).toHaveLength(1);
    expect(committed[0]?.url).toBe('/remote-react-jobs');
    expect(committed[0]?.origin).toBe('synthesis');
    expect((await deps.store.readManifest())?.routes.map((r) => r.url)).toContain('/remote-react-jobs');
  });

  it('run() is idempotent — a drained spool yields no new commits on the second turn', async () => {
    const deps = backedPipelineDeps();
    const stage = synthesisLoopStage(deps);
    const first = await stage.run();
    expect(first).toHaveLength(1);
    // the spool was drained by the first turn; a second turn finds nothing new → no commits.
    const second = await stage.run();
    expect(second).toHaveLength(0);
    // the committed route is still present exactly once (no duplicate).
    const urls = (await deps.store.readManifest())?.routes.map((r) => r.url) ?? [];
    expect(urls.filter((u) => u === '/remote-react-jobs')).toHaveLength(1);
  });

  it('accepts a pre-built pipeline and a custom stage name (single source of truth)', async () => {
    const deps = backedPipelineDeps();
    const pipeline = createSynthesisPipeline(deps);
    const stage = synthesisLoopStage(pipeline, 'custom:stage');
    expect(stage.name).toBe('custom:stage');
    const committed = await stage.run();
    expect(committed).toHaveLength(1);
  });

  it('the DEFERRED registration drives one turn from deps injected at schedule time', async () => {
    // synthesisLoopRegistration binds deps in run(deps) (schedule time), not at build time — the
    // shape the kernel LoopPoint accumulates so the stage can register before the seams resolve.
    const deps = backedPipelineDeps();
    const registration = synthesisLoopRegistration();
    expect(registration.name).toBe(SYNTHESIS_LOOP_STAGE_NAME);

    const committed = await registration.run(deps);
    expect(committed).toHaveLength(1);
    expect(committed[0]?.url).toBe('/remote-react-jobs');
    expect((await deps.store.readManifest())?.routes.map((r) => r.url)).toContain('/remote-react-jobs');
  });

  it('the deferred registration validates the injected context (a clear error, not a blind cast)', async () => {
    const registration = synthesisLoopRegistration();
    // The scheduler wiring a malformed context (missing the mandatory seams) gets a clear error.
    await expect(registration.run({})).rejects.toThrow(/missing required injected seam/);
  });

  it('registerSynthesisLoop adds the stage onto the kernel LoopPoint so it actually schedules', async () => {
    const reg = fakeRegistrar();
    registerSynthesisLoop(reg);
    const stages = (reg.added.get(LoopPoint.id) ?? []) as LoopStageRegistration[];
    expect(stages).toHaveLength(1);
    expect(stages[0]?.name).toBe(SYNTHESIS_LOOP_STAGE_NAME);
    // the registered stage is the REAL pass: a scheduler calling run(deps) commits the route.
    const committed = await stages[0]!.run(backedPipelineDeps());
    expect(committed.map((e) => e.url)).toContain('/remote-react-jobs');
  });
});

describe('plugin surface: contributes the offline pass as the `0 synthesize` command', () => {
  it('exposes the expected plugin name', () => {
    expect(selfBuildingPlugin.name).toBe('@ever-zero/plugin-self-building');
  });

  it('register(reg) adds exactly one command contribution on CommandPoint (accumulating)', () => {
    const reg = fakeRegistrar();
    selfBuildingPlugin.register?.(reg);
    const commands = reg.added.get(CommandPoint.id) ?? [];
    expect(commands).toHaveLength(1);
    expect((commands[0] as { name: string }).name).toBe('synthesize');
  });

  it('register(reg) ALSO registers the synthesis loop stage on the kernel LoopPoint (013, §8.1)', async () => {
    const reg = fakeRegistrar();
    selfBuildingPlugin.register?.(reg);
    const stages = (reg.added.get(LoopPoint.id) ?? []) as LoopStageRegistration[];
    expect(stages).toHaveLength(1);
    expect(stages[0]?.name).toBe(SYNTHESIS_LOOP_STAGE_NAME);
    // it is the same offline pass: the kernel scheduling a turn commits the route (creds-free).
    const store = new InMemoryEverStore();
    const committed = await stages[0]!.run({
      store,
      spool: makeSpool([
        demandEvent('remote react jobs', 'route-miss', '2026-06-01T09:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-02T10:00:00.000Z'),
        demandEvent('react jobs remote', 'search-no-result', '2026-06-03T11:00:00.000Z'),
        demandEvent('react developer jobs remote', 'route-miss', '2026-06-04T12:00:00.000Z'),
        demandEvent('remote react jobs', 'route-miss', '2026-06-05T13:00:00.000Z'),
        demandEvent('react jobs remote', 'route-miss', '2026-06-06T08:00:00.000Z'),
      ]),
      grounding: selectiveGrounding((q) => q.includes('react'), [{ id: 'job-1' }, { id: 'job-2' }]),
      evals: mockEvals({ faithfulness: 0.95 }),
      preview: mockPreview(),
      cluster: { threshold: 0.3 },
      now: FIXED_NOW,
    });
    expect(committed.map((e) => e.url)).toContain('/remote-react-jobs');
  });
});
