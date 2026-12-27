/**
 * VENDORED — byte-faithful copy of the AUTHORITATIVE spec contract
 * docs/specs/036-agent-layout-recognition/contracts/agent-layout-recognition.ts.
 * THE SPEC COPY IS AUTHORITATIVE (repo gotcha: vendor the ACTUAL contract file, do not import from
 * docs/specs). This copy is for provenance/reference only; the LIVE, exported realizations of these
 * illustrative shapes are in ./types.ts (the exact authoritative names) and the real frozen token is
 * minted in @ever-zero/core/src/tokens.ts as ProjectLayoutRef = defineToken<ProjectLayout>(
 * "@ever-zero/core:project-layout"). Names below are the contract vocabulary verbatim (036; T005).
 */

/**
 * Contract: Agent layout & convention recognition (dual/multi) — `ProjectLayoutRef`.
 *
 * Feature: 036-agent-layout-recognition (native; generic phrasing — no product names).
 * Refs: the design (the `ProjectLayoutRef` seam, precedence, the
 *   per-concept recognition matrix, the layout-recognition algorithm); reuses the existing
 *   `ACCEPTED_CONFIG_NAMES` / `ROOT_CONFIG_NAME` (`packages/core/src/onramp/contract.ts`),
 *   the `MEMORY_ROOT` + `normalizeMemoryPath` precedent
 *   (`packages/plugins/provider-ai-sdk/src/memory-tool.ts`), and the existing
 *   `ObservabilityPoint` (`packages/plugin/src/points.ts`).
 * Constitution: P1 (declarative YAML facts, never `ever.config.ts`; generated code is a build
 *   artifact, not a fact), P7 (one source, every audience — one decision record backs the boot
 *   trace AND `0 why layout`), P8 (everything swappable except the substrate — but this seam is
 *   the always-on native resolver, not a swappable provider), P9 (least privilege: read-only
 *   over the root, no secrets, no network; secrets by name only).
 *
 * LOAD-BEARING INVARIANT: recognition is READ-ONLY and resolves a per-concept source of truth
 *   — `ever.yml layout:` > `.ever/` > the single present convention — WITHOUT EVER moving,
 *   renaming, or "converting" a file; `.ever/` is the default when none is present; the layout
 *   is resolved once at boot (before provider/runtime selection) and then frozen for the
 *   process lifetime; `locate()` returns ALL bindings (dual/multi), `resolve()` returns the one
 *   precedence-chosen binding; every choice is logged. Recognizing `.ever/` and the repo-root
 *   convention never requires a plugin; recognizing the filesystem `agent/` subtree always does.
 *
 * Illustrative TypeScript, not an implementation. PROPOSED — the only layout concept in the
 * repos today is `KernelOptions.root`; nothing here exists yet. Names/ids are indicative.
 *
 * CONSUMER BOUNDARY (T043 — what a `ProjectLayout` binding IS and IS NOT): a resolved
 *   `LayoutBinding` supplies LOCATIONS only — the read-only repo-relative path(s) where one concept's
 *   facts live. It is the per-concept "where", never the "how". The downstream FEATURES own their own
 *   behavior and re-implement none of it:
 *     - `instructions` → the instruction assembler (which files, in what order) — layout gives the dir.
 *     - `memory`       → the memory store (`@ever-zero/runtime` `createMemoryStore` / `createMemoryStoreForPersistence`)
 *                        owns where bytes live + the gate + persistence mode; layout's `memory` binding only
 *                        SUPPLIES THE ROOT (consumed via `memoryRootFromLayout` / `memoryBackendFromLayout`),
 *                        with `DEFAULT_MEMORY_DATA_ROOT` (`.ever/memory/`) as the unchanged fallback — a
 *                        `.ever/`-convention repo is byte-identical (036 read-side consumer, T042).
 *     - `skills`       → the skills loader (progressive disclosure) — layout gives the folder(s) (union-capable).
 *     - `agents`       → the sub-agent registry — layout gives the directory.
 *     - `tools`/`hooks`/`workflows`/`knowledge`/`channels`/`schedules` → their own runtime surfaces.
 *   CON-002: the resolver NAMES no external runtime, GENERATES no code, and MOVES/RENAMES/CONVERTS no
 *   file — it recognizes the layout AS-IS, read-only, and hands each feature a frozen location to read.
 */

/* eslint-disable @typescript-eslint/no-empty-interface */

// ---------------------------------------------------------------------------
// Enumerations
// ---------------------------------------------------------------------------

