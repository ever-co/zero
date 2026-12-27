/**
 * @ever-zero/plugin-self-building — the assembled offline SynthesisPipeline (028).
 *
 * Wires the stages into the one pipeline the spec-028 contract declares:
 *   genesis → harvest → rollup → cluster → groundCheck → propose/gap → gate → commit
 * The runtime owns `harvest` (serve-time); this class owns the rest as the OFFLINE pass (NFR-006).
 * It reads committed data + committed demand via {@link EverStore} and reaches the eval harness,
 * preview machinery, and grounding path through injected seams (CON-001 — consumed, not built here).
 *
 * The anti-thin-page guardrail is enforced at TWO points (defence in depth): grounding-check routes
 * an unviable cluster to a content gap (FR-007), and the gate degrades a below-bar proposal to a
 * content gap rather than shipping a thin page (FR-017). Anomaly/rate-gating (FR-016) runs before a
 * cluster can drive creation; route CREATION is held to the stricter gate (FR-011).
 */

import { resolveConfig, type SelfBuildingConfig } from './config.js';
import type {
  EverStore,
  ContentGap,
  DemandCluster,
  DemandEvent,
  DemandLedger,
  EvalHarness,
  GateResult,
  GroundingCheck,
  GroundingPath,
  PiiScrubber,
  PreviewRenderer,
  RouteManifest,
  RouteManifestEntry,
  RouteProposal,
  SeedData,
  ShapeDimension,
  SynthesisPipeline,
} from './contracts.js';
import { runGenesis } from './genesis/genesis.js';
import { rollupFromSpool, type DrainableSpool, type RollupOptions } from './ledger/rollup.js';
import { defaultPiiScrubber } from './ledger/scrub.js';
import { clusterLedger, type ClusterOptions } from './synthesis/cluster.js';
import { gateAnomaly } from './synthesis/anomaly.js';
import { groundCheckCluster } from './synthesis/ground-check.js';
import { proposeOrGap } from './synthesis/propose.js';
import { gateProposal } from './gate/gate.js';
import { indexingPolicyForCreation } from './gate/autonomy.js';
import { commitGate } from './gate/commit.js';
import {
  failedSynthesisLoopDimensions,
  hasSynthesisLoopCeiling,
  explainSynthesisLoopBudget,
  type SynthesisLoopBudget,
  type SynthesisLoopHalt,
} from './gate/loop-budget.js';
import {
  createFsManifestWriter,
  LoopPoint,
  resolveSeams,
  similarityFnOf,
  warmSeam,
  type LoopStage,
  type LoopStageRegistration,
  type SynthesisSeams,
} from './seams.js';
import type { Registrar } from '@ever-zero/plugin';

