/**
 * Contract: OpenGap standard recognition — `@ever-zero/plugin-opengap`.
 *
 * Feature: 045-opengap-recognition (INTEGRATION plugin — the named exception that MAY name the
 *   product). An OPT-IN compatibility plugin that lets Ever Zero recognize and run agents authored to
 *   the EXTERNAL OpenGap open standard — its git-native `agent.yaml` / `SOUL.md` / `RULES.md` /
 *   `DUTIES.md` / `AGENTS.md` / `PROMPT.md` / `skills/<n>/SKILL.md` / `knowledge/` / `memory/` /
 *   `hooks/` / `workflows/` / `compliance/` / `agents/<n>/` conventions — AS-IS, with NO file
 *   moving. The OpenGap open standard (reference CLI `opengap`, reference runtime GitAgent;
 *   MIT/Apache) is an external OSS project Ever Zero SUPPORTS (the way an editor supports a file
 *   format), framed as integration. Ever Zero uses only the standard's PUBLIC, documented file
 *   conventions + published JSON Schemas (and, for the opt-in `standard-cli` run mode, its public
 *   CLI); it NEVER vendors, forks, or imports GitAgent's source. Opt-in: the native `.ever/` path
 *   stays the default.
 *
 * This plugin contributes CONVENTION KNOWLEDGE to the native seams it rides; it defines NO second
 * layout walker, fact store, codegen engine, gate, or telemetry channel:
 *  - 036-agent-layout-recognition (`ProjectLayoutRef`) — registers the concrete `opengap`
 *    convention so the resolver binds each Ever Zero `Concept` to its as-is OpenGap path; precedence,
 *    dual/multi, and the `ever.layout.binding` decision record are 036's (consumed, not redefined).
 *  - 037-generation-layer (`MaterializationProviderRef`) — for a code-shaped guest runtime ONLY:
 *    `tools/<n>.yaml` -> typed code is MATERIALIZED on demand (Untrusted until the policy gate
 *    clears it; cache-keyed; gitignored build cache); `skills/<n>/SKILL.md` use the `copy`
 *    strategy (verbatim). Code is NEVER required to recognize or run on the native runtime.
 *  - 039-risk-tiers (the governance engine) — `compliance.risk_tier` SELECTS a posture; SEC is the
 *    only built-in framework, the mechanism stays extensible. The plugin defines NO tiers/gate.
 *  - 041-agent-instructions — the assembled instruction set feeds the native assembly path.
 *
 * Refs: the design (OpenGap/GitAgent + native support; the per-primitive
 *   cross-runtime model; build order OpenGap -> Eve -> Flue, Phase 1
 *   "OpenGap-native recognition … mostly free"); the OpenGap FACTS pack
 *   (the file convention §A.1, the `agent.yaml` schema §A.2, the
 *   `risk_tier`/frameworks §A.3, the hook events §B, the memory-folder answer §C.3, the
 *   single-repo generation-layer concept §D); the design (OpenGap first; risk tiers
 *   + SEC only; frameworks are separate packages; one sectioned `AGENTS.md`; build
 *   quietly — do not announce). Constitution: P1 (declarative facts, never code — generated `.ts`
 *   is a build artifact, never a fact; `agent.yaml` is read as facts, never transcribed), P5 (no
 *   instructions executed through data — recognition reads, hooks gate before exec), P6 (sandboxed;
 *   policy gate before anything executes), P8 (everything swappable except the substrate — incl.
 *   the agent framework; this is an opt-in plugin), P9 (selected by token in ever.yml; secrets by
 *   name; least privilege), P10 (committed generated artifacts are reviewable/reversible).
 *
 * LOAD-BEARING INVARIANT: this plugin RECOGNIZES the external OpenGap standard AS-IS and NEVER
 *   moves, renames, deletes, rewrites, or "converts" an OpenGap file (the cloned repo is
 *   byte-identical before and after); it reads `agent.yaml` as declarative FACTS and never
 *   transcribes it to an `ever.yml`; it uses only the standard's PUBLIC surface and NEVER vendors,
 *   forks, or imports GitAgent's code; it is OPT-IN (the native `.ever/` path is the default) and
 *   adds nothing to a project that does not select it; skills are used BYTE-FOR-BYTE (Agent-Skills,
 *   the `copy` strategy that may never be generated); CODE IS NEVER REQUIRED to recognize or run an
 *   OpenGap agent on the native runtime — code is generated only when a code-shaped guest runtime
 *   is opted in, and is then a 037 build artifact (Untrusted until the policy gate clears it,
 *   cached, in a gitignored build cache, never under `.ever/` or the OpenGap files); a recognized
 *   hook SCRIPT executes only behind the policy gate + sandbox, never by the act of recognition;
 *   `compliance.risk_tier` only SELECTS the existing 039 posture (SEC the only built-in), it
 *   defines no tier/framework/gate.
 *
 * Illustrative TypeScript, not an implementation. PROPOSED — `@ever-zero/plugin-opengap` does not exist
 * in the repo today. Shapes only; real types come from `@ever-zero/core`/`@ever-zero/plugin` and the seam
 * features (036/037/039). Names/ids are indicative. Generic native phrasing is used for Ever Zero
 * machinery; the OpenGap STANDARD is named because this is an integration plugin.
 */