/**
 * The recognized layout conventions, in generic native terms.
 * - `ever`       the `.ever/` tree (Ever Zero's own namespace) — the DEFAULT, never plugin-gated.
 * - `repo-root`  instruction/skill/memory/... conventions laid out at the repository root
 *                (signal: an `agent.yaml` + `SOUL.md` pair) — never plugin-gated.
 * - `filesystem` a self-contained filesystem agent layout under an `agent/` subtree
 *                (signal: `agent/` with an entry module) — counts ONLY when an external
 *                runtime plugin is enabled (OSS-only default; FR layout recognition).
 */
export type Convention = 'ever' | 'repo-root' | 'filesystem';

/**
 * The closed set of concepts the resolver binds (mirrors the per-concept recognition matrix).
 * The first eight are the core `ever.yml` `layout:` keys; `channels`/`schedules` are also
 * bound for runtime interplay (v2) but are rarely overridden.
 */
export type Concept =
  | 'instructions' // .ever/instructions.md | SOUL.md(+RULES,DUTIES,PROMPT) | agent/instructions.md
  | 'memory'       // .ever/memory/ | memory/ | (runtime state primitive)
  | 'skills'       // skills/<n>/SKILL.md (Agent-Skills, verbatim everywhere)
  | 'tools'        // ToolPoint/YAML | tools/*.yaml | agent/tools/
  | 'agents'       // .ever/agents/<n>.md | agents/<n>/ | agent/subagents/
  | 'hooks'        // kernel/console hook bus | hooks/*.{yaml,md} | agent/hooks/
  | 'workflows'    // .ever/workflows/*.yml | workflows/*.{yaml,md}
  | 'knowledge'    // any content folder | knowledge/(+index.yaml)
  | 'channels'     // (native: none) | agent/channels/
  | 'schedules';   // ever.yml schedule: | agent/schedules/

/** Which precedence tier chose a binding (the audit field a reviewer reads). */
export type LocationSource =
  | 'config'   // an explicit ever.yml `layout:` entry chose it (tier 1)
  | 'dotever'  // the `.ever/` location provided it (tier 2)
  | 'detected' // the single present non-`.ever/` convention provided it (tier 3)
  | 'default'; // greenfield fallback to the `.ever/` default path (tier 4)

// ---------------------------------------------------------------------------
// Core entities
// ---------------------------------------------------------------------------

/**
 * One resolved binding: which convention won for ONE concept, where, and why.
 * `paths.length > 1` is dual recognition (e.g. `.ever/memory/` AND `memory/`).
 */
export interface LayoutBinding {
  readonly concept: Concept;
  readonly root: string;                 // absolute repo root (=== KernelOptions.root)
  readonly convention: Convention;       // which convention won for THIS concept
  readonly paths: readonly string[];     // resolved fact-paths; >1 = dual recognition
  readonly source: LocationSource;       // which precedence tier chose it
  readonly reason: string;               // human-readable why (backs logging + `0 why`)
}

/**
 * The frozen, read-only per-concept view the whole boot consumes. `root` IS
 * `KernelOptions.root` — this is an additive view on top of the existing single-path concept,
 * never a replacement. Frozen after boot; the hot path never re-scans the filesystem.
 */
export interface ProjectLayout {
  readonly root: string;                          // === KernelOptions.root
  readonly detected: readonly Convention[];       // every convention found on disk
  /** ALL bindings for a concept (>1 = dual/multi). Merging consumers use this. */
  locate(concept: Concept): readonly LayoutBinding[];
  /** The single authoritative binding (precedence applied). Single-source consumers use this. */
  resolve(concept: Concept): LayoutBinding | undefined;
}

// ---------------------------------------------------------------------------
// The resolver
// ---------------------------------------------------------------------------

/** The result of a single read-only scan of a repository root. */
export interface DetectResult {
  readonly root: string;
  readonly detected: readonly Convention[];       // all conventions present, AS-IS
  readonly chosen: ProjectLayout;                 // precedence + override applied
}

/**
 * Options the host passes into `detect`. The host (not the kernel) parses `ever.yml` and hands
 * the override map in — exactly as it parses `providers`/`extensions` into a
 * `DeclarativeSelection`. `runtimePluginEnabled` gates the `filesystem` (`agent/`) fingerprint.
 */
export interface DetectOptions {
  readonly layoutOverride?: LayoutOverrides;      // parsed from ever.yml `layout:`
  readonly runtimePluginEnabled?: boolean;        // gates the `agent/` subtree fingerprint
}

/**
 * The always-on native resolver (NO plugin behind it). `detect` is pure over the filesystem:
 * read-only scan of `root`, no writes, no renames, no network (P9). There is exactly one
 * resolver; what varies per project is the `ProjectLayout` it produces.
 */
