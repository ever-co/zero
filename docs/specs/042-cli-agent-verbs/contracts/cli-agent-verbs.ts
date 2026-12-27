/**
 * Contract: the `0` CLI agent-surface verbs — `export`, `skills`, `adapters`/`providers`, `new`.
 *
 * Feature: 042-cli-agent-verbs · Product: framework · Status: Draft
 * Constitution: Principle 1 (data repo is facts, never code — a materialized export is a build
 *   artifact written OUTSIDE the data repo, never committed into it as a fact), Principle 5
 *   (no fabricated facts — every verb reports only what truly resolved; honest fidelity, never a
 *   faked success), Principle 6 (sandboxed; an exported artifact is born `Untrusted` and clears
 *   the policy gate before anything runs), Principle 8 (these verbs carry NO vendor edge — they
 *   delegate to swappable seams resolved once at boot), Principle 9 (selection by token in
 *   ever.yml; secrets by name only; least privilege), Principle 12 (one typed surface; Ever Zero does
 *   not take on agent-orchestration scope it cannot ground).
 *
 * NATIVE phrasing only — NO product names appear here. An export
 * "target" / "adapter" is named by an OPAQUE id (e.g. "export:a"); a runtime is named by an
 * opaque id (e.g. "runtime:b"). The dedicated export-adapter plugin docs are the only place the
 * external frameworks are named; this native CLI contract never names them.
 *
 * LOAD-BEARING INVARIANT: every verb here is ADDITIVE to the `0` surface and is READ-ONLY over
 *   the data repo EXCEPT `0 new` (scaffolds one blank skill into the resolved layout) and
 *   `0 export` (writes a materialized artifact to a target dir OUTSIDE the data repo). No verb
 *   renders, grounds, or generates web output itself: `0 export` DELEGATES to the resolved
 *   `MaterializationProviderRef`; `0 skills`/`0 adapters`/`0 providers` only LIST what the kernel
 *   already resolved — they never mutate selection. A materialized export is a build artifact
 *   (Principle 1), born `Untrusted` and gated before use (Principle 6), and reports an HONEST
 *   per-element fidelity map — a verb NEVER fabricates a success, a path, or a capability
 *   (Principle 5). These verbs carry no vendor edge (Principle 8).
 *
 * Illustrative TypeScript, not an implementation. Shapes fix the WHAT of the surface; the HOW
 * (oclif Command classes, dispatch, the Ink console) lives in `apps/cli/src` and its vendored
 * contract mirror. Signatures lean on real Ever Zero types — `Untrusted<T>`, `ProviderRef<T>`,
 * `SkillManifest`, the 037 `FidelityMap`/`MaterializationProvider`/`TargetRef` — which are
 * REFERENCED, not redefined here.
 */

// ── Referenced from @ever-zero/core / sibling features (owned there; NOT redefined) ────────────────
// Untrusted<T>            brand: a value that MUST clear the policy gate before use (P6).      (core)
// ProviderRef<T>          phantom-typed seam token; the type is compile-time only.             (core/plugin)
// SkillManifest, SkillRef the Agent-Skills SKILL.md surface.   (core/src/agentic/skills.ts)
// TargetRef               opaque materialization-target id, e.g. "export:a".                   (037)
// FidelityMap             ReadonlyMap<string,'full'|'partial'|'absent'> — honest lossiness.    (037)
// MaterializationProvider requiredArtifacts / materialize / cacheKey.                          (037)
import type { Untrusted, ProviderRef } from "@ever-zero/core";
import type { SkillManifest } from "@ever-zero/core";
import type { TargetRef, FidelityMap } from "./generation-layer.js"; // 037 (illustrative path)

/* ─────────────────────────────────────────────────────── the verb catalog (additive surface) */

/**
 * The four verb groups this feature adds to the `0` surface. Listed here as a typed
 * catalog the way 005-cli-verbs `COMMAND_SURFACE` does; the live oclif `topicSeparator` is a
 * SPACE, so the invocations are `0 skills list`, `0 providers list`, etc. Every entry is
 * read-only over the data repo except `new` (data-diff: one scaffolded skill) and `export`
 * (writes OUTSIDE the data repo — no data-repo diff at all).
 */
export type AgentVerbName =
  | "export" //          0 export <target> [--out] [--commit] [--seed] [--json]
  | "skills:list" //     0 skills list [--json]
  | "skills:info" //     0 skills info <id> [--json]
  | "adapters" //        0 adapters [--json]            (alias of `providers list`)
  | "providers:list" //  0 providers list [--json]
  | "new"; //            0 new <skill-id> [--title] [--description]

