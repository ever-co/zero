/**
 * Shared test helpers + mocks for the spec-028 SynthesisPipeline (R3 v2 surface).
 *
 * Every EXTERNAL is mocked here (CON-001 — the eval harness, the grounding path, the preview
 * machinery, the .ever/ store). There is no model, no git, no network, no fs, no Clerk, no Prisma,
 * no MCP reached anywhere in this suite — the pipeline only ever touches these injected seams.
 *
 * The `InMemoryEverStore` shipped by the package IS the test/offline store seam (it asserts no
 * production DB, NFR-006), so we reuse it and read its `listGaps()` for the content-gap assertions.
 */

import type {
  ContentGap,
  DemandCluster,
  DemandEvent,
  DemandLedgerEntry,
  EvalHarness,
  GroundingPath,
  PreviewRenderer,
  ProposalEvals,
  RouteProposal,
  UnmetSignal,
} from '../src/contracts.js';
import type { DrainableSpool } from '../src/ledger/rollup.js';

/** A deterministic clock seam so every version stamp in a test is reproducible. */
export const FIXED_NOW = (): Date => new Date('2026-06-06T12:00:00.000Z');

/** A spool the rollup can drain (and the harvest can append to), all in memory. */
export function makeSpool(initial: DemandEvent[] = []): DrainableSpool & {
  append(event: DemandEvent): void;
  readonly buffer: readonly DemandEvent[];
} {
  let buffer: DemandEvent[] = [...initial];
  return {
    get buffer() {
      return buffer;
    },
    append(event: DemandEvent) {
      buffer.push(event);
    },
    drain() {
      const out = buffer;
      buffer = [];
      return out;
    },
  };
}

/** Build a single unmet-demand event. */
export function demandEvent(
  intent: string,
  kind: UnmetSignal = 'route-miss',
  at = '2026-06-06T10:00:00.000Z',
): DemandEvent {
  return { kind, intent, at };
}

/** Build a ledger entry directly (when a test wants to drive cluster/anomaly without a rollup). */
export function ledgerEntry(over: Partial<DemandLedgerEntry> & { intent: string }): DemandLedgerEntry {
  return {
    signal: 'route-miss',
    count: 1,
    lastSeen: '2026-06-06T10:00:00.000Z',
    exemplars: [over.intent],
    ...over,
  };
}

/** Build a demand cluster directly (when a test wants to drive ground-check/propose in isolation). */
export function cluster(over: Partial<DemandCluster> & { candidateIntent: string }): DemandCluster {
  const members = over.members ?? [ledgerEntry({ intent: over.candidateIntent })];
  return {
    candidateIntent: over.candidateIntent,
    members,
    weight: over.weight ?? members.reduce((s, m) => s + m.count, 0),
  };
}

/** A grounding path that returns N opaque refs for ANY query (mocks the retrieval seam). */
export function groundingWithRefs(refs: readonly unknown[]): GroundingPath {
  return { retrieve: async () => refs };
}

/** A grounding path that returns refs only for queries matching a predicate; empty otherwise. */
export function selectiveGrounding(
  hasData: (query: string) => boolean,
  refs: readonly unknown[] = [{ id: 'ref-1' }],
): GroundingPath {
  return { retrieve: async (q: string) => (hasData(q) ? refs : []) };
}

/** A grounding path that always returns NOTHING (the unbacked-demand case). */
export const emptyGrounding: GroundingPath = { retrieve: async () => [] };

/** The four passing eval dimensions. */
export function passingEvals(faithfulness = 0.95): ProposalEvals {
  return { faithfulness, policy: 'pass', a11y: 'pass', linkIntegrity: 'pass' };
}

/**
 * A mock eval harness. `faithfulness` is the score the judge returns for grounding-check; `score`
 * is the four-dimension verdict the gate reads (defaults to passing at `faithfulness`).
 */
export function mockEvals(opts: {
  faithfulness?: number;
  score?: ProposalEvals;
}): EvalHarness & { judged: string[]; scored: RouteProposal[] } {
  const faithfulness = opts.faithfulness ?? 0.95;
  const judged: string[] = [];
  const scored: RouteProposal[] = [];
  return {
    judged,
    scored,
    async judgeFaithfulness(intent: string) {
      judged.push(intent);
      return faithfulness;
    },
    async scoreProposal(proposal: RouteProposal) {
      scored.push(proposal);
      return opts.score ?? passingEvals(faithfulness);
    },
  };
}

/** A preview renderer that hands back one stable immutable URL per proposal (mocks §62). */
export function mockPreview(): PreviewRenderer & { rendered: RouteProposal[] } {
  const rendered: RouteProposal[] = [];
  return {
    rendered,
    async render(proposal: RouteProposal) {
      rendered.push(proposal);
      return `https://preview.ever.test/${encodeURIComponent(proposal.url)}`;
    },
  };
}

/** Type-narrowing helper for the content-gap branch of a test result. */
export function isGap(x: RouteProposal | ContentGap): x is ContentGap {
  return 'reason' in x;
}
