/**
 * @ever-zero/export-core — VENDORED spec contract (046-export-adapters).
 *
 * Copied from `docs/specs/046-export-adapters/contracts/export-adapters.ts`. The spec copy is
 * AUTHORITATIVE; this vendored copy and the spec copy MOVE TOGETHER (repo rule: source never reaches
 * into `docs/specs/`). The ONLY deviations from the verbatim spec text are import REWIRING (FR-002,
 * the spec note "Spec contracts are vendored, not imported"):
 *   - the illustrative `./generation-layer.js` (037) import is rewired to the REAL `@ever-zero/core`
 *     seam types (`TargetRef`, `FidelityMap`, `ArtifactManifest`, `ArtifactDescriptor`,
 *     `ArtifactKind`, `MaterializationTarget`, `TargetContext`, `BuiltArtifact`, `ValidationReport`);
 *   - the illustrative `./cli-agent-verbs.js` (042) `ExportReport` import is rewired to the LOCAL
 *     042 placeholder in `./export-report.js` (042 is NOT yet landed — additive-later: when 042
 *     lands its `ExportReport` is authoritative and this placeholder is replaced; ADDITIVE, breaks
 *     nothing). Everything below this header is the verbatim contract text.
 *
 * Role: this file fixes the WHAT of the export-adapter surface (the named-target enum, the ten agent
 * elements, the honest fidelity shapes, the adapter contract, the accumulating registry seam, the
 * least-privilege needs, and the honest report). Integration scope: the eight external frameworks
 * are named ONLY in this `@ever-zero/export-*` family (the integration-plugin exception).
 *
 * FR/CON: FR-002 (the target declares WHAT it needs), FR-009 (honest per-element fidelity),
 *   FR-012 (secrets by name), NFR-002 (honesty), NFR-004 (delegation — the adapter owns no engine),
 *   NFR-005 (no vendor edge crosses @ever-zero/core).
 */

// ── Referenced from @ever-zero/core / sibling features (owned there; NOT redefined) ────────────────
// Untrusted<T>          brand: a value that MUST clear the policy gate before use (P6).        (core)
// ProviderRef<T>        phantom-typed seam token; the type is compile-time only.               (core/plugin)
// TargetRef             opaque materialization-target id (here a concrete external id).        (037)
// FidelityMap           ReadonlyMap<string,'full'|'partial'|'absent'> — honest lossiness.     (037)
// ArtifactManifest      a target's required-artifacts list.                                    (037)
// ArtifactDescriptor    one required artifact (path, kind, hint, required, sourceFacts).       (037)
// ArtifactKind          the artifact category enum (incl. "framework-prompt", "skill-copy").   (037)
// MaterializationTarget id + declareManifest(ctx) [+ validate()]; an adapter IS one.           (037)
// TargetContext         read-only projection a target sees at manifest time (layout/caps).     (037)
// BuiltArtifact         { descriptor, bytes } — produced bytes handed to validate().           (037)
// ValidationReport      { ok, diagnostics } — a target's own-validator verdict (L2).           (037)
// ExportReport          what `0 export` reports (target, outDir, artifacts, fidelity, gated).  (042, local placeholder)
import type { Untrusted, ProviderRef } from "@ever-zero/core";
import type {
  TargetRef,
  FidelityMap,
  ArtifactManifest,
  ArtifactDescriptor,
  ArtifactKind,
  MaterializationTarget,
  TargetContext,
  BuiltArtifact,
  ValidationReport,
} from "@ever-zero/core"; // 037 (REAL seam types; rewired from the illustrative ./generation-layer.js)
import type { ExportReport } from "./export-report.js"; // 042 (LOCAL placeholder; rewired from ./cli-agent-verbs.js)

/* ─────────────────────────────────────────── the adapter registry (named, integration scope) */

/**
 * The concrete export targets in scope. UNLIKE the native specs (which use opaque ids like
 * "export:a"), this integration contract names the external frameworks — the `@ever-zero/export-*`
 * plugin exception. Each value is BOTH the npm package suffix
 * (`@ever-zero/export-<id>`) and the `0 export <id>` argument and the `MaterializationTarget.id`.
 * Niche/commercial targets (e.g. Lyzr) are deliberately absent (FR-001 out-of-scope).
 */
export type ExportTargetId =
  | "claude-code" //  Claude Code     — a portable agent project (instructions + Agent-Skills + MCP)
  | "openai" //       OpenAI Agents SDK — a Python Agents-SDK program (agent + typed tools)
  | "gemini" //       Gemini           — a Gemini-family agent/config artifact
  | "crewai" //       CrewAI           — a crew/agent definition (YAML/Python)
  | "cursor" //       Cursor           — editor agent rules/instructions
  | "copilot" //      GitHub Copilot   — repo instruction files Copilot reads
  | "codex" //        Codex            — a Codex agent artifact
  | "github"; //      GitHub Models    — a GitHub Models prompt/config artifact

