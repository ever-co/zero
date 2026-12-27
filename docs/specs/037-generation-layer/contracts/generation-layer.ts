/**
 * Contract: Generation / materialization layer — `MaterializationProviderRef`.
 *
 * Feature: 037-generation-layer (the keystone). A native provider seam that compiles a
 * code-free data repo of declarative facts into a SELECTED runtime's required artifacts
 * (including code) ON DEMAND: deterministic templating where a 1:1 fact->artifact map
 * exists, constrained AI generation (the same engine that renders the web) where it does
 * not, plus byte-for-byte `copy` for portable skills. Output is eval-gated and born
 * `Untrusted` until the policy gate clears it; cached by `(target, dataVersion, seed)`;
 * cache-only by default with opt-in commit as a marked artifact; regenerated on fact
 * change. Generation fires ONLY when a code-shaped target is selected in `ever.yml`; the
 * native runtime needs zero generated code.
 *
 * Constitution: Principle 1 (facts, never code — generated `.ts` is a build
 * artifact), Principle 3 (probabilistic planning, deterministic output — pinned by seed),
 * Principle 4 (cache-first), Principle 6 (sandboxed; policy gate before anything executes),
 * Principle 8 (everything swappable behind a typed seam), Principle 9 (selected by token in
 * `ever.yml`; secrets by name), Principle 10 (committed artifacts reviewable & reversible).
 *
 * Generic, native phrasing only: a "materialization target" is a code-shaped guest runtime
 * or an export adapter, named by an opaque id (e.g. "runtime:a" / "export:b"). NO product
 * names appear here.
 *
 * LOAD-BEARING INVARIANT: a generated artifact is a build artifact, never a fact — it is
 *   produced only when a code-shaped target is opted in, is born `Untrusted` and cannot be
 *   run/cached-as-good/committed until BOTH the eval gate (typecheck + the runtime's own
 *   validator [+ golden before commit]) AND the policy gate clear it, is keyed and replayed
 *   on `(target, dataVersion, seed)` so the hot path never regenerates, and NEVER overwrites
 *   a user-authored file (generation fills only manifest gaps).
 *
 * Illustrative TypeScript, not an implementation. Shapes only; signatures over real Ever Zero
 * types (`Untrusted<T>`, `AgentProvider`/`GenOpts`, `StandardSchema`, `ProviderRef`,
 * `CacheProvider`). `defineToken` / `ProviderRef<T>` follow the existing seam pattern
 * (`packages/plugin/src/tokens.ts`, `packages/core/src/tokens.ts`).
 */

import type {
  Untrusted,
  AgentProvider,
  GenOpts,
  StandardSchema,
  ProviderRef,
  CacheProvider,
} from "@ever-zero/core";

// ---------------------------------------------------------------------------
// The seam token (proposed) — minted exactly like every other ProviderRef.
// Exactly one materialization provider wins per environment; resolved once at
// boot by @ever-zero/kernel; selected by token in ever.yml (Principle 8, Principle 9).
// ---------------------------------------------------------------------------

/** `defineToken<MaterializationProvider>('ever.materialize')` — proposed. */
export declare const MaterializationProviderRef: ProviderRef<MaterializationProvider>;

// ---------------------------------------------------------------------------
// Targets & manifests (Steps 1) — a target declares WHAT it needs; pure.
// ---------------------------------------------------------------------------

/** Opaque, generic target id. No product names. */
export type TargetRef = string; // e.g. "runtime:a" | "export:b"

export type GeneratorHint = "deterministic" | "ai" | "copy";

export type ArtifactKind =
  | "agent-entry" // the runtime's agent entry module (default-export shape)
  | "tool-module" // a typed tool module
  | "channel-module" // an inbound-channel module
  | "connection-module" // an external-connection module
  | "schedule-module" // a scheduled-task module
  | "sandbox-module" // a sandbox-selection module
  | "instructions" // the assembled identity/instructions artifact
  | "skill-copy" // a portable SKILL.md (+ assets) copied VERBATIM
  | "route-handler" // an optional HTTP route/guard handler
  | "framework-prompt"; // a single export-adapter artifact

