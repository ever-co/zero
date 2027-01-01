/**
 * createRuntime — construct the runtime from boot-resolved providers + declarative config.
 *
 * The kernel calls this ONCE at boot; the returned Runtime re-resolves nothing per request (§75.3).
 * It wires the eight stage closures (each bound to a resolved provider), the two-layer cache, the
 * tier/promotion machinery, the traffic recorder, and the demand-hook subscriptions — then hands
 * back the tiny public surface: { handle, warm, rollupTraffic }.
 *
 * NO vendor SDK is imported here: the runtime reaches every capability through the typed tokens the
 * kernel resolved (Constitution P8, §75.3). `unstorage` / `zod` are generic libraries, not the
 * vendor of a swappable capability.
 *
 * Grounding: contracts/runtime-api.ts, §7, §8, §10, §15, §55, §75.3. Nothing invented.
 */

import { PolicyResolver } from "./cache/policy.js";
import type { WebRoutes } from "./web/policy.js";
import type { DocumentHost } from "./web/routes.js";
import { invalidate, type InvalidationEvent } from "./cache/invalidate.js";
import { TwoLayerCache } from "./cache/two-layer.js";
import { SingleFlight } from "./concurrency/single-flight.js";
import { makeConductor, type BoundStages, type BuildStateResolver } from "./handle.js";
import { makeShadowHandle, type ShadowRuntimeConfig } from "./shadow/branch.js";
import {
  createRuntimeHooks,
  routeKeyFamily,
  type DemandSignal,
  type RuntimeHookable,
} from "./hooks.js";
import { ManifestResolver } from "./links/manifest.js";
import {
  SpeculativePreGenerator,
  type SpeculationConfig,
  type SpeculationEvents,
} from "./links/pre-generate.js";
import {
  assembleInstructionPreamble,
  type AgentsDocument,
  type InstructionPreamble,
  type InstructionScope,
  type ProjectLayout,
} from "@ever-zero/core";
import { agentFacetFor, type ResolvedProviders } from "./providers.js";
import { makeCacheProbe } from "./pipeline/cache-probe.js";
import { makeGenerate, type GenerateOutput, type HealProvenance } from "./pipeline/generate.js";
import { makeGround } from "./pipeline/ground.js";
import { makePersist } from "./pipeline/persist.js";
import { makeProject, defaultPlacementPolicy, type PlacementPolicy, type ProjectDeps } from "./pipeline/project.js";
import { makeResolve, type ResolveDeps } from "./pipeline/resolve.js";
import { OutputModeResolver } from "./pipeline/output-mode.js";
import { makeValidate, type KitSchema, type ValidateDeps } from "./pipeline/validate.js";
import { DEFAULT_RENDER_KIT_SCHEMA } from "./pipeline/kit-schema.js";
import { createPlacementDecider, type PlacementDecider, type PlacementDeciderDeps } from "./placement/index.js";
import { buildCsp } from "./security/csp.js";
import { makeMaxTierResolver, type MaxTierResolverDeps } from "./budget/backstop.js";
import { runCodegenHeal, type CodegenHealOptions } from "./tiers/synthesis/codegen.js";
import type { HealEvent, HealOutcome } from "./tiers/synthesis/contracts.js";
import type { HealEventSink } from "./tiers/synthesis/events.js";
import type { SynthesisEscalationConfig } from "./tiers/synthesis/escalation-config.js";
import { ModelRouter } from "./tier-routing/model-routing.js";
import { distill, distillWithGrammar } from "./tiers/distill.js";
import { PromotionEngine } from "./tiers/promote.js";
import { selectPrebakeTargets } from "./tiers/tier0-prebake.js";
import { intentShape, TemplateRegistry } from "./tiers/select.js";
import { InMemoryTraceSink, type TraceSink } from "./trace/trace.js";
import type { GenerationTraceSink } from "./trace/structural-trace.js";
import { NoopTelemetry, type Telemetry } from "./trace/telemetry.js";
import { TrafficRecorder } from "./traffic/record.js";
import { rollup } from "./traffic/rollup.js";
import {
  artifactToCommit,
  resolveWarmSource,
  type ArtifactToCommitOptions,
  type CommitPort,
  type CommitResult,
  type WarmSource,
  type WarmFileReader,
} from "./traffic/write-back.js";
import { assertCommittedOnly } from "./tiers/tier0-prebake.js";
import { createRuntimePipeline } from "./background-tail/runtime-pipeline.js";
import type { RenderPipeline } from "./background-tail/contracts.js";
import { RenderTier } from "./types.js";
import type {
  CachePolicy,
  RenderPlan,
  RenderRequest,
  RouteManifest,
  TrafficArtifact,
} from "./types.js";

// ---------------------------------------------------------------------------
// Public surface types (runtime-api.ts contract).
// ---------------------------------------------------------------------------

/**
 * Declarative config for the human-render-path CSP + Trusted-Types response header (016 FR-013,
 * FR-006 runtime half; 026 FR-013). All fields OPTIONAL; the defaults emit the strict baseline policy.
 */
export interface CspHardeningConfig {
  /** Emit the `content-security-policy` header on `human-html` responses. DEFAULT `true` (NFR-004). */
  enabled?: boolean;
  /** The single Trusted-Types policy name the `trusted-types` directive allows. DEFAULT `ever-default`. */
  policyName?: string;
  /**
   * Extra `connect-src` hosts appended to the resolved placement profile's host allowlist (016 FR-006).
   * Each is normalised to a bare host; a wildcard/malformed entry is DROPPED, never widened (NFR-001).
   * `'self'` is always present regardless of this list.
   */
  extraConnectSrc?: string[];
}