/** Everything the offline pipeline needs injected — the consumed integration seams (CON-001). */
export interface PipelineDeps {
  /** The committed `.ever/` store (route manifest, demand ledger, content-gap logs). */
  store: EverStore;
  /** The serve-time demand spool the runtime fills; the rollup drains it offline. */
  spool: DrainableSpool & { append?(event: DemandEvent): void };
  /** The grounding/retrieval path (Principle 5). */
  grounding: GroundingPath;
  /** The eval harness: faithfulness judge + proposal scorer (017-eval-harnesses). */
  evals: EvalHarness;
  /** The preview machinery: one immutable preview URL per proposal (§62). */
  preview: PreviewRenderer;
  /** Tunable policy thresholds (faithfulness floor, anomaly gating, autonomy tiers). */
  config?: Partial<SelfBuildingConfig>;
  /** PII scrubber applied before the ledger is committed (FR-016). */
  scrubber?: PiiScrubber;
  /** Clustering knobs (threshold + similarity backend + optional cluster cap). */
  cluster?: ClusterOptions;
  /**
   * Rollup knobs not already covered by `scrubber`/`now`: the per-entry exemplar cap and whether to
   * structurally validate drained events. OPTIONAL — omitted keeps the rollup defaults (5 exemplars,
   * validation on). The scrubber/clock are still injected via their own dedicated deps.
   */
  rollupOptions?: Pick<RollupOptions, 'maxExemplars' | 'validateEvents'>;
  /**
   * The spec-OPEN synthesis swap-points (028 P2), each defaulting to a deterministic, vendor-free
   * adapter (token-Jaccard similarity, exact-URL near-duplicate, noindex-until-threshold indexing,
   * direct manifest writer). Override any subset to swap in a model/live-infra backend; see
   * {@link SynthesisSeams} / seams.ts. The pipeline's shape + output types never change.
   */
  seams?: Partial<SynthesisSeams>;
  /**
   * The `.ever/` root the synthesis pass commits its route-manifest data under (§14, FR-014). When
   * set, the pipeline DEFAULTS the manifest writer to the REAL filesystem writer
   * ({@link createFsManifestWriter}) so a committed route SURVIVES on disk as a reviewable, reversible
   * `.ever/` diff — `autonomous` mode writes `.ever/routes/manifest.json` directly, `reviewed-pr`
   * stages an un-merged `.ever/proposals/*.json`. Creds-free (local fs only, CON-001/NFR-006).
   *
   * Omit it (or pass an explicit `seams.manifestWriter` override) to keep the in-memory direct writer
   * — the convenient default for tests that run the pass entirely in process. An explicit
   * `seams.manifestWriter` ALWAYS wins over this `everDir`-derived default.
   */
  everDir?: string;
  /** Clock seam for deterministic versions/tests. */
  now?: () => Date;
  /**
   * The shape dimension the pipeline's `gate` step gates against. Default `route-set` — route
   * CREATION, the strictest bar (FR-011). OPTIONAL with the current default so existing callers are
   * unaffected; a host driving a non-creation shape change (e.g. `rendering`) can lower the bar to
   * that dimension's floor without re-implementing the gate.
   */
  gateDimension?: ShapeDimension;
  /**
   * How many exemplars a degraded/duplicate gap carries through the propose + gate steps. Default
   * {@link DEFAULT_GAP_EXEMPLARS} (5). OPTIONAL with the prior hard-coded default.
   */
  maxGapExemplars?: number;
  /**
   * The autonomous run's tool-call / file-touch CEILING (017 FR-017, G-1). When set, {@link
   * SelfBuildingPipeline.runSynthesis} is HALTED the moment a further iteration would blow a ceiling —
   * the SAME bound a trajectory eval case enforces, judged through the SHARED `@ever-zero/core` evaluator
   * (gate/loop-budget.ts). Each processed cluster costs one tool call (ground-check/propose/gate) and
   * each committed route one file touch. OPTIONAL + default-permissive: omit it (or leave both
   * ceilings undefined) and the loop is UNCAPPED — existing callers see no behavior change.
   */
  loopBudget?: SynthesisLoopBudget;
  /**
   * Optional observer invoked when {@link SelfBuildingPipeline.runSynthesis} is HALTED by the
   * `loopBudget` ceiling (FR-017) — a TRACED stop, never silent (NFR-004). Receives the blown
   * dimension + the recorded spend + a shared-format explanation. Purely observational: the run stops
   * whether or not this is wired. Omit it to keep the loop's committed-entries return unchanged.
   */
  onLoopHalt?: (halt: SynthesisLoopHalt) => void;
}

/**
 * Resolve the seam overrides for the pipeline, DEFAULTING the manifest writer to the REAL filesystem
 * writer when a `.ever/` root (`deps.everDir`) is configured and the caller has not already named a
 * `manifestWriter` seam. This is what makes a committed route SURVIVE on disk by default (FR-010/014):
 * with an `everDir`, `createFsManifestWriter` lays out the §14 `.ever/` data; without one (or with an
 * explicit override), the in-memory direct writer remains — the convenient default for in-process tests.
 *
 * An explicit `seams.manifestWriter` ALWAYS wins (back-compat + custom transports like the M2 git-PR
 * writer). Creds-free: the fs writer touches only the local filesystem (CON-001, NFR-006).
 */
function resolveManifestWriterSeam(deps: PipelineDeps): Partial<SynthesisSeams> | undefined {
  const overrides = deps.seams;
  // The caller named the writer explicitly, or there is no .ever/ root to write to → use as-is.
  if (overrides?.manifestWriter !== undefined || deps.everDir === undefined) return overrides;
  return { ...overrides, manifestWriter: createFsManifestWriter({ everDir: deps.everDir }) };
}

