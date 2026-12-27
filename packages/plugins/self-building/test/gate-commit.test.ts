/**
 * GATE → PREVIEW → COMMIT — per-proposal immutable preview + the four evals → admit/reject → diff.
 *
 * spec-028 Acceptance Scenario 6 (FR-008/009): every proposal is rendered into its OWN immutable
 *   preview (one URL per proposal) and eval-scored (faithfulness, policy, a11y, link integrity).
 * spec-028 Acceptance Scenario 7 (FR-010): a proposal that clears its evals lands as a reviewable
 *   data diff to the route manifest — reviewed-PR by default, autonomous only where evals are trusted.
 * spec-028 Acceptance Scenario 8 (FR-009): a proposal that fails an eval / preview is REJECTED and
 *   not committed.
 * FR-011: route CREATION is held to a STRICTER faithfulness bar than other shape dimensions.
 * FR-017 edge case: a preview that renders but whose faithfulness sits JUST UNDER the bar degrades
 *   to a logged content gap — never a shipped thin page.
 *
 * The preview machinery and the eval harness are injected mocks (CON-001); the .ever/ store is the
 * in-memory seam. No git PR, no network, no fs.
 */

import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { gateProposal } from '../src/gate/gate.js';
import { faithfulnessBarFor, reviewModeFor } from '../src/gate/autonomy.js';
import { commitGate, entryFromGate } from '../src/gate/commit.js';
import { DEFAULT_CONFIG, resolveConfig } from '../src/config.js';
import { createSynthesisPipeline } from '../src/pipeline.js';
import { InMemoryEverStore } from '../src/store.js';
import {
  createFsManifestWriter,
  engagementThresholdPolicy,
  type FsLike,
} from '../src/seams.js';
import type { RouteProposal } from '../src/contracts.js';
import {
  cluster,
  emptyGrounding,
  FIXED_NOW,
  ledgerEntry,
  makeSpool,
  mockEvals,
  mockPreview,
  passingEvals,
} from './helpers.js';

function proposal(over: Partial<RouteProposal> = {}): RouteProposal {
  return {
    url: '/remote-react-jobs',
    intent: 'remote react jobs',
    groundingQuery: 'remote react jobs',
    layout: { kit: 'html', islands: ['directory-index'] },
    sourceCluster: cluster({
      candidateIntent: 'remote react jobs',
      weight: 10,
      members: [ledgerEntry({ intent: 'remote react jobs', count: 10, exemplars: ['a', 'b'] })],
    }),
    ...over,
  };
}

describe('gate: one immutable preview URL per proposal + the four evals (FR-008/009)', () => {
  it('renders exactly one preview and scores it before admitting', async () => {
    const preview = mockPreview();
    const evals = mockEvals({ faithfulness: 0.95 });
    const result = await gateProposal(proposal(), {
      preview,
      evals,
      config: DEFAULT_CONFIG,
    });
    expect(preview.rendered).toHaveLength(1);
    expect(evals.scored).toHaveLength(1);
    expect(result.previewUrl).toContain('preview.ever.test');
    expect(result.decision).toBe('admit');
  });

  it('REJECTS a proposal that regresses a gated eval (policy fail), even with high faithfulness', async () => {
    const result = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.99, score: { ...passingEvals(0.99), policy: 'fail' } }),
      config: DEFAULT_CONFIG,
    });
    expect(result.decision).toBe('reject');
    // a policy fail (not a thin-data fail) does NOT degrade to a content gap.
    expect(result.degradedTo).toBeUndefined();
  });

  it('REJECTS on an a11y or link-integrity regression', async () => {
    const a11y = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.99, score: { ...passingEvals(0.99), a11y: 'fail' } }),
      config: DEFAULT_CONFIG,
    });
    const links = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.99, score: { ...passingEvals(0.99), linkIntegrity: 'fail' } }),
      config: DEFAULT_CONFIG,
    });
    expect(a11y.decision).toBe('reject');
    expect(links.decision).toBe('reject');
  });
});