export type FactSource =
  | "config"
  | "instructions"
  | "tool"
  | "skill"
  | "subagent"
  | "schedule"
  | "sandbox"
  | "connection";

/** A precise pointer to ONE fact this artifact depends on. Never points at code. */
export interface FactRef {
  readonly source: FactSource;
  readonly key: string; // e.g. "tools/search" | "agent.model" | "sandbox"
}

/**
 * The load-bearing work-list unit. `dataVersion` is undefined after Step 1 and STAMPED
 * in Step 2 once `sourceFacts` are read (see `computeDataVersion`).
 */
export interface ArtifactDescriptor {
  readonly path: string; // target-relative output path
  readonly kind: ArtifactKind;
  readonly generatorHint: GeneratorHint; // a HINT: 'ai' may downgrade to 'deterministic';
  //          'copy' may NEVER upgrade (hard zero-translation).
  readonly required: boolean; // true iff the runtime's validator fails without it
  readonly sourceFacts: readonly FactRef[]; // the EXACT fact subset (not the whole repo)
  readonly dataVersion?: string; // stamped in Step 2
}

export interface ArtifactManifest {
  readonly target: TargetRef;
  readonly artifacts: readonly ArtifactDescriptor[];
  /** A sub-agent is modeled as a NESTED manifest, not a flat descriptor. */
  readonly nested?: readonly ArtifactManifest[];
}

/** Read-only projection a target may see at manifest time — shape/presence, not content. */
export interface TargetContext {
  readonly layout: ResolvedLayoutView; // from ProjectLayoutRef (feature 036)
  readonly config: { readonly model?: string; readonly sandbox?: string };
  readonly capabilities: ReadonlySet<string>; // e.g. "channels" | "schedules" (presence)
}

/** Placeholder for the feature-036 resolved-layout view (which concept resolved where). */
export interface ResolvedLayoutView {
  /** `where('skill','triage')` -> the resolved origin, or undefined if absent. */
  where(source: FactSource, key: string): string | undefined;
}

// ---------------------------------------------------------------------------
// Facts (Step 2) — gather, normalize, hash. `dataVersion` is per-artifact.
// ---------------------------------------------------------------------------

export interface FactEntry {
  readonly ref: FactRef;
  readonly bytes: Uint8Array; // normalized content (LF-only, trimmed)
  readonly hash: string; // sha256 of bytes — the unit of dataVersion
  readonly origin: string; // where ProjectLayoutRef resolved it (logged)
}

export interface FactBundle {
  readonly entries: ReadonlyMap<string, FactEntry>; // keyed by `${source}:${key}`
}

/** Thrown when a `sourceFacts` ref has no `FactBundle` entry (manifest/gather mismatch). */
export declare class MissingFactError extends Error {
  constructor(refKey: string, artifactPath: string);
}

/**
 * The per-artifact content hash: sha256 over kind + hint + ONLY this artifact's
 * sourceFacts (sorted). NOT a whole-repo hash, NOT a git SHA. This is what gives the
 * cache locality (edit one fact -> regenerate one artifact).
 */
export declare function computeDataVersion(
  d: ArtifactDescriptor,
  bundle: FactBundle,
): string;

// ---------------------------------------------------------------------------
// The target contract — Step 1 (pure) + the Step-4 validator hook.
// ---------------------------------------------------------------------------

export interface MaterializationTarget {
  readonly id: TargetRef;
  /** STEP 1 — PURE over TargetContext: reads presence/shape, never fact bytes. */
  declareManifest(ctx: TargetContext): ArtifactManifest;
  /** STEP 4 (L2) — invoke the runtime's OWN validator via its public CLI; never reimplement. */
  validate?(built: readonly BuiltArtifact[], ctx: TargetContext): Promise<ValidationReport>;
}

export interface BuiltArtifact {
  readonly descriptor: ArtifactDescriptor;
  readonly bytes: Uint8Array;
}