/** A `TargetRef` (037) that is one of the named export ids. Keeps 037's opaque type compatible. */
export type ExportTarget = Extract<TargetRef, ExportTargetId> | ExportTargetId;

/** The fixed scope list — the adapters this feature ships (FR-001). Order is informational. */
export const EXPORT_TARGETS: readonly ExportTargetId[] = [
  "claude-code",
  "openai",
  "gemini",
  "crewai",
  "cursor",
  "copilot",
  "codex",
  "github",
] as const;

/* ─────────────────────────────────────────── the agent elements every adapter scores honestly */

/**
 * The canonical, FIXED agent ELEMENTS an adapter publishes fidelity over (FR-009). An Ever Zero agent's
 * facts map onto these; each adapter reports, per element, whether the target framework can express
 * it `full` / `partial` / `absent`. This list is the HONEST contract surface — an adapter MUST score
 * every element it is asked about and MUST NOT omit a lossy one (Principle 5). The set is exactly
 * the ten elements the spec fixes (FR-009); sub-agents and hooks are the commonly-lossy ones.
 */
export type AgentElement =
  | "instructions" // identity / instructions (always expressible somewhere)
  | "tools" //        tool contracts (+ bodies where the target needs code)
  | "skills" //       Agent-Skills SKILL.md modules (portable; often `full` via copy)
  | "subagents" //    sub-agents (frequently `partial`/`absent` — a most-dropped element)
  | "memory" //       persistent memory / state conventions
  | "hooks" //        lifecycle hooks (frequently `absent` — the most-dropped element)
  | "workflows" //    declarative step/workflow definitions
  | "channels" //     inbound messaging surfaces (usually `absent` — export is not a runtime)
  | "sandbox" //      sandbox / execution-environment selection
  | "model"; //       model selection / constraints

/** The fixed element catalog the fidelity map is keyed on (FR-009) — the exact ten the spec fixes. */
export const AGENT_ELEMENTS: readonly AgentElement[] = [
  "instructions",
  "tools",
  "skills",
  "subagents",
  "memory",
  "hooks",
  "workflows",
  "channels",
  "sandbox",
  "model",
] as const;

/** One element's honest verdict + a human reason for `partial`/`absent` (surfaced, never hidden). */
export interface ElementFidelity {
  readonly element: AgentElement;
  readonly level: "full" | "partial" | "absent";
  /**
   * REQUIRED when `level !== 'full'`: a one-line, truthful reason (e.g. "Copilot has no
   * scheduler"). It is reported verbatim by `0 export`; an adapter MUST NOT leave a lossy
   * element unexplained (Principle 5). For `full`, omit.
   */
  readonly note?: string;
}

/**
 * An adapter's STATIC, declared fidelity — what it CAN express, independent of any one repo.
 * `0 adapters`/`0 export --explain` reads this; the per-run `FidelityMap` (037, in `ExportReport`)
 * is the actual outcome for a specific agent and MUST be consistent with this declaration.
 */
export interface AdapterFidelity {
  readonly target: ExportTargetId;
  readonly elements: readonly ElementFidelity[]; // one entry per AgentElement the adapter scores
  /** Convenience projection into 037's `FidelityMap` shape (element -> level). */
  toFidelityMap(): FidelityMap;
}

/* ─────────────────────────────────────────── what each adapter declares (capabilities + shape) */

/**
 * The kinds an export adapter may emit. An adapter is dominated by `framework-prompt` (037) — a
 * single framework-native file — plus `skill-copy` for portable skills and, where the target is
 * a code framework (e.g. the OpenAI Agents SDK), `tool-module`/`agent-entry`. An adapter NEVER
 * emits artifacts INTO the data repo (Principle 1).
 */
export type ExportArtifactKind = Extract<
  ArtifactKind,
  "framework-prompt" | "skill-copy" | "tool-module" | "agent-entry" | "instructions"
>;

/** Whether the target is primarily a prose/config artifact or a code project (drives the manifest). */
export type ExportShape =
  | "prose" //   instruction/config files only (deterministic; e.g. cursor, copilot, github)
  | "skills" //  prose + copied Agent-Skills (e.g. claude-code)
  | "code"; //   a code project with typed tool/agent modules (AI path; e.g. openai, crewai)

/**
 * The static descriptor an `@ever-zero/export-*` plugin publishes for its target. It is the honest
 * "spec sheet" of the adapter: its id, the artifacts it emits, its dominant shape, its declared
 * fidelity, and its least-privilege footprint (export is local + creds-free by default).
 */