describe('gate: route CREATION is stricter than other shape dimensions (FR-011)', () => {
  it('the route-set faithfulness bar is strictly higher than the plain floor', () => {
    expect(faithfulnessBarFor('route-set', DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.routeCreationFaithfulnessBar);
    expect(faithfulnessBarFor('rendering', DEFAULT_CONFIG)).toBe(DEFAULT_CONFIG.faithfulnessFloor);
    expect(DEFAULT_CONFIG.routeCreationFaithfulnessBar).toBeGreaterThan(DEFAULT_CONFIG.faithfulnessFloor);
  });

  it('a faithfulness that clears the floor but NOT the stricter route bar is rejected for route-set', async () => {
    // 0.75: >= floor 0.7 but < route bar 0.8.
    const result = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.75 }),
      config: DEFAULT_CONFIG,
    });
    expect(result.decision).toBe('reject');
    // It is thin-data-under-the-bar, so it DOES degrade to a content gap (FR-017).
    expect(result.degradedTo?.reason).toBe('below-faithfulness-floor');
  });

  it('route CREATION DEFAULT mode is `probation` → autonomous (serves sooner, noindex-monitored)', () => {
    const evals = passingEvals(0.95);
    // The DEFAULT route-creation mode is `probation` — a new route serves
    // autonomously (held out of the sitemap on probation), not reviewed-PR-first.
    expect(reviewModeFor('route-set', evals, DEFAULT_CONFIG)).toBe('autonomous');
    // a trusted non-creation dimension can be autonomous out of the box (rendering is in the default).
    expect(reviewModeFor('rendering', evals, DEFAULT_CONFIG)).toBe('autonomous');
  });

  it('`higher-bar` mode keeps the PRIOR behavior: reviewed-PR by default, autonomous only when earned', () => {
    const evals = passingEvals(0.95);
    const higherBar = resolveConfig({ autonomy: { routeCreation: 'higher-bar' } });
    expect(reviewModeFor('route-set', evals, higherBar)).toBe('reviewed-pr');
    const earnedCfg = resolveConfig({
      autonomy: { routeCreation: 'higher-bar' },
      routeCreationAutonomyEarned: true,
    });
    expect(reviewModeFor('route-set', evals, earnedCfg)).toBe('autonomous');
  });

  it('`same-as-edits` mode gates route CREATION exactly like an edit (route-set trust path)', () => {
    const evals = passingEvals(0.95);
    const sameAsEdits = resolveConfig({ autonomy: { routeCreation: 'same-as-edits' } });
    // route-set is NOT in the default autonomousDimensions → reviewed-pr, same as any untrusted edit.
    expect(reviewModeFor('route-set', evals, sameAsEdits)).toBe('reviewed-pr');
    // add route-set to the trusted dimensions and it goes autonomous, exactly like a trusted edit.
    const trusted = resolveConfig({
      autonomy: { routeCreation: 'same-as-edits' },
      autonomousDimensions: ['rendering', 'route-set'],
    });
    expect(reviewModeFor('route-set', evals, trusted)).toBe('autonomous');
  });

  it('an admitted route-set proposal is autonomous by default (probation mode, serves sooner)', async () => {
    const result = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.95 }),
      config: DEFAULT_CONFIG,
    });
    expect(result.decision).toBe('admit');
    // probation (the default): autonomous at the gate; full sitemap exposure is held back separately.
    expect(result.reviewMode).toBe('autonomous');
  });

  it('an admitted route-set proposal is reviewed-PR under `higher-bar` mode (FR-010, prior behavior)', async () => {
    const result = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.95 }),
      config: resolveConfig({ autonomy: { routeCreation: 'higher-bar' } }),
    });
    expect(result.decision).toBe('admit');
    expect(result.reviewMode).toBe('reviewed-pr');
  });
});

describe('gate: a just-under-bar preview degrades to a gap, never a thin page (FR-017)', () => {
  it('attaches the content gap the demand degrades to and carries the real demand weight', async () => {
    const result = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.6 }), // below floor and below route bar
      config: DEFAULT_CONFIG,
    });
    expect(result.decision).toBe('reject');
    expect(result.degradedTo).toBeDefined();
    expect(result.degradedTo?.reason).toBe('below-faithfulness-floor');
    expect(result.degradedTo?.demand).toBe(10);
    // the degraded gap is a gap, not a route: no url/layout.
    expect(result.degradedTo).not.toHaveProperty('url');
  });
});

