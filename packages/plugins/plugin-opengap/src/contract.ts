/**
 * @ever-zero/plugin-opengap — VENDORED contract shapes (045-opengap-recognition).
 *
 * VENDORED — `docs/specs/045-opengap-recognition/contracts/opengap-recognition.ts` is AUTHORITATIVE.
 * Source code NEVER imports from `docs/specs/`; these shapes are copied here so the plugin compiles
 * against a stable, package-local surface (repo rule: vendor the ACTUAL contract file).
 *
 * Two DELIBERATE divergences from the illustrative spec contract (both additive, documented here):
 *  - Divergence 1 (RECONCILED): `RiskTier`/`GovernancePosture` WERE in-plugin placeholders while
 *    feature 039 was unbuilt; 039 has now landed in `@ever-zero/core` (`packages/core/src/governance/`),
 *    so these types are now IMPORTED from `@ever-zero/core` and the in-plugin copies are removed. The
 *    reconciliation is additive — the public API surface (the `RiskTier` union + the re-exports) is
 *    unchanged for callers; the plugin still DEFINES no tier/posture/gate (039 owns those).
 *  - Divergence 2: `OpenGapConvention` is an IN-PLUGIN value object, NOT a core `Convention` member,
 *    because 036's `Convention` union is CLOSED (`packages/core/src/onramp/layout/types.ts:40`,
 *    `"ever" | "repo-root" | "filesystem"`) and detection is hard-coded in the kernel. A plugin
 *    cannot register a new `opengap` core `Convention` without editing `@ever-zero/core` (forbidden:
 *    breaks native phrasing + additive rules). The plugin layers a standard-specific mapping over
 *    036's already-landed generic `repo-root` recognition of the `agent.yaml`+`SOUL.md` pair.
 *
 * One additional binding correction vs the illustrative TS: it imports `EverPlugin` from
 * `@ever-zero/core`, but `EverPlugin` actually lives in `@ever-zero/plugin` — vendored accordingly.
 *
 * Role: the integration-plugin twin of `@ever-zero/deploy-vercel`. It RECOGNIZES the external OpenGap
 * open standard AS-IS (no file moved/renamed/rewritten) behind the native seams; it never vendors,
 * forks, or imports GitAgent's source. Opt-in: the native `.ever/` path stays the default.
 *
 * Refs: FR-001 (opt-in recognition), FR-006/FR-009 (compliance/risk-tier mapping; secrets by name),
 *   FR-007/FR-011 (runMode native default; code never required), CON-001 (no new token/extension
 *   point; no vendor dep), NFR (offline-deterministic recognition). Constitution P1/P5/P6/P8/P9/P10.
 */

import type {
  // 036 — the layout-recognition seam this plugin contributes a convention shape over.
  Concept,
  LayoutBinding,
  // 037 — the generation seam used only for code-shaped guest runtimes.
  ArtifactManifest,
  TargetRef,
  // core — the Untrusted brand.
  Untrusted,
  // 039 — the REAL native risk-tier governance types (reconciled; see below).
  RiskTier,
  GovernancePosture,
} from "@ever-zero/core";
// `EverPlugin` lives in @ever-zero/plugin (NOT @ever-zero/core as the illustrative contract states).
import type { EverPlugin } from "@ever-zero/plugin";

// ---------------------------------------------------------------------------
// Divergence 1 — RECONCILED (feature 039 has landed in @ever-zero/core).
// `RiskTier`/`GovernancePosture` were in-plugin placeholders while 039 was unbuilt; they now import
// the REAL types from `@ever-zero/core` (the `@ever-zero/core/governance` slice, surfaced on the flat barrel). The
// public API surface is unchanged for the union (`RiskTier`), and the plugin never CONSTRUCTS a
// `GovernancePosture` itself — it only flows the value through the injected `SelectPosture` seam (the
// real 039 engine when it lands; a scripted fake in tests). The plugin DEFINES no tier/posture/gate
// (039 owns the `TIER_POSTURE` table). Re-exported below so downstream package modules
// import these from one place (the same surface as before — additive, no caller change).
// ---------------------------------------------------------------------------

// Re-export consumed 036/037 + 039 types so downstream package modules import from one place.
export type {
  Concept,
  LayoutBinding,
  ArtifactManifest,
  TargetRef,
  Untrusted,
  EverPlugin,
  RiskTier,
  GovernancePosture,
};

// ---------------------------------------------------------------------------
// The recognized convention (an IN-PLUGIN shape — Divergence 2; NOT a core Convention)
// ---------------------------------------------------------------------------

/** The convention id this plugin layers over 036's generic `repo-root` recognition. */
export type OpenGapConventionId = "opengap";