/**
 * The offline synthesis pipeline. Implements the spec-028 `SynthesisPipeline` SUPERSET (the
 * runtime's narrower interface stops at `propose`; this adds `gate` + `commit`).
 */
export class SelfBuildingPipeline implements SynthesisPipeline {
  private readonly config: SelfBuildingConfig;
  private readonly scrubber: PiiScrubber;
  private readonly seams: SynthesisSeams;
  private readonly now: () => Date;
  /**
   * Whether the caller explicitly named the indexing-promotion seam. When they did NOT, the route
   * CREATION mode selects the born-indexing policy (e.g. `'probation'` ⇒ born `noindex`-monitored,
   * {@link indexingPolicyForCreation}); an explicit `seams.indexing` ALWAYS wins (back-compat).
   */
  private readonly indexingExplicit: boolean;

  constructor(private readonly deps: PipelineDeps) {
    this.config = resolveConfig(deps.config);
    this.scrubber = deps.scrubber ?? defaultPiiScrubber;
    this.seams = resolveSeams(resolveManifestWriterSeam(deps));
    this.now = deps.now ?? (() => new Date());
    this.indexingExplicit = deps.seams?.indexing !== undefined;
  }

  /** GENESIS — derive the seed IA and commit the initial manifest to `.ever/` (FR-001/018). */
  async genesis(seed: SeedData): Promise<RouteManifest> {
    const manifest = runGenesis(seed, { now: this.now });
    await this.deps.store.writeManifest(manifest);
    return manifest;
  }

  /** HARVEST — serve-time append. Implemented in the runtime; delegated here for the full surface. */
  harvest(event: DemandEvent): void {
    this.deps.spool.append?.(event);
  }

  /** ROLLUP — drain the spool, PII-scrub, fold onto the prior ledger, commit to `.ever/demand/`. */
  async rollup(): Promise<DemandLedger> {
    const previous = await this.deps.store.readLedger();
    const ledger = rollupFromSpool(this.deps.spool, {
      scrubber: this.scrubber,
      previous,
      now: this.now,
      ...this.deps.rollupOptions,
    });
    await this.deps.store.writeLedger(ledger);
    return ledger;
  }

  /** CLUSTER — coalesce semantically related misses into candidates, anomaly-gated (FR-004/016). */
  async cluster(ledger: DemandLedger): Promise<DemandCluster[]> {
    // The similarity backend is a 028 swap-point selectable via `deps.seams.similarity`: the default
    // is the deterministic token-Jaccard floor; the opt-in upgrade is the embedding-cosine backend
    // ({@link createEmbeddingCosineBackend}) — a `SemanticSimilarityBackend` that scores SYNONYM
    // intents similar where token-Jaccard scores them 0. Because that backend's `score` is SYNCHRONOUS
    // but embedding is async, PRE-EMBED the ledger's intents through the seam first (a no-op for the
    // floor, which is not {@link Warmable}); without this an injected embedding seam fail-safes to 0
    // and the opt-in upgrade would be silently inert. An explicit `cluster.similarity` override still
    // wins (back-compat); when set, it owns its own warming.
    if (this.deps.cluster?.similarity === undefined) {
      await warmSeam(this.seams.similarity, (ledger.entries ?? []).map((e) => e.intent));
    }
    const clusters = clusterLedger(ledger, {
      similarity: similarityFnOf(this.seams.similarity),
      ...this.deps.cluster,
    });
    // Anomaly/rate-gate BEFORE a cluster can drive creation: drop blocked clusters and surface them
    // as content gaps so manufactured demand is observable but never a route (FR-016).
    const allowed: DemandCluster[] = [];
    for (const cluster of clusters) {
      const verdict = gateAnomaly(cluster, this.config.anomaly);
      if (verdict.allowed) {
        allowed.push({ ...cluster, weight: verdict.effectiveWeight });
      } else {
        await this.deps.store.appendGap({
          intent: cluster.candidateIntent,
          demand: cluster.weight,
          reason: 'no-backing-data',
          exemplars: [`anomaly-gated:${verdict.reason}`],
        });
      }
    }
    return allowed;
  }

  /** GROUND-CHECK — the decisive yes/no against the REAL grounding data (FR-005). */
  async groundCheck(cluster: DemandCluster): Promise<GroundingCheck> {
    return groundCheckCluster(cluster, {
      grounding: this.deps.grounding,
      evals: this.deps.evals,
      faithfulnessFloor: this.config.faithfulnessFloor,
    });
  }