export type AgentVerbSideEffect =
  | "read-only" //   lists/inspects resolved state; no write anywhere
  | "scaffold" //    writes ONE blank skill into the resolved layout (data-diff)
  | "materialize"; // writes a build artifact OUTSIDE the data repo (never a data-repo fact)

export interface AgentVerbSpec {
  readonly name: AgentVerbName;
  /** one-line purpose (native, generic) */
  readonly purpose: string;
  readonly sideEffect: AgentVerbSideEffect;
  /** spec requirement(s) this verb satisfies */
  readonly fr: readonly string[];
}

export const AGENT_VERB_SURFACE: readonly AgentVerbSpec[] = [
  {
    name: "export",
    purpose:
      "Materialize the agent for an external TARGET via the generation layer; write a build artifact + an honest fidelity report (never into the data repo)",
    sideEffect: "materialize",
    fr: ["FR-001", "FR-002", "FR-003", "FR-004"],
  },
  {
    name: "skills:list",
    purpose: "List the skills resolved for this project (id, title, source, scope) — read-only",
    sideEffect: "read-only",
    fr: ["FR-005", "FR-006"],
  },
  {
    name: "skills:info",
    purpose: "Show one resolved skill's manifest (frontmatter, allowed tools, source) — read-only",
    sideEffect: "read-only",
    fr: ["FR-006", "FR-007"],
  },
  {
    name: "adapters",
    purpose:
      "List the runtimes/providers the kernel resolved for this environment — read-only (alias of `providers list`)",
    sideEffect: "read-only",
    fr: ["FR-008", "FR-009"],
  },
  {
    name: "providers:list",
    purpose: "List every resolved ProviderRef (seam → winning impl), incl. resolved runtimes — read-only",
    sideEffect: "read-only",
    fr: ["FR-008", "FR-009", "FR-010"],
  },
  {
    name: "new",
    purpose: "Scaffold ONE blank skill (SKILL.md) into the resolved layout — the only data-repo write here",
    sideEffect: "scaffold",
    fr: ["FR-011", "FR-012"],
  },
] as const;

/* ─────────────────────────────────────────────────────── shared one-shot result (scriptable) */

/**
 * Every agent verb is deterministic + scriptable: a stable exit code + a machine-readable
 * payload under `--json`, no prompt on the one-shot path (Principle 3; mirrors 034's
 * `OpsVerbResult`). A failure is surfaced as a typed `AgentVerbError`, NEVER a fabricated
 * success (Principle 5).
 */
export interface AgentVerbResult<T = unknown> {
  readonly exitCode: number; // 0 = success; non-zero = a typed failure (never a faked success)
  readonly json?: T; // machine-readable payload under --json
}

/** A typed failure — the verb never swallows an error into an empty/placeholder result (P5). */
export interface AgentVerbError {
  /**
   * 'unknown-target' | 'target-unavailable' | 'eval-failed' | 'gate-blocked' |
   * 'unknown-skill' | 'skill-exists' | 'invalid-id' | 'layout-unresolved' | 'io'.
   */
  readonly code: string;
  readonly message: string;
}

/* ─────────────────────────────────────────────────────── 0 export <target> (materialize out) */

/** `0 export <target>` flags. All optional; defaults preserve the cache-only, OSS-default path. */
export interface ExportFlags {
  /**
   * Output directory for the materialized artifact — ALWAYS outside the data repo; defaults to
   * the configured `runtime.codegen.outDir` (037) or a gitignored export dir. A path INSIDE the
   * data repo is rejected (`io`) — a materialized artifact is never a fact (FR-002, Principle 1).
   */
  readonly out?: string;
  /**
   * Commit the artifact as a clearly-marked generated artifact (reviewable like a lockfile,
   * Principle 10). Default false (cache-only). Honored by the generation layer (037); a
   * commit raises the eval bar (golden before commit).
   */
  readonly commit?: boolean;
  /** Generation seed — part of the materialization cache key `(target, dataVersion, seed)` (P3). */
  readonly seed?: number;
  /** Machine-readable report (the `ExportReport`) instead of human output. */
  readonly json?: boolean;
}

/**
 * What `0 export` reports — the honest record of a materialization (Principle 5/6/10). It does
 * NOT carry artifact BYTES; it points at where they were written and how trustworthy they are.
 */
export interface ExportReport {
  /** The opaque target id the export ran for (e.g. "export:a"); never a product name. */
  readonly target: TargetRef;
  /** Where the artifact(s) were written — OUTSIDE the data repo (FR-002, Principle 1). */
  readonly outDir: string;
  readonly artifacts: readonly ExportedArtifact[];
  /**
   * The export adapter's HONEST per-element fidelity map (037 `FidelityMap`): which agent
   * elements mapped fully / partially / not at all. Reported verbatim — a dropped element is
   * surfaced, never silently faked (FR-003, Principle 5).
   */
  readonly fidelity: FidelityMap;
  /** True only after BOTH the eval gate AND the policy gate cleared every artifact (FR-004, P6). */
  readonly gated: boolean;
  /** Whether the artifacts were committed as marked generated artifacts (FR-002, Principle 10). */
  readonly committed: boolean;
}