/** Runtime-level configuration read from ever.yml at boot (declarative; never executable). */
export interface RuntimeConfig {
  /** Closed, ordered route manifest with optional private-document authorization (058). */
  documents?: DocumentHost;
  /** Opt exact document paths into negotiated responses with isolated private renders (058). */
  webRoutes?: WebRoutes;
  /** Per-route cache policy: exact-match-only, TTL, namespace, semantic threshold (§10, FR-022). */
  cachePolicy?: Record<string, unknown>;
  /** Per-tier model selection: small for classify/embed/Tier-2; large for Tier-3 (§12, FR-026). */
  tierModels?: Partial<Record<RenderTier, string>>;
  /** The committed traffic artifact the prebaker reads at warm (§8.1). */
  trafficArtifactPath?: string; // e.g. ".ever/traffic/"
  /** The route manifest (§11) — concrete + parameterized valid routes. */
  manifest?: RouteManifest;
  /** Optional model/kit version overrides; otherwise derived from the resolved providers. */
  modelVersion?: string;
  /** The validate stage's kit schema + safe-template fallback (feature 004 owns the schema). */
  validate?: ValidateDeps;
  /** Optional telemetry exporter; defaults to no-op. */
  telemetry?: Telemetry;
  /** Optional trace sink; defaults to an in-memory ring buffer. */
  traceSink?: TraceSink;
  /**
   * The STRUCTURAL OTel-trace sink (§76.2, FR-018). When supplied, the persist stage builds a
   * correlated span tree (`route.resolve` / `cache.lookup` / `ground.snapshot` / `agent.generate` /
   * `project.html` / `eval.sample` / `cache.write` + the agent subtree) for EVERY served request and
   * hands it to this sink — the `@ever-zero/e2e` plugin forwards it to `otel.record(trace)`. The runtime
   * never built these spans before. DEFAULT = absent ⇒ no structural trace is built and render is
   * byte-identical to before (FR-020, ABSENCE_DOES_NOT_BREAK_RENDER). The sink is invoked defensively
   * (try/catch) so it can never break the response. Creds-free: the offline provider fills a 0-cost
   * "offline" agent subtree; a live AI-SDK adapter that meters usage fills the real values.
   */
  onGenerationTrace?: GenerationTraceSink;
  /** Optional promotion thresholds. */
  promotion?: { distillThreshold?: number; prebakeThreshold?: number };
  /**
   * Post-gate PLACEMENT (026 §58.2). The project stage decides WHERE cleared output runs. By default
   * `createRuntime` binds a {@link createPlacementDecider} + the server-edge {@link defaultPlacementPolicy}
   * so placement is decided per request (default = server-edge, the prior behaviour). Override the
   * `decider` (e.g. to wire a client-runtime detector / PlacementEvent sink) and/or the `policy` (e.g.
   * to read per-route ever.yml opt-ins). Set `enabled: false` to skip the decision entirely.
   */
  placement?: {
    enabled?: boolean;
    decider?: PlacementDecider;
    deciderDeps?: PlacementDeciderDeps;
    policy?: PlacementPolicy;
  };
  /**
   * OUTPUT MODE (018-output-modes, FR-010): the author's "how interactive is the output" setting from
   * `ever.yml` (§61 Table 32 `output: site  # 'app' | 'mobile'`). When set, `createRuntime` wires it
   * into the project stage so the EFFECTIVE mode per route (global + an optional per-route override)
   * selects the lowering TARGET via the render kit's renderer registry — instead of the bare default
   * projection. Decision-free for the shipped `site`/`app` modes; an unshipped mode degrades safely
   * (the engine's `lower` returns `undefined` → the project stage falls back to the inert `site`
   * lowering, FR-014/Q1). DEFAULT = unset → the project stage lowers exactly as before (byte-identical),
   * so existing callers are unaffected. The runtime keeps modes as bare strings to stay decoupled from
   * any one kit's vocabulary (P8); the render kit owns the mode→renderer resolution via `RenderEngine.lower`.
   */
  output?: {
    /** The global output mode (e.g. "site" | "app" | "mobile"). Required to engage the wiring. */
    mode: string;
    /** An optional sub-mode for the global mode (e.g. an `app` engine's "islands" | "rsc"). */
    subMode?: string;
    /**
     * Per-route overrides (FR-003), longest-prefix matched like {@link cachePolicy}: a `{mode,subMode?}`
     * declared for "/app" applies to "/app/x" unless the latter declares its own. An override wins over
     * the global mode for the matching route (the `override?.mode ?? global` precedence).
     */
    routes?: Record<string, { mode: string; subMode?: string }>;
  };
  /**
   * The maxTier/budget BACKSTOP (§76.5). `createRuntime` binds a {@link makeMaxTierResolver} into the
   * generate stage's `maxTier` seam so the degrade backstop is reachable. DEFAULT = no cap (full
   * synthesis permitted, the prior behaviour). Pass `budgets` (+ optional `meter`/`degradeTier`) to
   * cap spend so a breached scope degrades a would-be Tier-3 synthesis to the cheap tier (§76.5).
   */
  budget?: MaxTierResolverDeps;
  /**
   * The Tier-3 CODEGEN SELF-HEALING loop (029 §9.3). `createRuntime` binds {@link runCodegenHeal} into
   * the generate stage's `codegenHeal` seam so the model's emitted code runs through the BOUNDED heal
   * loop on a Tier-3 miss: on a transpile/§58/sandbox failure the controller RE-PROMPTS with the EXACT
   * error and retries (N≈3, then a safe Tier-2 template fallback — never broken code, FR-007).
   * Previously `tier3-synthesis.ts` ran a plain `synthesize()` single pass with NO heal loop on this
   * path; this wiring puts `createHealController`/`synthesizeWithHeal` on the live request path.
   *
   * DEFAULT = the creds-free DEFAULT seams (a passthrough transpiler/sandbox + a §58 gate stand-in
   * that fails on a marked-bad plan). The real Oxc / §58 gate / Worker-WASM sandbox seams land in a
   * later wave — override `transpile`/`policyGate`/`sandbox` here when they arrive without touching
   * the generate stage. Set `enabled: false` to skip the loop entirely (the prior single-pass path).
   */
  heal?: {
    enabled?: boolean;
    /**
     * OBSERVABILITY sink for the heal loop's `HealEvent` stream (029 FR-012, §76.2 / 017). The loop
     * emits an event PER ATTEMPT and PER FALLBACK (attempt index, failing stage, error class, escalation
     * applied, final outcome); wiring this sink makes heal-rate (`healed / (healed + fallback)`) and
     * fallback-rate MEASURABLE by the eval/observability surface. Previously the live path defaulted the
     * loop's `emit` to a no-op, so these events were built + discarded on every deployment — the FR-012
     * gap. DEFAULT = absent ⇒ the prior no-op sink (byte-unaffected). A `heal.emit` override (the raw
     * seam knob) still wins; this named `events` field is the ergonomic runtime-config surface for it.
     *
     * The runtime GUARDS the sink so a misbehaving exporter never breaks the render (§15): a throwing
     * `events` callback is swallowed, matching the telemetry seam's fail-safe contract.
     */
    events?: HealEventSink;
    /**
     * The OPT-IN escalation config (029 FR-005/FR-005a). The declarative `synthesis.escalation` block —
     * `modelBumpOnLastAttempt` + `strongerModel` + temperatures — mapped onto the loop's escalation
     * policy via the governance bridge (`escalationPolicyFromConfig`). Previously the runtime dropped this
     * config and the loop always ran the hardcoded default, so `modelBumpOnLastAttempt` was NOT
     * operator-reachable end-to-end (the FR-005a gap). DEFAULT = absent ⇒ temperature-only, NO model bump
     * (the reproducible default, §25 key preserved). A `heal.policy` override (a fully-formed policy) wins.
     */
    escalation?: SynthesisEscalationConfig;
  } & CodegenHealOptions;
  /**
   * SECURITY HARDENING of the human render path (016 FR-013 + the runtime half of FR-006/Acceptance-9,
   * NFR-004; 026 FR-013). `createRuntime` binds a strict `Content-Security-Policy` + Trusted-Types
   * RESPONSE-HEADER builder ({@link import('./security/csp.js').buildCsp}) around the project stage so a
   * served `human-html` response carries `require-trusted-types-for 'script'`, `trusted-types
   * <policyName>`, the constitutional `frame-src 'none'` no-iframe floor (FR-017), and a `connect-src`
   * built from the resolved placement profile's host allowlist (016 FR-006). Previously NO shipped
   * builder set a CSP header on the human path (the 016 spec's own "Known gaps").
   *
   * DEFAULT = ENABLED (NFR-004 — hardening on by default; Trusted Types is Chromium-enforced-only and
   * harmless elsewhere). Disabling MUST be explicit (`csp.enabled: false`). Purely additive: a response
   * gains a `content-security-policy` header; existing clients that ignore it are byte-for-byte
   * unaffected, and a non-human audience (agent-md/json, mcp, crawler) is never given the header.
   */
  security?: {
    csp?: CspHardeningConfig;
  };
  /**
   * SPECULATIVE PRE-GENERATION (§11, FR-030). When enabled, `createRuntime` constructs a
   * {@link SpeculativePreGenerator} and taps it onto the `request:served` demand signal so that once a
   * route is HOT (≥ `demandThreshold` served) the runtime speculatively pre-generates each manifest-
   * eligible RESOLVED next link the served plan emitted — pre-filling the cache so the follow-on live
   * navigation is an instant Tier-1 (L1) hit (FR-030). Previously `ManifestResolver.preGenerate`
   * existed but was NEVER consulted on the hot path; this wiring puts it on the live serve path.
   *
   * Every guarantee from {@link import('./links/pre-generate.js').SpeculativePreGenerator} holds:
   * the tap is fire-and-forget and side-effect-only so it NEVER blocks the response (Principle 4,
   * NFR-006); each pre-gen runs detached behind a synthetic origin + user-agent so a speculation's
   * OWN served signal is SELF-EXCLUDED (no speculation off a speculation); and the fan-out is BOUNDED
   * (per-epoch dedupe + `maxPerServe` cap). Re-running a route is just another creds-free `handle()`
   * (FR-020), so it stays offline.
   *
   * DEFAULT = `enabled: false` — the runtime behaves EXACTLY as before (the seam is never consulted)
   * until a deployment opts in. Purely additive: existing callers are byte-for-byte unaffected.
   */
  speculation?: {
    /** Opt-in switch. DEFAULT `false` (the prior behaviour — the seam is not wired). */
    enabled?: boolean;
    /** Optional observability events fired per speculative pre-gen attempt (for tests/telemetry). */
    events?: SpeculationEvents;
  } & SpeculationConfig;
  /**
   * The PROGRESSIVE-INSTANT-HOME build-state port (030 FR-003, NFR-006). When supplied, a request for
   * a route this resolver reports `'building'` that MISSES the cache is served a stable, crawlable 200
   * SKELETON (never a 404/redirect, never a forced full synthesis) — the page resolves IN PLACE once
   * the background tail caches its live render (the URL is stable throughout). Back it with the
   * LocalDurableDriver's StepStore (a route with an unfinished step is `building`), or any source of
   * truth. The resolver may return a `{ state, intent }` so the skeleton carries a crawlable label.
   * DEFAULT = absent ⇒ the conductor behaves EXACTLY as before (every miss generates). Purely additive.
   */
  buildState?: BuildStateResolver;
  /**
   * COHORT PERSONALIZATION (032-personalization-cohorts, §56 / FR-037). When an `authSource` is bound,
   * the resolve stage derives the visitor class through the cohort chokepoint for an authenticated
   * session: consented claims → `toCohortSignals` (identity STRIPPED, FR-008) → a COARSE class whose
   * every field is a member of the closed `policy` bucket set (FR-006). The class is the ONLY
   * personalization dimension of the cache key (§10), so two members of the SAME coarse cohort SHARE a
   * render and a DIFFERENT cohort gets its own — while a crawler / anonymous request always collapses
   * to the SHARED canonical class (it never receives a personalized variant, FR-010). Identity-bearing
   * claims are request-scoped and NEVER reach the key. Two additional opt-in seams ride the same path:
   * `populationEstimator` enforces the coarseness FLOOR (FR-019 — a sparse class collapses to its parent
   * bucket before it keys the cache) and `enricher` folds best-effort bucketed partner hints with a
   * fail-open degrade (FR-020). Both DEFAULT to unset (no collapse / no enrichment — byte-identical).
   *
   * DEFAULT = unset → the resolve stage uses the bare coarse-role-header visitor class
   * (`x-ever-role`), byte-identical to before. Purely additive: existing callers are unaffected. The
   * auth source is swappable (an OIDC/OAuth adapter the runtime CONSUMES, never implements, P8).
   */
  cohort?: {
    /**
     * The request-scoped auth source: `(parsed) => AuthSession`. DEFAULT (unset) = anonymous, so cohort
     * derivation is inert and the class is the bare coarse-role-header class (the prior behaviour).
     */
    authSource?: ResolveDeps["authSource"];
    /**
     * The deployer-declared cohort policy (the finite bucket set + coarseness floor). DEFAULT =
     * `DEFAULT_COHORT_POLICY`. Only consulted when `authSource` yields claims.
     */
    policy?: ResolveDeps["cohortPolicy"];
    /**
     * The coarseness-FLOOR population seam (032 FR-019, NFR-003): `(vc) => number | undefined`. When
     * bound, a freshly-derived cohort class the estimator reports as below `policy.coarseness.minClassSize`
     * is COLLAPSED to its parent bucket BEFORE it keys the cache (de-anonymization defence). DEFAULT
     * (unset) = default-permissive: NO collapse ever, byte-identical to before. The runtime never counts
     * visitors itself — a deployer wires analytics / a k-anonymity table here (P8, consumed not implemented).
     */
    populationEstimator?: ResolveDeps["populationEstimator"];
    /**
     * The best-effort partner-API enrichment seam (032 FR-020): `(signals) => Promise<{ roleHint?, interestHint? }>`.
     * When bound, the already-stripped coarse signals are enriched (bounded timeout + fail-open degrade)
     * with ADDITIONAL bucketed hints; a down/slow/throwing partner is CAUGHT and the render proceeds on
     * the coarse thin-claims (§56 partner-API-down degrade). DEFAULT (unset) = no enrichment (byte-identical).
     * It returns ONLY bucketed hints, never a raw claim, so it can never re-introduce identity (FR-008).
     */
    enricher?: ResolveDeps["enricher"];
  };
  /**
   * SHADOW MODE (014-shadow-mode, §24.6 / FR-002 / FR-011 / FR-012 / R4 / R7). When a deployment selects
   * the `shadow` plugin (token `shadow`, ever.yml), the kernel hands `createRuntime` the booted plugin's
   * TOKEN-RESOLVED `ReverseProxyFront` + `CutoverController` here, and the runtime wraps the fixed
   * pipeline with the shadow-aware branch ({@link makeShadowHandle}): a PROMOTED (`cutover`) route is
   * served by Ever Zero (the runtime's own `handle`, origin retained as fallback, FR-011/FR-012); a
   * NON-cut-over route falls through to the byte-faithful origin proxy (`ReverseProxyFront.handle`,
   * FR-002/AS-1/NFR-007/R7); and a cut-over route whose origin is unreachable serves the R4 last-good
   * render (`CutoverController.onOriginUnavailable`, NFR-006). The served response carries an
   * `x-ever-shadow` provenance header naming the arm that handled it.
   *
   * NFR-008 — TOKEN-RESOLVED, NO direct vendor import: the runtime never imports `@ever-zero/shadow`; the
   * proxy + controller are threaded in as the structural {@link ShadowRuntimeConfig} shapes the kernel
   * resolved from the `shadow` token (Constitution Principle 8). DEFAULT = unset → the runtime returns
   * the BARE conductor `handle` unchanged, so the request path is BYTE-IDENTICAL to a non-shadow
   * deployment (every existing runtime test still passes). Purely additive + opt-in.
   */
  shadow?: ShadowRuntimeConfig;
  /**
   * THE INSTRUCTION LAYER (041-agent-instructions; FR-001/FR-005/FR-007/FR-014; CON-001). When the
   * host supplies the 036 located `layout` view + an injected read-only `readBody` reader, `createRuntime`
   * folds the recognized instruction files (an identity file, a rules file, a duties file, a prompt-
   * template/framing file, the unified `AGENTS.md` agent sections, and the canonical writable sink
   * `.ever/instructions.md`) into ONE byte-stable {@link InstructionPreamble} ONCE at boot
   * (`assembleInstructionPreamble`) and threads it onto the generate stage so the LIVE Agent prepends
   * the authored identity/rules/duties + the sink as the leading, clearly-delimited `<instructions>`
   * block of its prompt — guidance about WHO/HOW, distinct from the grounded `<data>` block (Principle
   * 5; FR-013). The preamble is opaque to the runtime (it never interprets it, §75.3); the provider reads it.
   *
   * DEFAULT-ON BUT ZERO-COST WHEN EMPTY (FR-010): a greenfield repo with no instruction file of any kind
   * recognizes nothing, so the assembled preamble has empty text — the runtime treats that as ABSENT and
   * threads NOTHING onto the prompt, byte-identical to before. The layer is on by default (no token, no
   * plugin — always-on native behavior, NFR-005) yet adds nothing when there is nothing to add. Set
   * `enabled: false` to skip recognition/assembly entirely (the prior no-instruction path).
   *
   * Provide an ALREADY-ASSEMBLED `preamble` to bypass recognition/assembly (e.g. a host that assembled it
   * itself, or a test). Recognition rides the 036 `ProjectLayoutRef`; this feature owns ONLY the
   * instruction layer (CON-002). ABSENT (the whole `instructions` block) ⇒ no preamble (byte-identical).
   */
  instructions?: {
    /** Opt-out switch. DEFAULT `true` (default-on). `false` skips recognition/assembly entirely. */
    enabled?: boolean;
    /** The 036 located layout view — WHERE the instruction files live (`ProjectLayout.locate`). */
    layout?: ProjectLayout;
    /** Maps a located repo-relative path → its lazy `loadBody()` closure (the host supplies fs). */
    readBody?: (path: string) => () => Promise<string>;
    /** The already-parsed unified `AGENTS.md`; only its agent-routed sections enter assembly. */
    agentsDoc?: AgentsDocument;
    /** Which directory scope to assemble for (root agent or one sub-agent). Default 'root' (FR-015). */
    scope?: InstructionScope;
    /** An ALREADY-ASSEMBLED preamble; when present it wins and no recognition/assembly runs. */
    preamble?: InstructionPreamble;
  };
}

