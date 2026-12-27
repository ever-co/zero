/**
 * @ever-zero/core · onramp/layout/types.ts — the PURE, vendored layout-recognition contract types
 * for the always-on native `ProjectLayoutRef` seam (036-agent-layout-recognition).
 *
 * NATIVE spec => GENERIC phrasing: no product names anywhere. The recognized conventions are the
 * generic `ever` / `repo-root` / `filesystem` names only.
 *
 * VENDORED — this is a faithful copy of the AUTHORITATIVE spec contract
 * `docs/specs/036-agent-layout-recognition/contracts/agent-layout-recognition.ts`; the spec copy is
 * authoritative. The authoritative type names are used verbatim (ProjectLayout / LayoutResolver /
 * LayoutBinding / Convention / Concept / LocationSource / LayoutDecision / LayoutResolution /
 * LayoutOverrides / LayoutValue / Location / LayoutEntry / ChosenTier / LayoutBindingEvent /
 * DetectResult / DetectOptions / LayoutResolverCapability).
 *
 * LOAD-BEARING INVARIANT (FR — read-only recognition): recognition resolves a per-concept source of
 * truth — `ever.yml layout:` > `.ever/` > the single present convention > the `.ever/` default —
 * WITHOUT ever moving, renaming, or "converting" a file; `.ever/` is the default when none is
 * present; the layout is resolved once at boot (before provider/runtime selection) and then frozen
 * for the process lifetime.
 *
 * PURE TYPES ONLY — NO `node:fs` / `node:path` runtime import; @ever-zero/core is IO-free by design
 * (Constitution Principle 8). The IO-bound read-only fs recognizer (`LayoutResolver.detect`) is
 * implemented in @ever-zero/kernel, which already performs fs IO under `src/discovery/`. This module
 * declares only the SHAPES + the pure precedence inputs.
 */

// ---------------------------------------------------------------------------
// Enumerations
// ---------------------------------------------------------------------------

/**
 * The recognized layout conventions, in generic native terms.
 * - `ever`       the `.ever/` tree (Ever Zero's own namespace) — the DEFAULT, never plugin-gated.
 * - `repo-root`  instruction/skill/memory/... conventions laid out at the repository root
 *                (signal: an `agent.yaml` + `SOUL.md` pair) — never plugin-gated.
 * - `filesystem` a self-contained filesystem agent layout under an `agent/` subtree
 *                (signal: `agent/` with an entry module) — counts ONLY when a runtime plugin is
 *                enabled (OSS-only default; FR layout recognition).
 */
export type Convention = "ever" | "repo-root" | "filesystem";

/**
 * The closed set of concepts the resolver binds (mirrors the per-concept recognition matrix,
 * data-model §2.2). The first eight are the core `ever.yml` `layout:` keys; `channels`/`schedules`
 * are also bound for runtime interplay (v2) but are rarely overridden.
 */
export type Concept =
  | "instructions" // .ever/instructions.md | SOUL.md(+RULES,DUTIES,PROMPT) | agent/instructions.md
  | "memory" // .ever/memory/ | memory/ | (runtime state primitive)
  | "skills" // skills/<n>/SKILL.md (Agent-Skills, verbatim everywhere)
  | "tools" // ToolPoint/YAML | tools/*.yaml | agent/tools/
  | "agents" // .ever/agents/<n>.md | agents/<n>/ | agent/subagents/
  | "hooks" // kernel/console hook bus | hooks/*.{yaml,md} | agent/hooks/
  | "workflows" // .ever/workflows/*.yml | workflows/*.{yaml,md}
  | "knowledge" // any content folder | knowledge/(+index.yaml)
  | "channels" // (native: none) | agent/channels/
  | "schedules"; // ever.yml schedule: | agent/schedules/

/** Which precedence tier chose a binding (the audit field a reviewer reads). */
export type LocationSource =
  | "config" // an explicit ever.yml `layout:` entry chose it (tier 1)
  | "dotever" // the `.ever/` location provided it (tier 2)
  | "detected" // the single present non-`.ever/` convention provided it (tier 3)
  | "default"; // greenfield fallback to the `.ever/` default path (tier 4)

// ---------------------------------------------------------------------------
// Core entities
// ---------------------------------------------------------------------------

/**
 * One resolved binding: which convention won for ONE concept, where, and why.
 * `paths.length > 1` is dual recognition (e.g. `.ever/memory/` AND `memory/`).
 */