export interface LayoutResolver {
  detect(root: string, opts?: DetectOptions): Promise<DetectResult>;
}

/** What gets cached for the process lifetime after boot. */
export interface LayoutResolution {
  readonly layout: ProjectLayout;                 // frozen; consumed by all later phases
  readonly configName: string | undefined;        // 'ever.yml' (ROOT_CONFIG_NAME) | undefined
  readonly overridden: readonly Concept[];        // concepts set by ever.yml `layout:`
}

// ---------------------------------------------------------------------------
// The ever.yml `layout:` override surface (proposed) — declarative YAML (P1)
// ---------------------------------------------------------------------------

/**
 * A single override value, in any of its accepted YAML forms:
 *   "memory/"                       a folder, repo-root-relative
 *   "ever" | "repo-root" | ...      a named convention -> that concept's path
 *   { from: 'repo-root', path }     explicit convention + nonstandard path
 *   [ ".ever/", "knowledge/" ]      ordered list = additive UNION (skills/knowledge only)
 * `undefined`/absent -> auto-detect (precedence applies).
 */
export type LayoutValue =
  | string
  | Convention
  | { readonly from: Convention; readonly path: string }
  | ReadonlyArray<string | Convention | { readonly from: Convention; readonly path: string }>;

/** The raw `ever.yml` `layout:` map. ALL keys optional, sane defaults. */
export type LayoutOverrides = {
  readonly [K in Concept]?: LayoutValue;
};

/** One normalized location after a `LayoutValue` is parsed (before precedence runs). */
export interface Location {
  readonly convention: Convention;                // for logging + provenance
  readonly path: string;                          // repo-root-relative
  readonly source: 'override' | 'detected' | 'default';
}

/** A concept's normalized override entry: 1 location = exclusive; >1 = union. */
export interface LayoutEntry {
  readonly concept: Concept;
  readonly locations: readonly Location[];
}

// ---------------------------------------------------------------------------
// The decision record (observability) — one source, two audiences (P7)
// ---------------------------------------------------------------------------

/** The precedence outcome for one concept (what `0 why layout` prints). */
export type ChosenTier =
  | 'override' | 'dotever' | 'repo-root' | 'filesystem' | 'default-empty';

/** The structured per-concept decision; backs both the boot trace and `0 why layout`. */
export interface LayoutDecision {
  readonly concept: Concept;
  readonly chosen: ChosenTier;
  readonly locations: readonly Location[];        // the winning location(s) (>=1)
  readonly considered: readonly Location[];       // every candidate seen on disk
  readonly warning?: string;                      // override-vs-disk / ambiguous-convention
}

/**
 * The event the resolver emits per concept on the existing `ObservabilityPoint` ({name, emit}).
 * No new telemetry channel is introduced.
 */
export interface LayoutBindingEvent {
  readonly name: 'ever.layout.binding';
  readonly concept: Concept;
  readonly convention: Convention | undefined;
  readonly path: string | undefined;
  readonly source: LocationSource | undefined;
  readonly alternatives: readonly string[];       // dual/conflict candidate paths
  readonly overridden: boolean;                    // true when source === 'config'
}

// ---------------------------------------------------------------------------
// Token (minted with the same `defineToken` machinery every seam uses)
// ---------------------------------------------------------------------------

/**
 * The always-on resolver token (id indicative). Unlike `AgentProviderRef`/`GitProviderRef`
 * this is NOT a winner-take-all provider: there is exactly one resolver and no plugin behind
 * it. Consumers depend on the token; the resolver runs in `select`/`resolve`, before
 * provider/runtime selection consumes the resolved layout.
 *
 * export const ProjectLayoutRef = defineToken<ProjectLayout>('ever.layout');
 */
export declare const ProjectLayoutRef: unique symbol;

// ---------------------------------------------------------------------------
// Least-privilege capability (P9) — the strictest posture in the system
// ---------------------------------------------------------------------------

/**
 * The resolver's declared capability, in the same shape every plugin uses under P9. It is the
 * one component that reads the ENTIRE repo root on every boot, so it is the most constrained:
 * read-only over the root, and nothing else.
 */
export interface LayoutResolverCapability {
  readonly filesystem: { readonly read: readonly string[]; readonly write: readonly [] };
  readonly network: readonly [];
  readonly secrets: readonly [];
}

export const layoutResolverCapability: LayoutResolverCapability = {
  filesystem: { read: ['<root>/**'], write: [] },
  network: [],
  secrets: [],
};