/**
 * How a recognized concept is USED once bound to its as-is OpenGap path. Never includes a
 * "convert"/"move" strategy — recognition is read-only (LOAD-BEARING INVARIANT).
 */
export type ConceptStrategy =
  | "recognize" //   read the facts in place (memory/knowledge/workflows/tools-as-YAML)
  | "assemble" //    assemble instruction files into the native instruction set (041)
  | "copy" //        byte-for-byte (Agent-Skills SKILL.md — never generated)
  | "bridge" //      map onto an existing Ever Zero surface (hooks -> hook bus; mcp -> proto-mcp)
  | "materialize" // generate typed code via 037 (ONLY for a code-shaped guest runtime)
  | "map"; //        select an existing engine's behavior (compliance.risk_tier -> 039 posture)

/** One OpenGap file/folder -> Ever Zero concept binding (the per-concept map; a constant table). */
export interface ConceptMapping {
  readonly concept: Concept | "compliance"; // 045 adds `compliance` beyond the 036 concept set
  /** The standard's documented path(s), recognized AS-IS (e.g. `SOUL.md`, `memory/`, `tools/`). */
  readonly openGapPaths: readonly string[];
  readonly strategy: ConceptStrategy;
  /** Merge behavior with `.ever/` (036 semantics): exclusive (`.ever/` wins), dual, or union. */
  readonly merge: "exclusive" | "dual" | "union";
}

/**
 * The concrete OpenGap convention the plugin recognizes. The fingerprint is the standard's own
 * required pair; the convention is plugin-gated (counts ONLY when this opt-in plugin is enabled).
 * IN-PLUGIN value object (Divergence 2): it is NOT contributed to the closed core `Convention`
 * union; the plugin reads the repo AS-IS itself and produces an in-memory binding + report.
 */
export interface OpenGapConvention {
  readonly id: OpenGapConventionId;
  /** The standard's required pair signals an OpenGap repo (`agent.yaml` AND `SOUL.md`). */
  readonly fingerprint: { readonly requires: readonly ["agent.yaml", "SOUL.md"] };
  /** Always true: recognized only when `@ever-zero/plugin-opengap` is selected in ever.yml (opt-in). */
  readonly pluginGated: true;
  readonly concepts: readonly ConceptMapping[];
}

// ---------------------------------------------------------------------------
// `agent.yaml` read as FACTS (the standard's only strictly-schema'd file)
// ---------------------------------------------------------------------------

/** The disposition the plugin gives an `agent.yaml` field (it never claims a field it cannot honor). */
export type FieldDisposition = "honored" | "advisory" | "ignored";

/** Model constraints as the standard declares them (mapped onto the Agent model field + GenOpts). */
export interface OpenGapModelSpec {
  readonly preferred?: string; // e.g. "anthropic/claude-sonnet-4-6"
  readonly fallback?: readonly string[];
  readonly constraints?: {
    readonly temperature?: number;
    readonly max_tokens?: number;
    readonly top_p?: number;
  };
}

/**
 * The parsed, shape-validated `agent.yaml`, read as DECLARATIVE FACTS and NEVER transcribed to a
 * `ever.yml` on disk (P1). Unknown top-level keys are rejected by the standard's own schema
 * (`additionalProperties: false`) — reported, never invented.
 */
export interface OpenGapManifest {
  readonly name: string; // kebab-case ^[a-z][a-z0-9-]*$
  readonly version: string; // semver
  readonly description: string;
  readonly spec_version?: string; // default "0.1.0"
  readonly model?: OpenGapModelSpec;
  readonly runtime?: {
    readonly max_turns?: number;
    readonly temperature?: number;
    readonly timeout?: number;
  };
  readonly skills?: readonly string[];
  readonly tools?: readonly string[];
  readonly agents?: Readonly<
    Record<
      string,
      {
        readonly description?: string;
        readonly delegation?: {
          readonly mode?: "auto" | "explicit" | "router";
          readonly triggers?: readonly string[];
        };
      }
    >
  >;
  readonly extends?: string; // single git URL/path — resolved READ-ONLY, never rewrites the repo
  readonly dependencies?: readonly unknown[]; // mounted external agents — recognized, least-privilege
  readonly compliance?: OpenGapCompliance;
  readonly mcp_servers?: Readonly<Record<string, unknown>>; // v0.4 — bridge to proto-mcp where present
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly tags?: readonly string[];
  // a2a / registries / financial_governance / identity (v0.4): recognized, advisory (FieldDisposition).
}

// ---------------------------------------------------------------------------
// compliance/ -> the native risk-tier engine (feature 039). SEC only; extensible.
// ---------------------------------------------------------------------------