export interface LayoutBinding {
  readonly concept: Concept;
  readonly root: string; // absolute repo root (=== KernelOptions.root)
  readonly convention: Convention; // which convention won for THIS concept
  readonly paths: readonly string[]; // resolved fact-paths; >1 = dual recognition
  readonly source: LocationSource; // which precedence tier chose it
  readonly reason: string; // human-readable why (backs logging + `0 why`)
}

/**
 * The frozen, read-only per-concept view the whole boot consumes. `root` IS `KernelOptions.root`
 * — this is an additive view on top of the existing single-path concept, never a replacement.
 * Frozen after boot; the hot path never re-scans the filesystem.
 */
export interface ProjectLayout {
  readonly root: string; // === KernelOptions.root
  readonly detected: readonly Convention[]; // every convention found on disk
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
  readonly detected: readonly Convention[]; // all conventions present, AS-IS
  readonly chosen: ProjectLayout; // precedence + override applied
}

/**
 * Options the host passes into `detect`. The host (not the kernel) parses `ever.yml` and hands the
 * override map in — exactly as it parses `providers`/`extensions` into a `DeclarativeSelection`.
 * `runtimePluginEnabled` gates the `filesystem` (`agent/`) fingerprint.
 */
export interface DetectOptions {
  readonly layoutOverride?: LayoutOverrides; // parsed from ever.yml `layout:`
  readonly runtimePluginEnabled?: boolean; // gates the `agent/` subtree fingerprint
}

/**
 * The always-on native resolver (NO plugin behind it). `detect` is pure over the filesystem:
 * read-only scan of `root`, no writes, no renames, no network (P9). There is exactly one resolver;
 * what varies per project is the `ProjectLayout` it produces. NOTE: the IO-bound IMPLEMENTATION of
 * this interface lives in @ever-zero/kernel (which already does fs IO); @ever-zero/core declares only the
 * shape so the seam type is consumable without dragging fs into the IO-free core.
 */
export interface LayoutResolver {
  detect(root: string, opts?: DetectOptions): Promise<DetectResult>;
}

/** What gets cached for the process lifetime after boot. */
export interface LayoutResolution {
  readonly layout: ProjectLayout; // frozen; consumed by all later phases
  readonly configName: string | undefined; // 'ever.yml' (ROOT_CONFIG_NAME) | undefined
  readonly overridden: readonly Concept[]; // concepts set by ever.yml `layout:`
}

// ---------------------------------------------------------------------------
// The ever.yml `layout:` override surface — declarative YAML (P1)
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
  readonly convention: Convention; // for logging + provenance
  readonly path: string; // repo-root-relative
  readonly source: "override" | "detected" | "default";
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
export type ChosenTier = "override" | "dotever" | "repo-root" | "filesystem" | "default-empty";

/** The structured per-concept decision; backs both the boot trace and `0 why layout`. */
export interface LayoutDecision {
  readonly concept: Concept;
  readonly chosen: ChosenTier;
  readonly locations: readonly Location[]; // the winning location(s) (>=1)
  readonly considered: readonly Location[]; // every candidate seen on disk
  readonly warning?: string; // override-vs-disk / ambiguous-convention
}

/**
 * The event the resolver emits per concept on the existing `ObservabilityPoint` ({name, emit}).
 * No new telemetry channel is introduced. This is a PURE data shape in @ever-zero/core — the actual
 * emit on the existing point happens at the @ever-zero/kernel layer where layout resolves (core only
 * type-imports @ever-zero/plugin and cannot runtime-import the point).
 */
export interface LayoutBindingEvent {
  readonly name: "ever.layout.binding";
  readonly concept: Concept;
  readonly convention: Convention | undefined;
  readonly path: string | undefined;
  readonly source: LocationSource | undefined;
  readonly alternatives: readonly string[]; // dual/conflict candidate paths
  readonly overridden: boolean; // true when source === 'config'
}

// ---------------------------------------------------------------------------
// Least-privilege capability (P9) — the strictest posture in the system
// ---------------------------------------------------------------------------

/**
 * The resolver's declared capability, in the same shape every plugin uses under P9. It is the one
 * component that reads the ENTIRE repo root on every boot, so it is the most constrained:
 * read-only over the root, and nothing else.
 */
export interface LayoutResolverCapability {
  readonly filesystem: { readonly read: readonly string[]; readonly write: readonly [] };
  readonly network: readonly [];
  readonly secrets: readonly [];
}