export interface ExportedArtifact {
  readonly path: string; // target-relative output path
  readonly kind: string; // the 037 ArtifactKind (e.g. "framework-prompt")
  /**
   * The trust verdict for THIS artifact. Born "Untrusted"; only the policy gate flips it to
   * "Trusted" (Principle 6). `0 export` reports the verdict; it never executes the artifact.
   */
  readonly status: "Untrusted" | "Trusted";
  readonly fromCache: boolean; // hot path returns cached bytes (P4) — reported honestly
}

/**
 * `0 export <target>` — materialize the agent for an external target. It RESOLVES the target
 * against the materialization provider (037), runs the generation→eval-gate→policy-gate→cache
 * pipeline, writes the artifact OUTSIDE the data repo, and returns the honest `ExportReport`.
 * An unknown/unavailable target is a typed failure, never a fabricated artifact (Principle 5).
 */
export interface ExportVerb {
  run(target: TargetRef, flags?: ExportFlags): Promise<AgentVerbResult<ExportReport>>;
  /** Discovery: the export targets the resolved materialization provider advertises (no product names). */
  listTargets(): Promise<readonly ExportTargetInfo[]>;
}

/** A discoverable export target — advertised by the resolved provider; opaque id, never faked. */
export interface ExportTargetInfo {
  readonly id: TargetRef; // opaque, e.g. "export:a"
  readonly label: string; // human label the adapter advertises (generic; no product name in this spec)
  readonly available: boolean; // false ⇒ its plugin is not installed/selected (honest, P5)
}

/* ─────────────────────────────────────────────────────── 0 skills list / info (read-only) */

/**
 * `0 skills list` / `0 skills info <id>` — inspect the Agent-Skills surface the project resolved.
 * Both are READ-ONLY: they read the resolved skills (the layout's `skills/<id>/SKILL.md`, the
 * `SkillPoint` contributions, and the catalog), and NEVER install, fetch, or mutate anything.
 * (Installing is the existing `0 add`; this feature only ADDS the inspection verbs.)
 */
export interface SkillsVerb {
  list(opts?: { json?: boolean }): Promise<AgentVerbResult<readonly SkillSummary[]>>;
  info(id: string, opts?: { json?: boolean }): Promise<AgentVerbResult<SkillDetail>>;
}

/** One row of `0 skills list` — a thin projection over the resolved `SkillManifest` (FR-005). */
export interface SkillSummary {
  readonly id: string; // the skill id (== the SKILL.md folder)
  readonly title: string; // from SKILL.md frontmatter (`name`)
  readonly description: string; // from SKILL.md frontmatter
  /** Where it resolved from — a fact, reported honestly (Principle 5). */
  readonly source: SkillSource;
  /** The origin path ProjectLayoutRef resolved it at (logged) — e.g. ".ever/skills/triage/SKILL.md". */
  readonly origin?: string;
}

/** A skill's provenance — which surface contributed it (036/`SkillPoint`/catalog). No product names. */
export type SkillSource =
  | "layout" //  a SKILL.md in the resolved project layout (`.ever/skills/` or a recognized root)
  | "point" //   contributed by a plugin via `SkillPoint`
  | "catalog"; // installed from `@ever-zero/catalog` (via `0 add`)

/** `0 skills info <id>` — the resolved manifest + provenance for one skill (FR-006, FR-007). */
export interface SkillDetail {
  readonly summary: SkillSummary;
  /** The resolved Agent-Skills manifest (frontmatter, allowed tools, …), referenced not redefined. */
  readonly manifest: SkillManifest;
  /** Tools the skill is permitted to call, if it declares an allow-list (least privilege, P9). */
  readonly allowedTools?: readonly string[];
}

/* ─────────────────────────────────────────────── 0 adapters / 0 providers list (read-only) */

/**
 * `0 providers list` (and its alias `0 adapters`) — list what the kernel ALREADY resolved for
 * this environment: each `ProviderRef` seam and the single winning implementation, plus the
 * resolved runtime(s) (035 `AgentRuntimeRef`/`RuntimeProviderRef`). READ-ONLY — it reflects
 * boot-time resolution (resolved ONCE at boot, P8/P9); it NEVER changes selection. This is the
 * author-facing surface of a capability `0 check` already exercises. No product names: a
 * provider is reported by its registered id (e.g. "runtime:b"), not a brand.
 */