  /** PROPOSE — viable → route; unviable → content gap (never a page) (FR-006/007/017). */
  async propose(check: GroundingCheck): Promise<RouteProposal | ContentGap> {
    const manifest = await this.deps.store.readManifest();
    // Near-duplicate reconciliation is a 028 swap-point selectable via `deps.seams.nearDuplicate`: the
    // default is the deterministic exact-URL floor; the opt-in upgrade is the semantic-overlap resolver
    // ({@link createSemanticNearDuplicateResolver}) — it MERGES a near-paraphrase intent into the
    // existing route's IA (a gap) instead of minting a thin near-duplicate page. Its `resolve` is
    // SYNCHRONOUS, so PRE-EMBED the candidate intent + the active route intents through the seam first
    // (a no-op for the exact-URL floor, which is not {@link Warmable}); without this the semantic
    // resolver fail-safes to "novel" and the opt-in upgrade would be silently inert.
    const activeRouteIntents = (manifest?.routes ?? [])
      .filter((r) => r.status === 'active')
      .map((r) => r.intent);
    await warmSeam(this.seams.nearDuplicate, [
      check.cluster.candidateIntent,
      ...activeRouteIntents,
    ]);
    const result = proposeOrGap(check, {
      ...(manifest ? { manifest } : {}),
      nearDuplicate: this.seams.nearDuplicate,
      ...(this.deps.maxGapExemplars !== undefined
        ? { maxGapExemplars: this.deps.maxGapExemplars }
        : {}),
    });
    // Persist a gap so the operator sees unbacked demand (the anti-thin-content surface, FR-007).
    if ('reason' in result) await this.deps.store.appendGap(result);
    return result;
  }

  /**
   * GATE — preview + eval-score + admit/reject; route CREATION is STRICTER (FR-008/009/011).
   *
   * @param proposal  the candidate route to gate
   * @param dimension the shape dimension to gate against; defaults to the configured `gateDimension`
   *                  (itself defaulting to `route-set`, the strictest). Additive — existing callers
   *                  that pass no dimension keep route-creation gating.
   */
  async gate(proposal: RouteProposal, dimension?: ShapeDimension): Promise<GateResult> {
    const result = await gateProposal(
      proposal,
      {
        preview: this.deps.preview,
        evals: this.deps.evals,
        config: this.config,
        ...(this.deps.maxGapExemplars !== undefined
          ? { maxGapExemplars: this.deps.maxGapExemplars }
          : {}),
      },
      dimension ?? this.deps.gateDimension ?? 'route-set',
    );
    // A reject that degraded to a gap is logged so the real demand stays observable (FR-017).
    if (result.decision === 'reject' && result.degradedTo) {
      await this.deps.store.appendGap(result.degradedTo);
    }
    return result;
  }

  /** COMMIT — admitted → a reviewable route-manifest data diff in `.ever/` (FR-010). */
  async commit(result: GateResult): Promise<RouteManifestEntry> {
    // The indexing-promotion + manifest-writer (reviewed-PR vs direct) decisions are 028 swap-points,
    // resolved from the seam set (defaults: born-noindex + direct write). The born-indexing policy is
    // route-creation-MODE aware: unless the caller explicitly named
    // `seams.indexing`, `'probation'` mode borns the route `noindex`-monitored on probation
    // ({@link indexingPolicyForCreation}); the other modes keep the conservative born-noindex default.
    // An explicit `seams.indexing` ALWAYS wins (back-compat + custom transports).
    const indexing = this.indexingExplicit
      ? this.seams.indexing
      : indexingPolicyForCreation(this.config, this.seams.indexing);
    return commitGate(result, this.deps.store, {
      now: this.now,
      indexing,
      writer: this.seams.manifestWriter,
    });
  }

