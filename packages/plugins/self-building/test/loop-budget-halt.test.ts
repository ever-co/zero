/**
 * @ever-zero/plugin-self-building — an autonomous synthesis run is HALTED by a budget ceiling (017 FR-017).
 *
 * The offline synthesis loop (`pipeline.runSynthesis`, the loop `0 synthesize` / the kernel loop-stage
 * drives) processes demand clusters and commits admitted routes. Before the FR-017 fix its ONLY bounds
 * were the faithfulness bars + review mode — NOTHING capped the tool-call / file-touch spend, so a
 * runaway run (many viable clusters) could commit an unbounded number of routes in one pass.
 *
 * These tests seed SEVERAL independent, viable clusters (each individually admittable) so an unbounded
 * run would commit them ALL, then assert that with a `loopBudget` ceiling the run STOPS early — the
 * SAME way a trajectory eval case fails its budget gate, judged through the SHARED `@ever-zero/core`
 * evaluator. Creds-free: pure in-memory seams, no model, no network, no fs (CON-001, NFR-006).
 */

import { describe, expect, it } from 'vitest';
import { createSynthesisPipeline } from '../src/pipeline.js';
import type { SynthesisLoopHalt } from '../src/index.js';
import { InMemoryEverStore } from '../src/store.js';
import {
  FIXED_NOW,
  makeSpool,
  demandEvent,
  mockEvals,
  mockPreview,
  selectiveGrounding,
} from './helpers.js';
import type { DemandEvent } from '../src/contracts.js';

/**
 * Seed N independent, viable intent FAMILIES — each a small burst of near-identical misses from
 * DISTINCT recency windows + distinct exemplars, so each coalesces into its own multi-source cluster
 * that clears the anomaly gate AND the route-creation bar. An unbounded run commits one route per
 * family; a budgeted run commits fewer.
 */
function seedFamilies(n: number): DemandEvent[] {
  const events: DemandEvent[] = [];
  const day = (i: number) => `2026-06-${String((i % 27) + 1).padStart(2, '0')}T09:00:00.000Z`;
  // Each family gets a LEXICALLY DISTINCT vocabulary (no shared tokens across families) so the
  // families never coalesce into one cluster nor read as near-duplicates — each is its OWN viable
  // cluster, so an unbounded run commits one route per family (the runaway the ceiling must bound).
  const vocab: Array<[string, string]> = [
    ['plumbing', 'faucet'],
    ['astronomy', 'telescope'],
    ['baking', 'sourdough'],
    ['cycling', 'peloton'],
    ['gardening', 'perennial'],
    ['welding', 'tungsten'],
  ];
  for (let f = 0; f < n; f += 1) {
    const [a, b] = vocab[f % vocab.length]!;
    const stem = `${a} ${b}`;
    // Six misses across distinct windows → a strong, organic, multi-source cluster for THIS family.
    // All three intents share the two-token stem (jaccard 0.5 > 0.3) so they coalesce into ONE
    // cluster of weight 6 with three distinct exemplars — well over minDemand (5) + minDistinct (3).
    events.push(demandEvent(`${stem} tips`, 'route-miss', day(f * 2)));
    events.push(demandEvent(`${stem} guide`, 'route-miss', day(f * 2 + 3)));
    events.push(demandEvent(`${stem} help`, 'search-no-result', day(f * 2 + 6)));
    events.push(demandEvent(`${stem} tips`, 'route-miss', day(f * 2 + 9)));
    events.push(demandEvent(`${stem} guide`, 'route-miss', day(f * 2 + 12)));
    events.push(demandEvent(`${stem} help`, 'route-miss', day(f * 2 + 15)));
  }
  return events;
}

function buildPipeline(opts: {
  families: number;
  loopBudget?: { toolCallCeiling?: number; fileTouchCeiling?: number };
  onLoopHalt?: (halt: SynthesisLoopHalt) => void;
}) {
  const store = new InMemoryEverStore();
  const pipeline = createSynthesisPipeline({
    store,
    spool: makeSpool(seedFamilies(opts.families)),
    // Every family's intent is backed by grounding data (all clusters are viable).
    grounding: selectiveGrounding(() => true, [{ id: 'ref-a' }, { id: 'ref-b' }]),
    evals: mockEvals({ faithfulness: 0.95 }), // clears the route-creation bar (0.8) for every family
    preview: mockPreview(),
    cluster: { threshold: 0.3 },
    now: FIXED_NOW,
    ...(opts.loopBudget ? { loopBudget: opts.loopBudget } : {}),
    ...(opts.onLoopHalt ? { onLoopHalt: opts.onLoopHalt } : {}),
  });
  return { store, pipeline };
}

describe('runSynthesis budget ceiling — a runaway autonomous run is HALTED (017 FR-017, G-1, T057)', () => {
  it('UNCAPPED baseline: with no loopBudget, every viable family commits a route (the runaway path)', async () => {
    const { pipeline } = buildPipeline({ families: 4 });
    const committed = await pipeline.runSynthesis();
    // All four independent viable families commit — the unbounded behavior the ceiling must bound.
    expect(committed.length).toBe(4);
  });

  it('a file-touch ceiling HALTS the run before it commits more than the ceiling allows', async () => {
    const halts: SynthesisLoopHalt[] = [];
    const { store, pipeline } = buildPipeline({
      families: 4,
      loopBudget: { fileTouchCeiling: 2 },
      onLoopHalt: (h) => halts.push(h),
    });

    const committed = await pipeline.runSynthesis();

    // The ceiling bounded the run: it committed at most the ceiling, NOT all four families.
    expect(committed.length).toBeLessThan(4);
    expect(committed.length).toBeLessThanOrEqual(2);
    // The halt was TRACED (never silent, NFR-004) and names the blown dimension via the shared eval.
    expect(halts.length).toBe(1);
    expect(halts[0]?.stoppedBy).toBe('filesTouched');
    expect(halts[0]?.reason).toContain('files touched');
    // The committed manifest reflects the bounded run — fewer routes than families available.
    const manifest = await store.readManifest();
    expect((manifest?.routes ?? []).length).toBeLessThan(4);
  });

  it('a tool-call ceiling HALTS the run once the ground/propose/gate budget is spent', async () => {
    const halts: SynthesisLoopHalt[] = [];
    const { pipeline } = buildPipeline({
      families: 4,
      loopBudget: { toolCallCeiling: 2 },
      onLoopHalt: (h) => halts.push(h),
    });

    const committed = await pipeline.runSynthesis();

    // Only two clusters could be processed (2 tool calls) before the ceiling — fewer commits than 4.
    expect(committed.length).toBeLessThan(4);
    expect(halts.length).toBe(1);
    expect(halts[0]?.stoppedBy).toBe('toolCalls');
    expect(halts[0]?.reason).toContain('tool calls');
  });

  it('DEFAULT-PERMISSIVE: an empty (all-undefined) budget never halts — identical to uncapped', async () => {
    const halts: SynthesisLoopHalt[] = [];
    const { pipeline } = buildPipeline({
      families: 3,
      loopBudget: {}, // no ceiling configured → uncapped, back-compatible
      onLoopHalt: (h) => halts.push(h),
    });
    const committed = await pipeline.runSynthesis();
    expect(committed.length).toBe(3); // every family still commits
    expect(halts.length).toBe(0); // never halted
  });
});