export interface ValidationReport {
  readonly ok: boolean;
  readonly diagnostics: string; // verbatim validator output (retry grounding)
}

// ---------------------------------------------------------------------------
// The provider — Steps 3 (generate), 5 (cacheKey). Output born Untrusted.
// ---------------------------------------------------------------------------

export interface MaterializeKey {
  readonly target: TargetRef; // disambiguates same-facts -> different targets
  readonly dataVersion: string; // per-artifact content hash
  readonly seed: number; // generation seed (reproducibility + cache dim)
  readonly artifactPath: string; // one cache entry PER artifact
  readonly kitVersion?: string; // constrained-decoding kit version (AI path)
}

export interface MaterializedArtifact {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly provenance: Provenance;
}

export interface MaterializationProvider {
  /** STEP 1 — the selected target's required-artifacts manifest. */
  requiredArtifacts(target: TargetRef, ctx: TargetContext): ArtifactManifest;
  /**
   * STEP 3 — produce the artifacts. Deterministic templating where a 1:1 map exists,
   * constrained AI generation (the web-render engine) where not, `copy` for skills.
   * Output is born `Untrusted` and stays so until the policy gate clears it (Principle 6).
   */
  materialize(
    facts: FactBundle,
    target: TargetRef,
  ): Promise<Untrusted<MaterializedArtifact[]>>;
  /** STEP 5 — the cache key; reuses CacheProviderRef; hot path never regenerates. */
  cacheKey(target: TargetRef, dataVersion: string, seed: number): MaterializeKey;
}

// ---------------------------------------------------------------------------
// The AI path — the SAME seam that renders the web (no second codegen engine).
// ---------------------------------------------------------------------------

/** A resolved tool fact (declarative YAML spec OR a `0`-chat-learned record) + schemas. */
export interface ResolvedTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: StandardSchema<unknown>;
  readonly outputSchema: StandardSchema<unknown>;
  readonly relevantFacts: readonly string[]; // grounded, never invented (Principle 5)
  readonly tsModuleSchema: StandardSchema<unknown>; // the typed-TS Output schema
}

/**
 * Illustrative AI-path call: a tool spec -> an Untrusted Output whose plan is a typed
 * module. It is `AgentProvider.generate` with a TS-typed `outputSchema` + a code-shaped
 * `target` in providerOptions — the SAME call the runtime makes on a cache-miss render.
 * Reuse, don't grow a second model-calling subsystem.
 */
export declare function generateTypedTool(
  agent: AgentProvider, // resolved AgentProviderRef (the same engine)
  spec: ResolvedTool,
  seed: number, // GenOpts.seed — reproducible + cacheable (Principle 3)
): ReturnType<AgentProvider["generate"]>;

// A sketch of the GenOpts the AI path binds (illustrative).
export interface MaterializeGenOpts extends GenOpts {
  readonly seed: number; // required on the AI path
  readonly providerOptions: {
    readonly target: string; // constrain to the runtime's typed shape
    readonly outputSchema: StandardSchema<unknown>;
  };
}

// ---------------------------------------------------------------------------
// The eval gate (Step 4) — layered, ordered; clears NOTHING by itself.
// The policy gate (core/src/policy/gate.ts) clears the Untrusted brand.
// ---------------------------------------------------------------------------

export type EvalLayer = "typecheck" | "runtime-validate" | "golden";

export interface ValidatorResult {
  readonly kind: EvalLayer;
  readonly tool: string; // 'tsc' | the runtime's validator id | golden suite id
  readonly ok: boolean;
  readonly detail?: string; // first failure, truncated; full log in the cache entry
}

export interface EvalPass {
  readonly ok: true;
  readonly artifacts: readonly MaterializedArtifact[]; // STILL Untrusted until policy gate
  readonly ran: readonly EvalLayer[];
  readonly provenance: Provenance;
}

export interface EvalReject {
  readonly ok: false;
  readonly layer: EvalLayer; // the FIRST layer that failed
  readonly diagnostics: string; // verbatim output — the retry grounding
  readonly blocking: true; // eval failures always block
  readonly provenance: Provenance;
}