  /**
   * Convenience: run the full OFFLINE pass end to end (rollup → cluster → ground-check →
   * propose/gap → gate → commit) and return the entries committed this batch. The serve-time
   * harvest has already filled the spool; this is the scheduled offline turn (§8.1, NFR-006).
   */
  async runSynthesis(): Promise<RouteManifestEntry[]> {
    const ledger = await this.rollup();
    const clusters = await this.cluster(ledger);
    const committed: RouteManifestEntry[] = [];

    // BOUNDED AUTONOMY (017 FR-017, G-1): when a ceiling is configured, an autonomous run that would
    // exceed its tool-call / file-touch ceiling is HALTED — the SAME bound a trajectory eval case
    // enforces, judged through the SHARED `@ever-zero/core` evaluator (gate/loop-budget.ts). Without a
    // ceiling wired the loop is uncapped (default-permissive; existing callers unchanged).
    const budget = this.deps.loopBudget;
    const capped = hasSynthesisLoopCeiling(budget);
    let toolCalls = 0;
    let filesTouched = 0;

    for (const cluster of clusters) {
      // A cap check on the PROJECTED spend of the next iteration: processing this cluster costs one
      // tool call (ground-check/propose/gate), and admitting it would cost one file touch (a commit).
      // If either would blow its ceiling, HALT the run — a bounded, traced stop, never a silent one.
      if (capped) {
        const blown = failedSynthesisLoopDimensions(
          { toolCalls: toolCalls + 1, filesTouched: filesTouched + 1 },
          budget,
        );
        if (blown.length > 0) {
          // The run is halted the same way a trajectory case fails its budget gate (FR-017). The
          // explanation uses the SHARED formatting so a synthesis halt reads like a trajectory halt.
          this.deps.onLoopHalt?.({
            stoppedBy: blown[0]!,
            actuals: { toolCalls, filesTouched },
            reason: explainSynthesisLoopBudget({ toolCalls: toolCalls + 1, filesTouched: filesTouched + 1 }, budget),
          });
          break;
        }
      }

      const check = await this.groundCheck(cluster);
      const proposal = await this.propose(check);
      toolCalls += 1; // the ground-check/propose/gate work for this cluster = one tool call.
      if ('reason' in proposal) continue; // a content gap — never a route (FR-007).
      const gate = await this.gate(proposal);
      if (gate.decision !== 'admit') continue; // rejected → already degraded to a gap (FR-017).
      // Admitted: record the reviewable manifest diff. `reviewMode` ('reviewed-pr' default for route
      // CREATION, FR-010/011) governs whether the §39 review machinery merges it or it lands
      // autonomously — both go through commit, which writes the versioned, reversible diff.
      committed.push(await this.commit(gate));
      filesTouched += 1; // a committed route-manifest diff = one file touch.
    }
    return committed;
  }
}

/** Build a {@link SelfBuildingPipeline} from its injected seams. */
export function createSynthesisPipeline(deps: PipelineDeps): SelfBuildingPipeline {
  return new SelfBuildingPipeline(deps);
}

/** The canonical name the self-building pass registers under as a self-improvement loop stage. */
export const SYNTHESIS_LOOP_STAGE_NAME = 'self-building:synthesis';

/**
 * Realize the self-improvement LOOP-STAGE kernel point (028, 013-self-improvement) for the offline
 * synthesis pass — creds-free. Returns a concrete {@link LoopStage} whose idempotent `run()` invokes
 * `pipeline.runSynthesis()` (the SAME offline pass `0 synthesize` runs): rollup → cluster →
 * ground-check → propose/gap → gate → commit, returning the entries committed this turn.
 *
 * This is a loop STAGE the kernel schedules, not a request-path provider (NFR-006). It needs no
 * model and no live creds — it runs entirely over the injected `.ever/` store + spool + the consumed
 * eval/preview/grounding seams (CON-001). Idempotent: with nothing new on the spool the pass yields
 * no clusters, commits nothing, and returns `[]`, so re-running a turn is safe. This is the
 * already-deps-bound form; {@link synthesisLoopRegistration} is the deferred form a plugin contributes
 * to {@link LoopPoint} at load time (deps bound at schedule time). Both delegate to `runSynthesis`.
 *
 * @param deps the pipeline's injected seams (or a pre-built {@link SelfBuildingPipeline})
 * @param name the stage name (default {@link SYNTHESIS_LOOP_STAGE_NAME})
 */
export function synthesisLoopStage(
  deps: PipelineDeps | SelfBuildingPipeline,
  name: string = SYNTHESIS_LOOP_STAGE_NAME,
): LoopStage {
  const pipeline = deps instanceof SelfBuildingPipeline ? deps : new SelfBuildingPipeline(deps);
  return {
    name,
    run: () => pipeline.runSynthesis(),
  };
}