/** The result of serving one request (runtime-api.ts RenderResult). */
export interface RenderResult {
  body: ReadableStream<Uint8Array>;
  tier: RenderTier;
  cacheHit: "l1" | "l2" | "miss";
}

/**
 * The outcome of a {@link Runtime.warm} pass. `prebaked` is the number of routes successfully baked;
 * `attempted`/`failed` are ADDITIVE diagnostics (the prior shape was `{ prebaked }` only, so callers
 * reading `prebaked` are unaffected).
 */
export interface WarmResult {
  /** How many routes were successfully pre-baked into the cache. */
  prebaked: number;
  /** How many prebake targets were attempted in total. */
  attempted?: number;
  /** How many targets failed to prebake (a single failure never aborts the pass). */
  failed?: number;
  /**
   * Which demand source the head was ranked from: `"recorder"` (the in-process committed view, the
   * default) or `"committed-file"` (a committed `.ever/traffic/` artifact passed via {@link WarmOptions.source}).
   * ADDITIVE — absent on the prior `{ prebaked, attempted, failed }` shape; callers reading those are unaffected.
   */
  source?: "recorder" | "committed-file";
  /**
   * True when a committed-file source was supplied but was absent/corrupt/foreign, so the prebaker
   * degraded to an empty head (D4, FR-009) rather than failing. Absent on the recorder path.
   */
  degraded?: boolean;
}