export type EvalVerdict = EvalPass | EvalReject;

export interface EvalOpts {
  readonly requireGolden: boolean; // raised by commit / risk tier
  readonly maxRetries: number; // bounded AI retry budget
  readonly strictness: "baseline" | "raised"; // tiers may raise; NEVER lower L1/L2
}

export interface EvalGate {
  /** Runs L1 (typecheck) -> L2 (the runtime's validator) -> L3 (golden) in order. */
  evaluate(
    cand: Untrusted<MaterializedArtifact[]>,
    target: TargetRef,
    opts: EvalOpts,
  ): Promise<EvalVerdict>;
}

// ---------------------------------------------------------------------------
// Provenance (Step 6 + audit) — what `0 why <artifact>` reads.
// ---------------------------------------------------------------------------

/** Export-adapter targets only: honest per-element lossiness. */
export type FidelityMap = ReadonlyMap<string, "full" | "partial" | "absent">;

export interface Provenance {
  readonly target: TargetRef;
  readonly artifact: string;
  readonly dataVersion: string;
  readonly seed: number;
  readonly path: "det" | "ai";
  readonly generator: string; // template id (det) OR model ref (ai)
  readonly sourceFacts: readonly string[];
  readonly validators: readonly ValidatorResult[];
  readonly learnedInChat?: string; // `0`-chat session id, if learned there
  readonly fidelity?: FidelityMap; // export adapters only
  readonly status: "Untrusted" | "Trusted"; // gate verdict
  readonly timestamp: string; // ISO-8601
}

// ---------------------------------------------------------------------------
// Orchestration sketch (illustrative) — bounded retry, never silently ship.
// A failing artifact is NEVER cached as good, run, or committed.
// ---------------------------------------------------------------------------

export interface GatePass {
  readonly kind: "pass";
  readonly artifacts: readonly MaterializedArtifact[];
}

/**
 * Illustrative: probe the cache; on a hit return cached bytes (no generate, no gate);
 * on a miss generate, run the eval gate then the policy gate, and only a GatePass may be
 * cached/written. On reject: bounded retry with the validator's error as grounding ->
 * gated deterministic skeleton -> hard error (logged), in that fixed order.
 */
export declare function materializeArtifact(
  provider: MaterializationProvider,
  cache: CacheProvider,
  evalGate: EvalGate,
  facts: FactBundle,
  target: TargetRef,
  descriptor: ArtifactDescriptor,
  seed: number,
  opts: EvalOpts,
): Promise<GatePass>;

// ---------------------------------------------------------------------------
// The ever.yml config shape (proposed) — declarative, all optional, secrets by name.
// Validated by generation-layer.schema.json. Omit `runtime` -> native -> no codegen.
// ---------------------------------------------------------------------------

export interface MaterializeEvalConfig {
  readonly typecheck?: "always"; // L1 — cannot be disabled
  readonly runtimeValidate?: "always"; // L2 — cannot be disabled
  readonly golden?: "off" | "on-commit" | "always"; // L3 — default on-commit
}

export interface MaterializeConfig {
  readonly commit?: boolean; // default false (cache-only)
  readonly seed?: number; // part of the cache key
  readonly eval?: MaterializeEvalConfig;
  readonly regenerate?: "on-fact-change" | "manual"; // default on-fact-change
  readonly maxRetries?: number; // bounded AI retry budget
}

export interface RuntimeCodegenConfig {
  readonly outDir?: string; // configurable output folder; default a gitignored dir
}

export interface GenerationEverConfig {
  /** Selects a code-shaped guest target by NAME; omit for native (no codegen). */
  readonly runtime?: TargetRef;
  readonly codegen?: RuntimeCodegenConfig; // nested under `runtime:` in ever.yml
  readonly materialize?: MaterializeConfig;
  /** Secrets referenced BY NAME only (Principle 9) — e.g. { model: "MODEL_API_KEY" }. */
  readonly secrets?: Readonly<Record<string, string>>;
}