/**
 * The standard's `compliance{}` block. The plugin MAPS `risk_tier` onto the 039 engine and HONORS
 * `sec`; every other named framework is reported `partial` (the mechanism stays extensible — add as
 * a `047` package). The plugin defines NO tier, NO framework, NO gate (039 owns those).
 */
export interface OpenGapCompliance {
  /** Paper says `medium`, schema says `standard`; normalized to Ever Zero's `standard`. */
  readonly risk_tier?: "low" | "standard" | "medium" | "high" | "critical";
  readonly frameworks?: readonly string[]; // only `sec` is an Ever Zero built-in; others -> `partial`
  readonly enforcement?: "strict" | "advisory"; // mirrors the standard; `advisory` is the default
}

/** Normalize the standard's `risk_tier` onto Ever Zero's four-tier ladder. `medium` -> `standard`. */
export type ToRiskTier = (t: OpenGapCompliance["risk_tier"]) => RiskTier;

/** Map a recognized `risk_tier` onto the 039 posture (SELECT, never define — 039 owns the table). */
export type SelectPosture = (tier: RiskTier) => GovernancePosture;

// ---------------------------------------------------------------------------
// The `agent.yaml` -> DeclarativeSelection FRAGMENT the HOST passes to the kernel.
// ---------------------------------------------------------------------------

/**
 * The selection-relevant slice of a recognized `agent.yaml`, produced by `bridgeSelection`. It is a
 * FRAGMENT the HOST merges into its `DeclarativeSelection` (the kernel never opens `agent.yaml`). It
 * carries model preferred/fallback/constraints + runtime constraints, and secret REFERENCES BY NAME
 * only (P9) — never a secret value. `agent.yaml` declares no secrets today, so `secrets` is `{}`.
 */
export interface DeclarativeSelectionFragment {
  readonly model?: OpenGapModelSpec;
  readonly runtime?: OpenGapManifest["runtime"];
  /** Secret env-var NAMES only (P9). Empty for a vanilla `agent.yaml`. */
  readonly secrets?: Readonly<Record<string, string>>;
}

/** Produce the host `DeclarativeSelection` fragment from a recognized manifest. */
export type BridgeSelection = (manifest: OpenGapManifest) => DeclarativeSelectionFragment;

// ---------------------------------------------------------------------------
// The hook bridge (OpenGap hooks/ -> Ever Zero's hook bus). Recognize as data; gate before exec.
// ---------------------------------------------------------------------------

/** The standard's lifecycle events (~7). Unmapped ones are reported `partial`. */
export type OpenGapHookEvent =
  | "on_session_start"
  | "pre_query"
  | "user_prompt_submit"
  | "pre_tool_use"
  | "post_tool_use"
  | "post_response"
  | "on_error"
  | "on_session_end"
  | "agent_spawn"; // currently no native Ever Zero equivalent -> `partial`

/**
 * One bridged hook. A recognized hook SCRIPT executes ONLY behind Ever Zero's policy gate + sandbox
 * (P6); recognizing a hook NEVER runs it (P5). `allow|block|modify` maps onto the gate decision;
 * `fail_open:false` maps onto fail-closed gating.
 */
export interface HookBridge {
  readonly event: OpenGapHookEvent;
  readonly everEvent: string | undefined; // undefined => `partial` (unmapped), reported not dropped
  readonly disposition: "allow" | "block" | "modify";
  readonly failOpen: boolean; // false = enforcement (fail-closed gating)
}

// ---------------------------------------------------------------------------
// The honest recognition report (never silently fake)
// ---------------------------------------------------------------------------

export interface ConceptStatus {
  readonly concept: Concept | "compliance";
  readonly paths: readonly string[]; // the as-is OpenGap path(s) bound (>=1; >1 = dual/union)
  readonly strategy: ConceptStrategy;
}

/** A recognized-but-not-fully-mapped item, with an honest remedy (never a silent drop). */
export interface PartialItem {
  readonly subject: string; // e.g. "hooks:agent_spawn" | "compliance:finra" | "tools/x.yaml"
  readonly reason: string; // "no native hook event" | "framework not built-in (SEC only)" | …
  readonly remedy?: string; // "enable a guest runtime" | "add as a 047 framework package"
}

/**
 * What the plugin recognized this boot — surfaced to `0 why layout` / a plugin status verb. The
 * plugin reports recognized vs `partial` vs `unsupported`; it never fakes a capability or a result.
 */