export interface ExportAdapterInfo {
  readonly target: ExportTargetId;
  /** The external framework's human name (integration scope — named here only). */
  readonly label: string; // e.g. "Claude Code", "OpenAI Agents SDK", "GitHub Models"
  /** The external framework's OSS license, stated honestly (integration framing). */
  readonly upstreamLicense?: string;
  readonly shape: ExportShape;
  readonly emits: readonly ExportArtifactKind[];
  readonly fidelity: AdapterFidelity;
  /**
   * Whether a creds-free deterministic export is possible end-to-end. Prose/skills adapters are
   * `true`; a `code` adapter's typed bodies use the AI path (creds-free only in the offline
   * deterministic-decode test mode). Reported honestly (Principle 5).
   */
  readonly deterministicOffline: boolean;
}

/* ─────────────────────────────────────────── the adapter contract (a 037 MaterializationTarget) */

/**
 * An export adapter IS a `MaterializationTarget` (037) with export-specific additions. It does
 * NOT generate, eval-gate, cache, or commit anything itself — the resolved `MaterializationProvider`
 * (037) does all of that; the adapter only (1) DECLARES its manifest, (2) optionally invokes the
 * external framework's OWN validator (L2) through that framework's PUBLIC CLI/SDK, and (3) reports
 * its honest fidelity. Confines every framework-specific detail to its own `@ever-zero/export-*` package
 * (no framework type leaks across `@ever-zero/core`).
 */
export interface ExportAdapter extends MaterializationTarget {
  /** The named export target id (overrides 037's opaque `id` with a concrete external id). */
  readonly id: ExportTarget;
  /** The static spec sheet (label, license, shape, declared fidelity). */
  readonly info: ExportAdapterInfo;

  /**
   * STEP 1 (037) — PURE over `TargetContext`: declare WHICH framework artifacts this agent needs,
   * reading only recognized-concept presence/shape (never fact bytes). The manifest is dominated
   * by one `framework-prompt`, plus `skill-copy` per portable skill and (code shapes) tool/agent
   * modules. All output paths are target-relative and land OUTSIDE the data repo.
   */
  declareManifest(ctx: TargetContext): ArtifactManifest;

  /**
   * STEP 4 (037, L2) — OPTIONAL: validate the built artifacts with the external framework's OWN
   * validator via its PUBLIC surface only (e.g. the framework's `validate`/`lint`/typecheck CLI).
   * Ever Zero NEVER reimplements a framework's validity rules (modularity-first). Absent => L1 typecheck
   * (where the artifact is code) + the policy gate still apply.
   */
  validate?(built: readonly BuiltArtifact[], ctx: TargetContext): Promise<ValidationReport>;

  /**
   * Compute the HONEST per-run fidelity for THIS agent's elements. Consistent with `info.fidelity`,
   * but may sharpen `full`->`partial`/`absent` for elements this specific agent actually uses that
   * the target cannot express. The result becomes the `FidelityMap` in the `ExportReport` (042).
   * It MUST NOT hide a dropped element (Principle 5).
   */
  fidelityFor(ctx: TargetContext): FidelityMap;
}

/* ─────────────────────────────────────────── the plugin seam (selection + least privilege) */

/**
 * `defineToken<ExportAdapter>('ever.export')` — proposed. Export adapters register against the
 * 037 `MaterializationProviderRef` as targets; this companion ref lets the resolved provider and
 * `0 export`/`0 adapters` DISCOVER the installed export adapters by id. Many adapters may be
 * installed at once (each is a distinct target id) — UNLIKE a `…ProviderRef` where exactly one
 * wins, the export registry is an accumulating set of opt-in targets (Principle 8/9).
 *
 * NOTE: the concrete token is minted in `./target.ts` (an export-toolkit COMPANION ref, NOT a core
 * seam — no vendor edge crosses @ever-zero/core, NFR-005). This declaration fixes its TYPE.
 */
export declare const ExportAdapterRef: ProviderRef<ExportAdapterRegistry>;

/** The accumulating set of installed export adapters; read-only, honest about what is present. */
export interface ExportAdapterRegistry {
  /** Every installed `@ever-zero/export-*` adapter, by id. */
  list(): readonly ExportAdapterInfo[];
  /** Resolve one adapter by id, or `undefined` if its plugin is not installed (honest, P5). */
  get(target: ExportTargetId): ExportAdapter | undefined;
}

/**
 * The least-privilege `needs` an `@ever-zero/export-*` plugin declares (Principle 9). Export is LOCAL
 * and creds-free by DEFAULT: it writes one output dir OUTSIDE the data repo and reads recognized
 * facts. A network host or a by-NAME secret is required ONLY for the opt-in `publish` leg (e.g.
 * pushing a GitHub Models config) — never for `0 export` itself.
 */