/** Options for {@link Runtime.warm} (all optional; the defaults reproduce the prior recorder path). */
export interface WarmOptions {
  /**
   * Warm from a COMMITTED `.ever/traffic/` artifact instead of the in-process recorder (012 FR-005).
   * A string-bearing source ({@link WarmSource} `{ file }`/`{ url }`) passes through the no-DB guard
   * FIRST: a `postgres://`/`db://` source throws {@link import('./errors.js').WarmReachedDbError}
   * (FR-009/025); a `file://`/path is read + strict-validated; a corrupt/foreign file degrades to an
   * empty head (D4). `{ bytes }`/`{ contents }` are pre-read committed artifacts (no fs). DEFAULT =
   * absent ⇒ the recorder is the source (the prior behaviour — existing callers unaffected).
   */
  source?: WarmSource;
  /** Optional file-read seam for a `{ file }`/`{ url }` source (default `node:fs/promises`). Injectable for tests. */
  readFile?: WarmFileReader;
}

/** The default model version when none is configured — invalidates on a model/prompt change (§10). */
export const DEFAULT_MODEL_VERSION = "0";

/** The synthetic origin the prebaker renders behind (never a real host — §8.1, NFR-007). */
export const PREBAKE_ORIGIN = "https://prebake.local";

/** The user-agent the prebaker marks its synthetic requests with, for trace attribution. */
export const PREBAKE_USER_AGENT = "ever-prebaker";

/** The runtime instance — a conductor, not a capability owner (runtime-api.ts Runtime). */
export interface Runtime {
  /** Serve one request through the fixed pipeline. No AgentProvider call occurs on a cache hit. */
  handle(req: Request): Promise<Response>;
  /**
   * Warm/prebake from the COMMITTED traffic artifact + COMMITTED data (never a production DB).
   * DEFAULT: ranks the head from the in-process recorder (the committed view in M1). Pass
   * `{ source }` to warm from a committed `.ever/traffic/` file instead — guarded against a DB URL
   * (FR-005/009/025). Additive: existing `warm(manifest)` callers are unaffected.
   */
  warm(manifest: RouteManifest, options?: WarmOptions): Promise<WarmResult>;
  /** Roll recorded per-route demand into a versioned, diffable artifact (§8.1, FR-014). */
  rollupTraffic(): Promise<TrafficArtifact>;
  /**
   * Roll up demand and PERSIST it to `.ever/traffic/` via the supplied commit port (§8.1, FR-003/004).
   * The runtime never names a git vendor (Constitution P8): the caller passes `commit` — any `git-*`
   * adapter's `commit()` (e.g. `IsomorphicDataPlane.commit`) satisfies the {@link CommitPort} shape.
   * Returns the {@link CommitResult} (the new sha + data-version). The committed file is the diffable,
   * reversible artifact a reviewer sees in `git log .ever/traffic/` (FR-004/011). Additive: existing
   * callers (handle/warm/rollupTraffic) are unaffected; this is a new opt-in method.
   */
  persistTraffic(commit: CommitPort, options?: ArtifactToCommitOptions): Promise<CommitResult>;
  /** Apply an invalidation (data tag / model / kit) against the cache (§10). Exposed for the loop. */
  invalidate(ev: InvalidationEvent): Promise<{ invalidated: number }>;
  /** The runtime's hook bus — consumers tap demand/trace/promotion events (the TPR signal). */
  readonly hooks: RuntimeHookable;
  /**
   * The FR-030 speculative pre-generator (§11), present ONLY when `config.speculation.enabled` is set.
   * Tapped onto `request:served` so a hot route's eligible next links are speculatively pre-generated
   * off the hot path. Exposed (additively) so the speculation loop is observable/awaitable — e.g. a
   * deterministic test awaits {@link SpeculativePreGenerator.settle}, or a cache-invalidation handler
   * calls {@link SpeculativePreGenerator.reset}. `undefined` when speculation is disabled (the default).
   */
  readonly speculation?: SpeculativePreGenerator;
  /**
   * The REAL background-tail {@link RenderPipeline} over this runtime's own `handle` (030 FR-009/010).
   * The 030 progressive-instant-home tail builds each non-home route through THIS pipeline so the
   * "same machinery as a foreground request" claim holds — no second renderer (FR-009). A tail build
   * renders behind the prebake origin/UA, drains the body (so the §10 cache fill lands), and maps the
   * response to a `BuildOutcome` (`live` | `fell-back`). Wire it to `enqueueTail`/`runInstantHomeTurn`
   * instead of a fake. Always present (it only closes over `handle`); ADDITIVE — existing callers
   * ignore it. See {@link createRuntimePipeline}.
   */
  readonly backgroundPipeline: RenderPipeline;
}

// ---------------------------------------------------------------------------
// createRuntime
// ---------------------------------------------------------------------------

/**
 * Construct a runtime from boot-resolved providers + config. The kernel calls this once; the
 * returned Runtime re-resolves nothing per request (§75.3).
 */