export interface RecognitionReport {
  readonly convention: OpenGapConventionId;
  readonly manifest: OpenGapManifest | undefined; // undefined => not an OpenGap repo
  readonly recognized: readonly ConceptStatus[];
  readonly partial: readonly PartialItem[];
  readonly unsupported: readonly string[]; // seen but out of scope (e.g. channels/schedules)
}

// ---------------------------------------------------------------------------
// The recognizer surface (reads as-is; produces a report)
// ---------------------------------------------------------------------------

/** How the recognized agent is run. Default `native` needs NO external runtime and NO codegen. */
export type RunMode =
  | "native" //       run the recognized agent on Ever Zero's native runtime (no external dep, no codegen)
  | "materialize" //  use 037 to generate code-shaped guest slots (opt-in; a guest must be selected)
  | "standard-cli"; // drive via the standard's PUBLIC CLI (env-gated, opt-in; never imports its code)

export interface OpenGapRecognizer {
  /** STEP — the fingerprint check (the standard's `agent.yaml` + `SOUL.md` pair). Read-only. */
  isOpenGapRepo(root: string): Promise<boolean>;
  /** STEP — parse `agent.yaml` as FACTS (shape-validated against the standard's schema). */
  readManifest(root: string): Promise<OpenGapManifest | undefined>;
  /** STEP — the convention this plugin recognizes (in-plugin shape; read-only; moves nothing). */
  convention(): OpenGapConvention;
  /** STEP — produce the honest report (recognized / partial / unsupported). */
  recognize(root: string): Promise<RecognitionReport>;
  /**
   * STEP — for a code-shaped guest ONLY: hand 037 the manifest for the slots that need typed code.
   * Returns the 037 manifest; 037 owns generate + eval-gate + cache + commit. Skills use `copy`.
   * On the native path this is never called (code never required).
   */
  declareMaterialization?(target: TargetRef): ArtifactManifest;
}

// ---------------------------------------------------------------------------
// The ever.yml plugin config (declarative; opt-in; secrets BY NAME — P9)
// ---------------------------------------------------------------------------

/**
 * The `opengap:` block. Selecting `@ever-zero/plugin-opengap` in ever.yml is what ENABLES `opengap`
 * recognition (opt-in; the native path is the default). All keys optional; declarative YAML (P1);
 * secrets BY NAME only (P9). Validated by `opengap-recognition.schema.json`.
 */
export interface OpenGapPluginConfig {
  readonly runMode?: RunMode; // default `native`
  readonly compliance?: { readonly enforce?: "strict" | "advisory" }; // default `advisory`
  /** Names only — e.g. a model key for the AI materialize path, or a token for `standard-cli`. */
  readonly secrets?: Readonly<Record<string, string>>;
}

// ---------------------------------------------------------------------------
// Least-privilege capability (P9) — the default native path needs only FS read.
// ---------------------------------------------------------------------------

/**
 * The plugin's declared needs under P9. The default (`runMode: native`) needs only filesystem read
 * of the repo; network + secrets are required ONLY for the opt-in legs — each declared and reported
 * honestly. The plugin NEVER writes the OpenGap files; generated code (if any) goes only to 037's
 * gitignored build cache, never `.ever/` or the OpenGap files.
 */
export interface OpenGapPluginCapability {
  readonly filesystem: { readonly read: readonly string[]; readonly write: readonly [] };
  readonly network: readonly string[]; // [] by default; opt-in legs add specific hosts
  readonly secrets: readonly string[]; // by NAME only (P9)
}

export const openGapPluginCapability: OpenGapPluginCapability = {
  filesystem: { read: ["<root>/**"], write: [] },
  network: [],
  secrets: [],
};

// ---------------------------------------------------------------------------
// The plugin export shape (definePlugin identity; opt-in)
// ---------------------------------------------------------------------------

/**
 * The plugin object shape. Its ONLY real provider registration is the `MaterializationProviderRef`
 * (the REAL @ever-zero/core token, like runtime-native imports its token) for a deterministic target;
 * the rest of the surface is plain recognizer functions the host/CLI consumes (the illustrative
 * `ProjectLayoutPoint`/`GovernanceReaderPoint`/`MaterializationReaderPoint` do NOT exist — they are
 * NOT registered). It provides NO winner-take-all ProviderRef beyond materialize and forks no seam.
 */
export type OpenGapPlugin = EverPlugin;

/**
 * Illustrative: the native run path produces NO generated artifact. The materialize path returns
 * 037's branded output (Untrusted until the policy gate clears it) — proving code, when generated
 * at all, is a gated build artifact, never a fact.
 */
export type RunRecognizedAgent = (
  report: RecognitionReport,
  mode: RunMode,
) => Promise<Untrusted<unknown> | { readonly native: true }>;