export interface ProvidersVerb {
  /** `0 providers list` — every resolved seam → winning impl (incl. runtimes). */
  list(opts?: { json?: boolean }): Promise<AgentVerbResult<ResolvedRegistry>>;
  /** `0 adapters` — the runtime/provider subset, framed as the "adapters" view (same data). */
  adapters(opts?: { json?: boolean }): Promise<AgentVerbResult<readonly ResolvedProvider[]>>;
}

/** The resolved registry snapshot — a faithful mirror of boot-time resolution (Principle 5/8). */
export interface ResolvedRegistry {
  readonly providers: readonly ResolvedProvider[];
  /** The runtime seam's resolved winner, if any (035). `undefined` ⇒ the native runtime (default). */
  readonly runtime?: ResolvedProvider;
}

/** One resolved seam → its single winning implementation (exactly one wins per ref, P8). */
export interface ResolvedProvider {
  /** The seam token id, e.g. "@ever-zero/core:agent-provider" / "ever.runtime" — never a product name. */
  readonly seam: string;
  /** The registered id of the winning implementation, e.g. "runtime:b" — reported, not faked (P5). */
  readonly impl: string;
  /** Whether the winner is the built-in OSS default for this seam (the OSS-only-defaults rule). */
  readonly isDefault: boolean;
  /** Capabilities the resolved impl advertises (e.g. "channels","schedules") — presence, honest. */
  readonly capabilities?: readonly string[];
}

/** Phantom-typed seam token mirror (mint precedent: core/plugin `defineToken<T>(id)`). */
export type ProvidersRegistryRef = ProviderRef<ResolvedRegistry>;

/* ─────────────────────────────────────────────────────── 0 new <skill> (scaffold a blank) */

/**
 * `0 new <skill-id>` — scaffold ONE blank Agent-Skills `SKILL.md` (+ folder) into the resolved
 * project layout (036 `ProjectLayoutRef`; default `.ever/skills/<id>/SKILL.md`). This is the
 * ONLY data-repo write in this feature, and it writes only a FACTS/MD skill stub — never code
 * (Principle 1). It refuses to overwrite an existing skill (`skill-exists`) and rejects an
 * invalid id (`invalid-id`); it appends one teaching-journal entry like the other authoring
 * verbs. (Distinct from `0 add`, which INSTALLS an existing skill from the catalog.)
 */
export interface NewSkillVerb {
  run(id: string, opts?: NewSkillOptions): Promise<AgentVerbResult<ScaffoldResult>>;
}

export interface NewSkillOptions {
  /** Seed the SKILL.md `name` frontmatter; defaults to a title-cased `id`. */
  readonly title?: string;
  /** Seed the SKILL.md `description` frontmatter; defaults to a TODO placeholder the author fills. */
  readonly description?: string;
}

/** What `0 new` reports — the path it wrote, never a fabricated location (Principle 5). */
export interface ScaffoldResult {
  readonly id: string;
  /** The resolved path the blank SKILL.md was written to (036), e.g. ".ever/skills/triage/SKILL.md". */
  readonly path: string;
  /** True iff a journal entry was appended for this scaffold (the authoring-verb convention). */
  readonly journaled: boolean;
}

/**
 * The validated scaffold payload (also the runtime-validated shape of
 * `cli-agent-verbs.schema.json`). A skill id is kebab-case; the blank manifest is FACTS/MD only.
 */
export interface BlankSkillManifest {
  /** kebab-case id `^[a-z][a-z0-9-]*$` — the folder name AND the SKILL.md `name` default (FR-011). */
  readonly id: string;
  readonly title: string; // SKILL.md frontmatter `name`
  readonly description: string; // SKILL.md frontmatter `description`
  /** Optional least-privilege tool allow-list seeded into frontmatter (P9). */
  readonly allowedTools?: readonly string[];
}

/* ─────────────────────────────────────────────────────── the aggregate surface (one entry) */

/**
 * The agent-verb surface as one object — how `apps/cli` wires the four groups. Purely additive
 * to the existing `0` surface; carries no vendor edge (Principle 8); every method is read-only
 * except `new` (scaffold) and `export` (materialize OUTSIDE the data repo).
 */
export interface AgentVerbSurface {
  readonly export: ExportVerb;
  readonly skills: SkillsVerb;
  readonly providers: ProvidersVerb; // `.adapters()` is the `0 adapters` alias view
  readonly new: NewSkillVerb;
}

/** Branding helper an export consumer must clear before running a materialized artifact (P6). */
export type ExportedArtifactHandle = Untrusted<ExportedArtifact>;