export function createRuntime(providers: ResolvedProviders, config: RuntimeConfig = {}): Runtime {
  // --- The request-path AGENT FACET (035-runtime-provider, FR-003). Resolve it ONCE here (the kernel
  //     already decided the active runtime at boot, §75.3) — never per request. When `providers.runtime`
  //     is present the facet comes FROM THE ACTIVE RUNTIME (`provider.requestFacet(handle)`); otherwise
  //     it is the bare `providers.agent`, BYTE-IDENTICAL to before (NFR-001, acceptance #8). For the
  //     native runtime `requestFacet` returns the EXACT agent it wrapped, so wiring it in adds no
  //     hot-path cost. The synthesis stages (generate + the Tier-3 heal loop) close over THIS facet so
  //     the pipeline never knows which runtime produced it (FR-002/FR-003, acceptance #2). ---
  const agentFacet = agentFacetFor(providers);

  // --- Versions: cache-key fields; kit from the engine, model from config/agent (§10). ---
  const kitVersion = providers.render.kitVersion;
  const modelVersion = config.modelVersion ?? DEFAULT_MODEL_VERSION;
  const versions = { modelVersion, kitVersion };

  // --- Core runtime-owned machinery (NOT swappable; this IS the core, §55, §75.3). ---
  const hooks = createRuntimeHooks();
  const telemetry = config.telemetry ?? new NoopTelemetry();
  const traceSink = config.traceSink ?? new InMemoryTraceSink();

  // --- ACTIVE-RUNTIME OBSERVABILITY (035-runtime-provider, FR-012). When an active runtime was wired
  //     (`providers.runtime`), emit a ONE-SHOT span at construction naming WHICH runtime is active + its
  //     booted handle kind + its capabilities, against the existing (no-op-by-default) telemetry seam.
  //     This composes with the pipeline's per-request spans without touching the hot path. DEFAULT =
  //     NoopTelemetry ⇒ zero overhead / byte-identical to before; absent `providers.runtime` ⇒ no span
  //     (the native-default-without-wiring path is unchanged). Emitting is defensive — a misbehaving
  //     exporter can never break construction (mirrors the runtime's `withSpan` discipline, §15). ---
  if (providers.runtime) {
    try {
      const caps = providers.runtime.provider.capabilities;
      const span = telemetry.startSpan("runtime.active", {
        handleKind: providers.runtime.handle.kind,
        request: caps.request,
        sessions: caps.sessions?.provided ?? false,
        channels: caps.channels?.provided ?? false,
        schedules: caps.schedules?.provided ?? false,
      });
      span.end();
    } catch {
      /* observability must never break construction (FR-012; absent/failed sink = prior behaviour) */
    }
  }

  // --- THE INSTRUCTION LAYER (041-agent-instructions; FR-007/FR-014). Fold the recognized authored
  //     instruction files (identity/rules/duties/framing + the unified AGENTS.md agent sections + the
  //     canonical writable sink `.ever/instructions.md`) into ONE byte-stable preamble ONCE at boot, then
  //     thread it onto the generate stage so the LIVE Agent prepends it as the leading <instructions>
  //     block of its prompt (distinct from grounded data — Principle 5). DEFAULT-ON BUT ZERO-COST WHEN
  //     EMPTY (FR-010): a greenfield repo recognizes nothing ⇒ the assembled preamble has empty text ⇒
  //     it is treated as ABSENT and threaded onto NOTHING (byte-identical to before). The assembly is
  //     async; createRuntime is sync, so we resolve it into a HOLDER the generate stage reads through a
  //     getter — the kernel decided the layout at boot, so this never recomputes per request (§75.3).
  //     A pre-assembled `config.instructions.preamble` wins (no recognition/assembly). `enabled: false`
  //     skips the layer entirely. ABSENT `config.instructions` ⇒ no preamble (byte-identical). ---
  const instructionsCfg = config.instructions;
  const instructionsEnabled = instructionsCfg?.enabled ?? true;
  // The boot-resolved preamble holder. A non-empty-text preamble is threaded; an empty-text one (the
  // greenfield / zero-cost case) is left undefined so the prompt call is byte-identical to before.
  let instructionPreamble: InstructionPreamble | undefined;
  // The AWAITABLE assembly resolver for the layout+readBody boot path (041 FR-008 determinism). Bound
  // ONLY when the layer resolves through recognition+fs-reads (an async assembly); the generate stage
  // AWAITS it ONCE before the first prompt so the FIRST render deterministically observes the assembled
  // preamble even when `readBody` settles after createRuntime returns (the async-boot RACE fix). ABSENT
  // for the pre-assembled `config.instructions.preamble` path, which stays fully synchronous.
  let resolveInstructionPreamble: (() => Promise<InstructionPreamble | undefined>) | undefined;
  if (instructionsEnabled && instructionsCfg) {
    if (instructionsCfg.preamble) {
      instructionPreamble = instructionsCfg.preamble.text.trim().length > 0 ? instructionsCfg.preamble : undefined;
    } else if (instructionsCfg.layout && instructionsCfg.readBody) {
      const layout = instructionsCfg.layout;
      const readBody = instructionsCfg.readBody;
      // Kick off the assembly at boot (recognize → precedence → assemble) but HOLD the promise instead of
      // firing-and-forgetting: the generate stage awaits it before the first prompt so no early render
      // races an unresolved preamble (the FR-008 determinism fix). Defensive: a failed assembly must
      // never break the render — it resolves to ABSENT (the prior FR-010 floor behaviour).
      const assembly: Promise<InstructionPreamble | undefined> = assembleInstructionPreamble({
        layout,
        readBody,
        ...(instructionsCfg.agentsDoc ? { agentsDoc: instructionsCfg.agentsDoc } : {}),
        ...(instructionsCfg.scope ? { scope: instructionsCfg.scope } : {}),
      })
        .then((preamble) => {
          // An empty-text preamble (no instruction file recognized) stays ABSENT (zero-cost, FR-010).
          const resolved = preamble.text.trim().length > 0 ? preamble : undefined;
          // Reflect the settled value onto the holder so the getter also observes it once resolved.
          instructionPreamble = resolved;
          return resolved;
        })
        .catch(() => {
          /* an assembly failure leaves the layer absent — never breaks the render (FR-010 floor) */
          return undefined;
        });
      // The generate stage awaits this ONCE (cache-once) before threading — never a per-request re-fold.
      resolveInstructionPreamble = () => assembly;
    }
  }

  const policies = new PolicyResolver(config.cachePolicy ?? {});
  const twoLayer = new TwoLayerCache(providers.cache, providers.grounding);

  const registry = new TemplateRegistry();
  const router = new ModelRouter(config.tierModels ?? {});
  const singleFlight = new SingleFlight<GenerateOutput>();
  const promotion = new PromotionEngine(config.promotion ?? {});
  const recorder = new TrafficRecorder();

  if (config.documents && (config.webRoutes || config.shadow || config.manifest)) {
    throw new TypeError("A document application owns its route manifest and request dispatch");
  }
  const manifest = config.documents?.table.manifest ??
    new ManifestResolver(config.manifest ?? { version: "0", routes: [] });

  // --- Placement (026 §58.2): the post-gate WHERE-does-cleared-output-run decider, bound around
  //     the project stage. DEFAULT = the server-edge policy (prior behaviour). A consumer can disable
  //     it, swap the decider (e.g. with a client-runtime detector / PlacementEvent sink), or override
  //     the policy to read per-route ever.yml opt-ins — without touching the project stage. ---
  const placementEnabled = config.placement?.enabled ?? true;
  const placementDecider: PlacementDecider | undefined = placementEnabled
    ? config.placement?.decider ?? createPlacementDecider(config.placement?.deciderDeps ?? {})
    : undefined;
  const placementPolicy: PlacementPolicy = config.placement?.policy ?? defaultPlacementPolicy;

  // --- Security hardening (016 FR-013): the strict human-render-path CSP + Trusted-Types RESPONSE
  //     HEADER builder, bound around the project stage. DEFAULT = ENABLED (NFR-004). It runs ONLY for
  //     a `human-html` audience; a non-human audience (agent-md/json, mcp, crawler) is never given the
  //     header (it would be meaningless / could break a machine consumer). `connect-src` reflects the
  //     resolved placement profile's host allowlist (FR-006) — sourced from config `extraConnectSrc`
  //     (the runtime PlacementProfile carries no hosts field today; threading it there is the D9
  //     surface-consolidation decision). `frame-src 'none'` is the constitutional no-iframe floor
  //     (FR-017). DEFAULT off is opt-in only — disabling MUST be explicit. ---
  const cspEnabled = config.security?.csp?.enabled ?? true;
  const cspBuilder: ProjectDeps["csp"] | undefined = cspEnabled
    ? (ctx) => {
        // Only a human browser surface gets a CSP header — never a machine audience (FR-013 is the
        // human render path). A missing audience is treated as non-human (no header) — fail-safe.
        if (ctx.request?.audience !== "human-html") return undefined;
        const cspConfig = config.security?.csp;
        return buildCsp({
          ...(cspConfig?.policyName ? { trustedTypesPolicy: cspConfig.policyName } : {}),
          ...(cspConfig?.extraConnectSrc ? { connectSrc: cspConfig.extraConnectSrc } : {}),
        });
      }
    : undefined;

  // --- Output mode (018-output-modes, FR-010): resolve the effective lowering target per route from
  //     the author's `output:` setting (global + per-route override). DEFAULT = unset → no resolver,
  //     so the project stage lowers exactly as before (byte-identical). When set, the project stage's
  //     `outputModeFor` selects the renderer via the kit's registry (RenderEngine.lower). ---
  const outputModeResolver = config.output ? new OutputModeResolver(config.output) : undefined;

  // --- Budget backstop (§76.5): bind the maxTier resolver into the generate stage so the
  //     denial-of-wallet degrade is REACHABLE on the live path. DEFAULT = no cap (full synthesis). ---
  const maxTierResolver = makeMaxTierResolver(config.budget ?? {});

  // --- Tier-2 constrained-decode binding (§8, Constitution P3). Resolve the render-kit schema ONCE
  //     (the same one the validate stage uses) so the Tier-2 fill can derive a grammar that bounds the
  //     small-model fill to the kit. And keep ONE representative plan per recurring shape so the 1→2
  //     distill loop can extract a REAL template BODY + grammar from it (not just a binding).
  //     PRECEDENCE (P3 core-renderschema): the resolved render ENGINE's OWN advertised Standard Schema
  //     wins when present (its per-catalog schema is richer than the runtime default), then an explicit
  //     `config.validate.kitSchema`, then DEFAULT_RENDER_KIT_SCHEMA — see {@link resolveKitSchema}.
  //     This is the SAME schema threaded into the validate gate below, so the grammar and the gate
  //     agree on what a valid IR is. ---
  const resolvedKitSchema = resolveKitSchema(providers.render, config.validate);
  const sampleByShape = new Map<string, RenderPlan>();

  // --- Tier-3 CODEGEN heal loop (029 §9.3): bind the bounded self-healing loop into the generate
  //     stage's `codegenHeal` seam so the model's emitted code is RE-PROMPTED with the exact
  //     transpile/§58/sandbox error and retried (N≈3, then a safe Tier-2 fallback) on the live miss
  //     path. Previously tier3-synthesis ran a plain single-pass `synthesize()` with no heal loop; the
  //     seam now reaches `createHealController`/`synthesizeWithHeal`. DEFAULT = the creds-free seams. ---
  const healEnabled = config.heal?.enabled ?? true;
  // The GUARDED heal-event sink (029 FR-012, §76.2 / 017). When a host wired `config.heal.events`
  // (or the raw `emit` seam), forward every HealEvent to it — so heal-rate + fallback-rate are actually
  // measurable — but SWALLOW a throwing exporter so observability can never break the render (§15,
  // matching the telemetry seam's fail-safe contract). Absent ⇒ no sink threaded (the prior no-op).
  const healEventSink: HealEventSink | undefined = config.heal?.events ?? config.heal?.emit;
  const guardedHealEmit: ((event: HealEvent) => void) | undefined = healEventSink
    ? (event) => {
        try {
          healEventSink(event);
        } catch {
          /* a misbehaving heal-event exporter must never affect the render (§15, FR-012) */
        }
      }
    : undefined;
  const codegenHeal:
    | ((request: RenderRequest, plan: RenderPlan, provenance?: HealProvenance) => Promise<HealOutcome>)
    | undefined = healEnabled
    ? (request, plan, provenance) =>
        runCodegenHeal(agentFacet, request, plan, {
          // Thread the resolved kit Output schema onto the heal loop's AgentProvider reaches (the
          // RE-PROMPT regenerate call + the Tier-2 exhaustion fallback fill) so a real adapter / the
          // OfflineAgent completes those turns instead of throwing "missing kit outputSchema" (007
          // FR-004/FR-013, otherwise the synthesis path could not complete). `resolvedKitSchema` IS a StandardSchemaV1 (the validate
          // stage's KitSchema). A config-supplied `heal.outputSchema` still wins (spread below).
          outputSchema: resolvedKitSchema,
          ...(config.heal ?? {}),
          // Route the heal loop's per-attempt + per-fallback HealEvents to the guarded observability
          // sink (FR-012) — previously the loop's `emit` defaulted to a no-op on the live path, so these
          // events were built and discarded. Threaded AFTER the spread so it wins over the raw `emit`.
          ...(guardedHealEmit ? { emit: guardedHealEmit } : {}),
          // Thread the REAL per-request §10 versions onto the healed artifact's cache key (§10, §13.1)
          // so it is keyed by its TRUE provenance, never a `dv`/`mv` placeholder. A config-supplied
          // `heal.cacheKey` (an explicit pin) still wins over the request-derived versions.
          ...(provenance ? { cacheKey: { ...provenance, ...config.heal?.cacheKey } } : {}),
        })
    : undefined;

  // --- Demand-hook wiring (the TPR signal loop, §8.1, §8). The recorder folds every served
  //     request; the promotion engine observes the shape and may emit a cheaper-tier promotion. ---
  hooks.hook("request:served", (signal: DemandSignal) => {
    recorder.record(signal);
    const promo = promotion.observe(signal.tier, signal.routeKeyFamily, signal.route);
    if (promo) {
      void hooks.callHook("promotion:emitted", promo);
      // 1→2 distillation: register a template so the next matching miss picks Tier-2. When a
      // representative plan for the shape was captured, extract a REAL template BODY from it and
      // derive the constrained-decode GRAMMAR (bounded to the kit, P3); otherwise register the
      // binding-only template (the prior behaviour) so the selector still routes to Tier-2.
      if (promo.fromTier === RenderTier.CachedGen && promo.toTier === RenderTier.TemplateFill) {
        const shape = shapeFromFamily(signal);
        const sample = sampleByShape.get(shape);
        if (sample) {
          // distillWithGrammar is async (it probes the kit schema); fire-and-forget off the hot path.
          void distillWithGrammar(shape, versions, registry, sample, resolvedKitSchema).catch(() => {
            // A malformed sample must not break the request: fall back to the binding-only template.
            distill(shape, versions, registry);
          });
        } else {
          distill(shape, versions, registry);
        }
      }
      // 2→0 prebake: mark the route so the next warm bakes it (FR-013).
      if (promo.toTier === RenderTier.Prebaked) {
        recorder.markPrebakeCandidate(signal.route);
        // Emit the declared `route:prebake-candidate` hook (012 FR-020/027) — the demand-curve
        // crossing the prebake threshold. Previously the hook was declared but never called: the
        // recorder flagged the candidate + `promotion:emitted` fired, but this dedicated seam was
        // dead. Fire-and-forget at PERSIST (like the others), carrying the route's just-flagged
        // RouteDemand (markPrebakeCandidate ran first, so `prebakeCandidate` is true in the payload).
        // The hook is additive: a route with no recorded demand yields no payload, so we skip it.
        const demand = recorder.get(signal.route);
        if (demand) void hooks.callHook("route:prebake-candidate", demand);
      }
    }
  });

  // --- Cohort personalization (032 §56, FR-037): bind a cohort-aware resolve stage when an auth
  //     source is configured. The resolve stage then derives the visitor class through the cohort
  //     chokepoint for an authenticated session (claims → coarse class; identity stripped, FR-008),
  //     while a crawler/anon collapses to the shared canonical class (FR-010). DEFAULT = unset → the
  //     stage is OMITTED so the conductor uses the bare module resolve (byte-identical to before). ---
  const resolveStage = config.cohort
    ? makeResolve({
        ...(config.cohort.authSource ? { authSource: config.cohort.authSource } : {}),
        ...(config.cohort.policy ? { cohortPolicy: config.cohort.policy } : {}),
        // FR-019 coarseness-floor + FR-020 partner-enrichment seams: threaded only when a deployer
        // wires them; unbound ⇒ no collapse / no enrichment (byte-identical to before, additive).
        ...(config.cohort.populationEstimator
          ? { populationEstimator: config.cohort.populationEstimator }
          : {}),
        ...(config.cohort.enricher ? { enricher: config.cohort.enricher } : {}),
      })
    : undefined;

  // --- The eight stage closures, each bound to a resolved provider (§75.3). ---
  const stages: BoundStages = {
    // Bind the cohort-aware resolve stage ONLY when configured (FR-037); else omit it so the conductor
    // falls back to the bare module resolve — byte-identical to before (existing callers unaffected).
    ...(resolveStage ? { resolve: resolveStage } : {}),
    ground: makeGround(providers.grounding),
    cache: makeCacheProbe(twoLayer, policies, versions),
    generate: makeGenerate({
      // The request-path facet from the ACTIVE RUNTIME (035 FR-003) — `providers.agent` when no
      // runtime is wired (byte-identical), else `runtime.provider.requestFacet(handle)` (the native
      // runtime returns the EXACT agent, so the hot path is unchanged either way; NFR-001).
      agent: agentFacet,
      registry,
      router,
      singleFlight,
      versions,
      // Bind the maxTier/budget BACKSTOP into generate (§76.5). Previously unwired — the resolver is
      // now reachable so a breached cap degrades a would-be Tier-3 synthesis to the cheap tier.
      maxTier: maxTierResolver.maxTier,
      // Bind the Tier-3 CODEGEN heal loop (§9.3) into generate. Previously unwired — tier3-synthesis
      // ran a plain single-pass synthesize(); the loop now re-prompts with the EXACT error and retries
      // (N≈3, then a safe Tier-2 fallback) on the live miss path. `undefined` when disabled.
      ...(codegenHeal ? { codegenHeal } : {}),
      // Bind the render-kit schema so a Tier-2 fill against a body-bearing template derives + binds the
      // constrained-decode GRAMMAR — bounding the small-model fill to the kit (Constitution P3).
      kitSchema: resolvedKitSchema,
      // Capture one representative plan per shape so the 1→2 distill loop extracts a REAL body (§8).
      recordSample: (shape, plan) => sampleByShape.set(shape, plan),
      // Bind the 041 instruction-layer preamble onto generate (FR-014). A GETTER reads the boot-resolved
      // HOLDER so a preamble that lands after construction (the async assembly) is reflected on the live
      // path WITHOUT re-binding the stage. ABSENT (the greenfield zero-cost case) ⇒ `undefined` ⇒ the
      // tier calls are byte-identical to before (FR-010). The getter is a pure read (no recompute, §75.3).
      get instructionPreamble(): InstructionPreamble | undefined {
        return instructionPreamble;
      },
      // Bind the AWAITABLE assembly resolver for the layout+readBody boot path (041 FR-008): the generate
      // stage awaits it ONCE before the first prompt so the FIRST render deterministically threads the
      // assembled preamble even when `readBody` settles after construction (the async-boot RACE fix).
      // ABSENT for the pre-assembled path ⇒ the synchronous getter above wins, byte-identical to before.
      ...(resolveInstructionPreamble ? { resolveInstructionPreamble } : {}),
    }),
    // Inject the resolved render-kit schema so the validate stage runs a REAL Standard-Schema check
    // (not the `ir != null` M0 fallback) — an invalid plan is rejected. Precedence (P3 core-
    // renderschema): the resolved render ENGINE's OWN advertised `schema` (its richer per-catalog
    // schema) wins, then a consumer-supplied `config.validate.kitSchema` (feature 004's full catalog),
    // then DEFAULT_RENDER_KIT_SCHEMA. Reuses the `resolvedKitSchema` computed above so the validate
    // gate and the Tier-2 grammar derivation agree on the SAME schema.
    validate: makeValidate(withResolvedKitSchema(config.validate, resolvedKitSchema)),
    project: makeProject({
      render: providers.render,
      manifest,
      layoutSchema: resolvedKitSchema,
      // Wire the placement decider + policy around projection (026 §58.2). Default = server-edge.
      placement: placementDecider,
      placementPolicy,
      // Wire the strict CSP + Trusted-Types header builder around projection (016 FR-013). Default =
      // enabled, human-html only. `undefined` when disabled (no header recorded — prior behaviour).
      ...(cspBuilder ? { csp: cspBuilder } : {}),
      // Wire the OUTPUT-MODE resolver (018, FR-010): the author's `output:` setting selects the
      // lowering target per route via the kit's renderer registry (RenderEngine.lower). Bound ONLY
      // when `config.output` is set; otherwise omitted so the project stage lowers as before.
      ...(outputModeResolver
        ? { outputModeFor: (ctx) => outputModeResolver.modeFor(ctx.request?.route ?? "/") }
        : {}),
    }),
    persist: makePersist({
      cache: twoLayer,
      policies,
      traceSink,
      hooks,
      versions,
      // Thread the STRUCTURAL OTel-trace sink (§76.2, FR-018) when a host wired one; absent ⇒ the
      // persist stage builds no structural trace (the prior behaviour, FR-020).
      ...(config.onGenerationTrace ? { onGenerationTrace: config.onGenerationTrace } : {}),
    }),
  };

  const handle = makeConductor({
    stages,
    telemetry,
    hooks,
    ...(config.webRoutes ? { webRoutes: { ...config.webRoutes } } : {}),
    ...(config.documents ? { documents: config.documents } : {}),
    // 030 FR-003: bind the build-state port so a still-building route serves a skeleton on a cache
    // miss (opt-in; absent ⇒ no skeleton path, byte-identical to before). The prebaker/tail's own
    // synthetic build requests (PREBAKE_USER_AGENT) bypass the skeleton so they render the route for
    // real — they are what resolves the `building` state.
    ...(config.buildState ? { buildState: config.buildState, prebakeUserAgent: PREBAKE_USER_AGENT } : {}),
  });

  // --- Speculative pre-generation wiring (§11, FR-030). OPT-IN. When enabled, construct the
  //     SpeculativePreGenerator (its `preGenerate` seam re-runs a route through the SAME conductor —
  //     creds-free, FR-020) and TAP it onto the `request:served` demand signal. The persist stage
  //     already forwards the served plan's manifest-RESOLVED next-route `links` + the request's
  //     `userAgent` on that signal, so the pre-generator reads eligible candidates off the hot path
  //     WITHOUT the conductor knowing about it, and SELF-EXCLUDES its own synthetic UA. The tap is
  //     side-effect-only (it schedules detached tasks and returns) so it NEVER blocks the response
  //     (Principle 4). Previously `ManifestResolver.preGenerate` was built but never consulted on the
  //     hot path; this is the wiring that closes FR-030. DEFAULT = disabled (the prior behaviour). ---
  let speculation: SpeculativePreGenerator | undefined;
  if (config.speculation?.enabled) {
    const { enabled: _enabled, events, ...speculationConfig } = config.speculation;
    speculation = new SpeculativePreGenerator({
      manifest,
      // The re-run seam: pre-generate one route by running it through the conductor (creds-free).
      preGenerate: handle,
      config: speculationConfig,
      ...(events ? { events } : {}),
    });
    // Tap the served-request demand signal. `onServed` is synchronous + side-effect-only — it folds
    // demand and SCHEDULES detached pre-gen tasks, never awaiting them, so a slow/failing speculation
    // cannot stall or fail the response. A speculation's own synthetic served signal is self-excluded.
    const pregen = speculation;
    hooks.hook("request:served", (signal: DemandSignal) => {
      pregen.onServed(signal);
    });
  }

  // The REAL background-tail pipeline over `handle` (030 FR-009/010) — the ONE place the tail's
  // "same machinery" claim becomes true. Closes over the bound `handle` + the §10 versions; the tail
  // (enqueueTail / runInstantHomeTurn) renders each route through this instead of a fake.
  const backgroundPipeline = createRuntimePipeline(handle, {
    kitVersion: versions.kitVersion,
    dataVersion: config.manifest?.version ?? DEFAULT_MODEL_VERSION,
  });

  // --- Shadow-mode request branch (014 §24.6, FR-002/FR-011/FR-012/R4/R7). OPT-IN. When a deployment
  //     selects the `shadow` plugin, wrap the conductor with the shadow-aware branch so a cut-over
  //     route is served by Ever Zero, a non-cut-over route proxies byte-faithfully to the origin, and a
  //     cut-over route whose origin is down serves the R4 last-good render. The branch wraps ONLY the
  //     PUBLIC `handle` — every INTERNAL re-render (the bare `handle` closed over by speculation, the
  //     background-tail pipeline, and `warm`'s prebake loop below) keeps using the bare conductor, so a
  //     prebake/tail/speculation render is a genuine Ever Zero render of the route (never proxied to origin).
  //     The proxy + controller are TOKEN-RESOLVED by the caller (NFR-008 — no vendor import here).
  //     DEFAULT = unset → the public handle IS the bare conductor (byte-identical to before). ---
  const servedHandle = config.shadow ? makeShadowHandle(handle, config.shadow) : handle;

  return {
    handle: servedHandle,
    hooks,
    backgroundPipeline,
    ...(speculation ? { speculation } : {}),

    async warm(routeManifest: RouteManifest, options: WarmOptions = {}): Promise<WarmResult> {
      // Resolve the demand artifact to bake the head from. DEFAULT: the in-process recorder (the
      // committed view in M1 — the prior behaviour). When `options.source` is given, warm from a
      // COMMITTED `.ever/traffic/` file instead: the no-DB guard (`assertCommittedOnly`) runs FIRST
      // on a string source so a `postgres://`/`db://` throws WarmReachedDbError BEFORE any read
      // (FR-009/025); a corrupt/foreign file degrades to an empty head (D4, FR-009). MUST NOT reach a DB.
      let artifact: TrafficArtifact;
      let degraded = false;
      const sourceKind: "recorder" | "committed-file" = options.source ? "committed-file" : "recorder";
      if (options.source) {
        const resolved = await resolveWarmSource(options.source, {
          assertSource: assertCommittedOnly,
          ...(options.readFile ? { read: options.readFile } : {}),
        });
        artifact = resolved.artifact;
        degraded = resolved.degraded;
      } else {
        artifact = rollup(recorder, promotion);
      }
      const targets = selectPrebakeTargets(artifact, routeManifest);

      let prebaked = 0;
      let failed = 0;
      for (const target of targets) {
        // Pre-generate each target through the same pipeline so it becomes an L1 hit on first live
        // request. Following a route is just another RenderRequest (FR-020). We synthesize a GET.
        const url = `${PREBAKE_ORIGIN}${target.route}`;
        try {
          const res = await handle(
            new Request(url, { headers: { "user-agent": PREBAKE_USER_AGENT } }),
          );
          // Drain the body so the persist stage's cache-fill completes before the next target;
          // otherwise the warm could finish before the cache is written for the last route(s).
          await res.text().catch(() => {});
          prebaked++;
        } catch {
          // A single route failing to prebake must not abort the whole warm.
          failed++;
        }
      }
      return {
        prebaked,
        attempted: targets.length,
        failed,
        source: sourceKind,
        ...(options.source ? { degraded } : {}),
      };
    },

    async rollupTraffic(): Promise<TrafficArtifact> {
      return rollup(recorder, promotion);
    },

    async persistTraffic(
      commit: CommitPort,
      options: ArtifactToCommitOptions = {},
    ): Promise<CommitResult> {
      // Roll up the live demand, lower it to a facts-only commit (one diffable JSON file under
      // `.ever/traffic/`, NFR-003), and hand it to the host's commit port. Honor a configured
      // artifact directory when the caller did not override it (§8.1, runtime.ts trafficArtifactPath).
      const artifact = rollup(recorder, promotion);
      const opts: ArtifactToCommitOptions =
        options.dir === undefined && options.path === undefined && config.trafficArtifactPath
          ? { ...options, dir: config.trafficArtifactPath }
          : options;
      return commit(artifactToCommit(artifact, opts));
    },

    async invalidate(ev: InvalidationEvent): Promise<{ invalidated: number }> {
      // On a model/kit bump, also prune templates pinned to the old versions (§10).
      if (ev.cause === "model" || ev.cause === "kit") {
        registry.prune(versions.modelVersion, versions.kitVersion);
      }
      return invalidate(providers.cache, ev, hooks);
    },
  };
}