/**
 * The DEFERRED loop-stage registration the plugin contributes to the kernel's {@link LoopPoint} at
 * load time. Unlike {@link synthesisLoopStage} (deps bound up front), its `run(deps)` receives the
 * injected seams at SCHEDULE time — the same lifecycle the `0 synthesize` command uses — so the stage
 * can be registered before the `.ever/` store / spool / grounding-eval-preview seams are resolved.
 *
 * `run(deps)` validates + narrows the injected context with {@link assertPipelineDeps} (a clear error
 * beats a cryptic downstream failure), then drives exactly one offline turn via {@link synthesisLoopStage}
 * — the single source of truth for the pass. Idempotent and creds-free (CON-001, NFR-006).
 *
 * @param name the stage name (default {@link SYNTHESIS_LOOP_STAGE_NAME})
 */
export function synthesisLoopRegistration(
  name: string = SYNTHESIS_LOOP_STAGE_NAME,
): LoopStageRegistration {
  return {
    name,
    // `async` so a malformed-context error surfaces as a REJECTION the scheduler can await, not a
    // synchronous throw out of the `run(deps)` call (assertPipelineDeps validates before the pass).
    run: async (deps: unknown): Promise<RouteManifestEntry[]> => {
      assertPipelineDeps(deps);
      return synthesisLoopStage(deps, name).run();
    },
  };
}

/**
 * Register the synthesis loop stage on the kernel's {@link LoopPoint} so the offline pass ACTUALLY
 * schedules — the wiring the plugin's `register(reg)` performs (index.ts). The scheduler iterates
 * `contributions(LoopPoint)` each turn and calls `run(deps)` with the resolved seams; this stage
 * runs the SAME offline pass `0 synthesize` triggers. Accumulating: it coexists with any other loop
 * stage a host contributes (e.g. genesis), exactly as commands accumulate on `CommandPoint`.
 *
 * @param reg  the {@link Registrar} handed to the plugin's `register`
 * @param name the stage name (default {@link SYNTHESIS_LOOP_STAGE_NAME})
 * @returns the registered {@link LoopStageRegistration} (handy for tests/diagnostics)
 */
export function registerSynthesisLoop(
  reg: Registrar,
  name: string = SYNTHESIS_LOOP_STAGE_NAME,
): LoopStageRegistration {
  const stage = synthesisLoopRegistration(name);
  reg.get(LoopPoint).add(stage);
  return stage;
}

/** The names of the four mandatory injected seams a {@link PipelineDeps} must carry. */
const REQUIRED_DEPS = ['store', 'spool', 'grounding', 'evals', 'preview'] as const;

/**
 * Structurally validate an UNKNOWN injected context and narrow it to {@link PipelineDeps}. The
 * loop-stage / command context is not yet a typed kernel surface (TODO(M1)), so the pass receives
 * `unknown`; rather than blind-cast, this asserts the four mandatory seams are present with a
 * `*`able shape and throws a clear, actionable error if a host wires the command wrong. Additive:
 * a correctly-wired context narrows and behaves exactly as the prior `as PipelineDeps` cast did.
 *
 * @param deps the unknown injected context (e.g. the command's `run(deps)` argument)
 */
export function assertPipelineDeps(deps: unknown): asserts deps is PipelineDeps {
  if (typeof deps !== 'object' || deps === null) {
    throw new TypeError(
      '@ever-zero/plugin-self-building: synthesize expected an injected deps object ' +
        `(store, spool, grounding, evals, preview); got ${deps === null ? 'null' : typeof deps}.`,
    );
  }
  const d = deps as Record<string, unknown>;
  const missing = REQUIRED_DEPS.filter(
    (k) => d[k] === undefined || d[k] === null || typeof d[k] !== 'object',
  );
  if (missing.length > 0) {
    throw new TypeError(
      `@ever-zero/plugin-self-building: synthesize is missing required injected seam(s): ${missing.join(', ')}. ` +
        'The kernel/runtime must inject the .ever/ store, the demand spool, the grounding path, ' +
        'the eval harness, and the preview renderer (CON-001).',
    );
  }
}