export interface ExportAdapterNeeds {
  /** Filesystem scope: the output dir (outside `.ever/`) the adapter writes; nothing else. */
  readonly filesystem: readonly string[];
  /** Network hosts — empty for a pure local export; populated only by an opt-in `publish` leg. */
  readonly network?: readonly string[];
  /** Secret NAMES (never values) — empty for local export; populated only by `publish` (P9). */
  readonly secrets?: readonly string[];
}

/* ─────────────────────────────────────────── the `0 export <target>` result (honest record) */

/**
 * The export-adapter view of an `0 export` outcome (042 `ExportReport`), narrowed to a named
 * target and carrying the framework label + per-element fidelity. It carries NO artifact bytes —
 * it points at where they were written (outside the data repo) and how trustworthy/lossy they are.
 * `gated` is true ONLY after BOTH the eval gate and the policy gate cleared every artifact (P6).
 */
export interface ExportAdapterReport extends ExportReport {
  readonly target: ExportTarget; // a named external id (e.g. "claude-code")
  readonly label: string; // the framework's human name (integration scope)
  /** Per-element honest fidelity for THIS run (the same data as `ExportReport.fidelity`, expanded). */
  readonly elements: readonly ElementFidelity[];
  /** Always false here — export is one-way; nothing was read back into the data repo (Principle 1). */
  readonly importedAnything: false;
}

/* ─────────────────────────────────────────── declarative selection (ever.yml, secrets by name) */

/**
 * The `ever.yml` `export:` block (PROPOSED) — purely declarative, all keys optional, secrets BY
 * NAME (Principle 9). Selecting an export target here is OPTIONAL sugar; `0 export <target>` works
 * from an installed adapter with zero config. Omitting `export:` changes NOTHING about the default
 * code-free path. The runtime-validated shape is `export-adapters.schema.json`.
 */
export interface ExportEverConfig {
  /** The default target for a bare `0 export` (optional; `0 export <target>` overrides). */
  readonly default?: ExportTargetId;
  /** Per-target overrides; all optional. */
  readonly targets?: Readonly<Partial<Record<ExportTargetId, ExportTargetConfig>>>;
}

export interface ExportTargetConfig {
  /**
   * Output directory for THIS target's artifact — ALWAYS outside the data repo; defaults to a
   * gitignored export dir (or 037's `runtime.codegen.outDir`). A path under `.ever/` is rejected:
   * a materialized export is never a fact (Principle 1). Schema-enforced.
   */
  readonly outDir?: string;
  /**
   * Commit the artifact as a clearly-marked generated artifact (reviewable like a lockfile,
   * Principle 10). Default false (cache-only). A commit raises the eval bar (golden before commit,
   * honored by 037).
   */
  readonly commit?: boolean;
  /** Generation seed — part of the materialization cache key `(target, dataVersion, seed)` (P3). */
  readonly seed?: number;
  /**
   * Opt-in `publish` leg ONLY (e.g. push a GitHub Models config to a remote). Off by default;
   * `0 export` itself never publishes. Secrets for it are referenced BY NAME under `secrets`.
   */
  readonly publish?: boolean;
  /** Secret NAMES (never values) for the opt-in publish leg only (Principle 9). */
  readonly secrets?: Readonly<Record<string, string>>;
}

/* ─────────────────────────────────────────── illustrative end-to-end sketch (no implementation) */

/**
 * Illustrative: how `0 export <target>` drives an adapter. RESOLVE the adapter from the registry;
 * DELEGATE manifest + generation + eval-gate + policy-gate + cache to the 037 provider; ATTACH the
 * adapter's honest fidelity; WRITE outside the data repo; RETURN the honest report. An unknown or
 * not-installed target is a typed failure, never a fabricated artifact (Principle 5). Nothing here
 * runs the exported artifact (it is `Untrusted` until a consumer clears the gate, P6) and nothing
 * reads a foreign artifact back into the data repo (export is one-way, P1).
 */
export declare function runExport(
  registry: ExportAdapterRegistry,
  target: ExportTargetId,
  ctx: TargetContext,
  opts?: ExportTargetConfig,
): Promise<Untrusted<ExportAdapterReport>>;

/**
 * Illustrative purity check an adapter's `declareManifest` must satisfy: every produced
 * `ArtifactDescriptor` points OUTSIDE the data repo and its `sourceFacts` reference FACTS only —
 * never a `.ts` and never a path under `.ever/` (Principle 1). A descriptor that violated this
 * would be a bug, exactly as in 037.
 */
export declare function assertExportDescriptor(d: ArtifactDescriptor): void;