/** Reconstruct the intent shape for distillation from a demand signal. */
function shapeFromFamily(signal: DemandSignal): string {
  return intentShape(signal.route, Object.keys(signal.intent.filters ?? {}));
}

/**
 * Resolve the effective render-kit Standard Schema the validate gate checks a plan's IR against
 * (§13, §55 step 5, FR-009), applying the P3 core-renderschema precedence:
 *
 *   resolvedEngine.schema  ??  config.validate.kitSchema  ??  DEFAULT_RENDER_KIT_SCHEMA
 *
 * The resolved render ENGINE may now advertise its OWN per-catalog Standard Schema on the new
 * `RenderEngine.schema` field (@ever-zero/core lifecycle/index.ts; feature-004 owns the IR). That schema
 * is strictly richer than the runtime's conservative default — e.g. it rejects an off-catalog node
 * the default would wave through — so when present it WINS and the gate validates against the kit's
 * real schema. An explicit `config.validate.kitSchema` (a full feature-004 catalog passed by the
 * deployer) is next, and the conservative {@link DEFAULT_RENDER_KIT_SCHEMA} is the floor.
 *
 * NO REGRESSION: when the engine advertises NO `schema` and the consumer injected NO `kitSchema`,
 * this returns exactly {@link DEFAULT_RENDER_KIT_SCHEMA} — byte-identical to the prior behaviour.
 */
function resolveKitSchema(
  render: ResolvedProviders["render"],
  validate: ValidateDeps | undefined,
): KitSchema {
  return render.schema ?? validate?.kitSchema ?? DEFAULT_RENDER_KIT_SCHEMA;
}

/**
 * Merge a PRE-RESOLVED render-kit schema into the validate deps so the validate stage runs a REAL
 * Standard-Schema check (§55 step 5, FR-009). The `schema` is the {@link resolveKitSchema} result —
 * already honouring the engine.schema → config.kitSchema → default precedence — so the validate gate
 * and the Tier-2 grammar derivation share the SAME schema. A consumer-supplied `safeTemplate` is
 * preserved. Purely additive: the only change vs. the no-kit path is that `kitSchema` is now present.
 */
function withResolvedKitSchema(
  validate: ValidateDeps | undefined,
  schema: KitSchema,
): ValidateDeps {
  return { ...(validate ?? {}), kitSchema: schema };
}

/** Re-export so policy types resolve from one place. */
export type { CachePolicy, RouteManifest };
/** Re-export to keep the family helper available alongside the runtime. */
export { routeKeyFamily };