describe('commit: admitted → a reviewable, reversible .ever/ route-manifest data diff (FR-010/014)', () => {
  it('entryFromGate emits DATA: url + intent + grounding query + layout + provenance, asserts no facts', () => {
    const result = {
      proposal: proposal(),
      previewUrl: 'https://preview.ever.test/x',
      evals: passingEvals(0.95),
      decision: 'admit' as const,
      reviewMode: 'reviewed-pr' as const,
    };
    const entry = entryFromGate(result);
    expect(entry.origin).toBe('synthesis');
    expect(entry.status).toBe('active');
    expect(entry.indexing).toBe('noindex'); // freshly synthesized starts noindex (conservative)
    expect(entry.url).toBe('/remote-react-jobs');
    expect(entry.groundingQuery).toBe('remote react jobs');
  });

  it('commitGate appends the synthesized entry to the manifest in the .ever/ store', async () => {
    const store = new InMemoryEverStore();
    const entry = await commitGate(
      {
        proposal: proposal(),
        previewUrl: 'https://preview.ever.test/x',
        evals: passingEvals(0.95),
        decision: 'admit',
        reviewMode: 'reviewed-pr',
      },
      store,
      { now: FIXED_NOW },
    );
    const manifest = await store.readManifest();
    expect(manifest?.version).toBe('2026-06-06T12:00:00.000Z');
    expect(manifest?.routes).toContainEqual(entry);
  });

  it('commitGate REFUSES to commit a rejected proposal (a reject is a gap, never a route)', async () => {
    const store = new InMemoryEverStore();
    await expect(
      commitGate(
        {
          proposal: proposal(),
          previewUrl: 'https://preview.ever.test/x',
          evals: { ...passingEvals(0.5), faithfulness: 0.5 },
          decision: 'reject',
          reviewMode: 'reviewed-pr',
        },
        store,
        { now: FIXED_NOW },
      ),
    ).rejects.toThrow(/refusing to commit a rejected proposal/);
    expect(await store.readManifest()).toBeUndefined();
  });

  it('pipeline.gate() logs the degraded gap to the store on a below-bar reject (FR-017)', async () => {
    const store = new InMemoryEverStore();
    const pipeline = createSynthesisPipeline({
      store,
      spool: makeSpool(),
      grounding: emptyGrounding,
      evals: mockEvals({ faithfulness: 0.6 }),
      preview: mockPreview(),
      now: FIXED_NOW,
    });
    const result = await pipeline.gate(proposal());
    expect(result.decision).toBe('reject');
    expect(store.listGaps()).toHaveLength(1);
    expect(store.listGaps()[0]?.reason).toBe('below-faithfulness-floor');
  });
});

describe('commit: the realized fs writer + engagement promotion flow through commitGate (creds-free)', () => {
  /** An in-memory FsLike so commit + the fs writer touch NO real disk and NO creds. */
  function memFs(): FsLike & { files: Map<string, string> } {
    const files = new Map<string, string>();
    return {
      files,
      async mkdir() {
        return undefined;
      },
      async writeFile(path, data) {
        files.set(path, data);
      },
      async readFile(path) {
        const v = files.get(path);
        if (v === undefined) throw new Error(`ENOENT: ${path}`);
        return v;
      },
    };
  }

  const admit = (mode: 'reviewed-pr' | 'autonomous') =>
    ({
      proposal: proposal(),
      previewUrl: 'https://preview.ever.test/x',
      evals: passingEvals(0.95),
      decision: 'admit' as const,
      reviewMode: mode,
    });

  it('commitGate(reviewed-pr) via the fs writer STAGES a proposal and leaves the active store unadvanced', async () => {
    const fs = memFs();
    const store = new InMemoryEverStore();
    const writer = createFsManifestWriter({ everDir: '/repo/.ever', fs });
    const entry = await commitGate(admit('reviewed-pr'), store, { now: FIXED_NOW, writer });

    expect(entry.url).toBe('/remote-react-jobs');
    expect(entry.indexing).toBe('noindex'); // born noindex (conservative default)
    // staged proposal file exists (the PR diff); the active in-memory store is NOT advanced.
    expect(fs.files.has(join('/repo/.ever', 'proposals', 'remote-react-jobs.json'))).toBe(true);
    expect(await store.readManifest()).toBeUndefined();
  });

  it('commitGate(autonomous) via the fs writer writes the ACTIVE manifest AND advances the store', async () => {
    const fs = memFs();
    const store = new InMemoryEverStore();
    const writer = createFsManifestWriter({ everDir: '/repo/.ever', fs });
    await commitGate(admit('autonomous'), store, { now: FIXED_NOW, writer });

    expect(fs.files.has(join('/repo/.ever', 'routes', 'manifest.json'))).toBe(true);
    expect((await store.readManifest())?.routes.map((r) => r.url)).toContain('/remote-react-jobs');
  });

  it('a committed (noindex) route promotes to index once it earns engagement (the loop step)', async () => {
    const store = new InMemoryEverStore();
    const committed = await commitGate(admit('autonomous'), store, { now: FIXED_NOW });
    expect(committed.indexing).toBe('noindex');
    // later turn: the route accrues engagement → the realized promoter flips it to index.
    expect(
      engagementThresholdPolicy.promote(committed, { engagement: 100, faithfulness: 0.9 }),
    ).toBe('index');
  });
});