/* eslint-disable @typescript-eslint/no-empty-interface */

import type {
  // 036 — the layout-recognition seam this plugin contributes a convention to.
  Concept,
  LayoutBinding,
  // 037 — the generation seam used only for code-shaped guest runtimes.
  ArtifactManifest,
  TargetRef,
  // 039 — the risk-tier engine this plugin maps `risk_tier` onto.
  RiskTier,
  GovernancePosture,
  // core/plugin — the plugin contract + the Untrusted brand.
  EverPlugin,
  Untrusted,
} from "@ever-zero/core";

// ---------------------------------------------------------------------------
// The recognized convention (contributed to ProjectLayoutRef, feature 036)
// ---------------------------------------------------------------------------

/** The convention id this plugin contributes to the 036 resolver (036 `Convention` extends here). */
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
 * The concrete OpenGap convention the plugin registers with `ProjectLayoutRef`. The fingerprint is
 * the standard's own required pair; the convention is plugin-gated (counts ONLY when this opt-in
 * plugin is enabled — research Decision 1; 036 Decision 8).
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
 * `ever.yml` on disk (research Decision 5; P1). Unknown top-level keys are rejected by the
 * standard's own schema (`additionalProperties: false`) — reported, never invented.
 */
export interface OpenGapManifest {
  readonly name: string; // kebab-case ^[a-z][a-z0-9-]*$
  readonly version: string; // semver
  readonly description: string;
  readonly spec_version?: string; // default "0.1.0"
  readonly model?: OpenGapModelSpec;
  readonly runtime?: { readonly max_turns?: number; readonly temperature?: number; readonly timeout?: number };
  readonly skills?: readonly string[];
  readonly tools?: readonly string[];
  readonly agents?: Readonly<
    Record<string, { readonly description?: string; readonly delegation?: { readonly mode?: "auto" | "explicit" | "router"; readonly triggers?: readonly string[] } }>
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
 * The standard's `compliance{}` block (FACTS §A.3). The plugin MAPS `risk_tier` onto the 039
 * engine and HONORS `sec`; every other named framework (finra/federal_reserve/cfpb/occ/fdic/
 * bsa_aml/…) is reported `partial` (the mechanism stays extensible — add as a `047` package).
 * The plugin defines NO tier, NO framework, NO gate (039 owns those).
 */
export interface OpenGapCompliance {
  /** Paper says `medium`, schema says `standard`; normalized to Ever Zero's `standard` (research Dec. 9). */
  readonly risk_tier?: "low" | "standard" | "medium" | "high" | "critical";
  readonly frameworks?: readonly string[]; // only `sec` is an Ever Zero built-in; others -> `partial`
  readonly enforcement?: "strict" | "advisory"; // mirrors the standard; `advisory` is the default
}

/** Normalize the standard's `risk_tier` onto Ever Zero's four-tier ladder (039 `RiskTier`). */
export declare function toRiskTier(t: OpenGapCompliance["risk_tier"]): RiskTier; // `medium` -> `standard`

/** Map a recognized `risk_tier` onto the 039 posture (SELECT, never define — 039 owns the table). */
export declare function selectPosture(tier: RiskTier): GovernancePosture;

// ---------------------------------------------------------------------------
// The hook bridge (OpenGap hooks/ -> Ever Zero's hook bus). Recognize as data; gate before exec.
// ---------------------------------------------------------------------------

/** The standard's lifecycle events (~7, FACTS §B). Unmapped ones are reported `partial`. */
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
 * (P6); recognizing a hook NEVER runs it (P5; 036 NFR-004). `allow|block|modify` maps onto the
 * gate decision; `fail_open:false` maps onto fail-closed gating.
 */
export interface HookBridge {
  readonly event: OpenGapHookEvent;
  readonly everEvent: string | undefined; // undefined => `partial` (unmapped), reported not dropped
  readonly disposition: "allow" | "block" | "modify";
  readonly failOpen: boolean; // false = enforcement (fail-closed gating)
}

// ---------------------------------------------------------------------------
// The honest recognition report (research Decision 12; never silently fake)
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
 * plugin reports recognized vs `partial` vs `unsupported`; it never fakes a capability or a result
 * (`_CONVENTIONS.md` S3; research Decision 12).
 */
export interface RecognitionReport {
  readonly convention: OpenGapConventionId;
  readonly manifest: OpenGapManifest | undefined; // undefined => not an OpenGap repo
  readonly recognized: readonly ConceptStatus[];
  readonly partial: readonly PartialItem[];
  readonly unsupported: readonly string[]; // seen but out of scope (e.g. channels/schedules)
}

// ---------------------------------------------------------------------------
// The recognizer surface (contributes to 036; reads as-is; produces a report)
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
  /** STEP — the convention to contribute to `ProjectLayoutRef` (036). Read-only; moves nothing. */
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
 * of the repo; network + secrets are required ONLY for the opt-in legs (`extends`/`dependencies`
 * git fetch, the AI materialize path, or `standard-cli`) — each declared and reported honestly. The
 * plugin NEVER writes the OpenGap files; generated code (if any) goes only to 037's gitignored
 * build cache, never `.ever/` or the OpenGap files.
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
// The plugin export (definePlugin identity; opt-in; contributes to 036/037/039)
// ---------------------------------------------------------------------------

/**
 * The plugin object (illustrative). `definePlugin(x) === x` — only `name` is required at runtime.
 * It `register`s the `opengap` convention with `ProjectLayoutRef` (036), the `compliance` reader
 * with the 039 engine, and (for code-shaped guests) the manifest reader with 037. It provides NO
 * winner-take-all ProviderRef of its own and forks NO core seam (P8: swap, never fork).
 *
 * export default definePlugin({
 *   name: '@ever-zero/plugin-opengap',
 *   apply: (cfg) => isSelected(cfg, '@ever-zero/plugin-opengap'),  // opt-in only
 *   register(reg) {
 *     reg.get(ProjectLayoutPoint).add({ convention: recognizer.convention() }); // 036
 *     reg.get(GovernanceReaderPoint).add({ readCompliance });                    // 039
 *     reg.get(MaterializationReaderPoint).add({ declareMaterialization });       // 037 (guest only)
 *   },
 * });
 */
export declare const openGapPlugin: EverPlugin;

/**
 * Illustrative: the native run path produces NO generated artifact. The materialize path returns
 * 037's branded output (Untrusted until the policy gate clears it) — proving code, when generated
 * at all, is a gated build artifact, never a fact.
 */
export declare function runRecognizedAgent(
  report: RecognitionReport,
  mode: RunMode,
): Promise<Untrusted<unknown> | { readonly native: true }>;
