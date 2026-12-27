// Contract: the on-ramp surface shared by `create-ever-zero`, bare `0`, and `0 init`.
// Feature 011-scaffolder-init · Spec ./spec.md · Plan ../plan.md
//
// This is a CONTRACT SKETCH (Phase 1), not the implementation. It lives in
// packages/core/src/onramp/ (§65.3 assigns "data-repo conventions" to core) so the three
// on-ramps cannot drift (FR-023, research D10). Every member traces to a requirement.
//
// Grounding: §24.7, §13.1, §71.1-71.2, §70.1,
// Appendix L.1/L.4. Constitution Principles 1, 4, 8, 9, 12.

// ───────────────────────────────────────────────────────────── classification ──

/** Cheap, deterministic directory scan — NO model call (NFR-005, Principle 4). */
export type DirectoryClassification =
  | { kind: "empty"; path: string }
  | { kind: "has-content"; path: string; content: ContentSummary }
  | { kind: "detected-app"; path: string; detection: DetectionResult };

export interface ContentSummary {
  /** Folders found at the root and the role inferred for each (§13.1 zero-config). */
  folders: Array<{ path: string; use: FolderUse; inferredFrom: InferredFrom }>;
}

export type FolderUse = "collection" | "rag" | "assets" | "singleton" | "ignore"; // §13.1
export type InferredFrom = "front-matter-md" | "prose-or-pdf" | "images" | "marker"; // §13.1

export type FrameworkId = "nextjs" | "astro"; // MVP only (NFR-007; §24.7, §71.2)

export interface FrameworkSignal {
  source: "next.config" | "astro.config" | "package.json-dependency";
  detail: string; // e.g. "next.config.mjs"
}

export interface DetectionResult {
  framework: FrameworkId | null; // null → unrecognized; does NOT enter detected-app branch (CL-3)
  signals: FrameworkSignal[]; // reported to the user (FR-011)
  notes?: string[]; // e.g. "Contentful SDK", "DATABASE_URL in env" (§71.2)
}

/**
 * FR-008/FR-026: inspect the cwd and branch. The single decision bare `0` makes before any agent turn.
 * Overlap precedence resolved as app-wins (CL-1); "empty" judged by file content (CL-5). Safe on a
 * nonexistent/unreadable cwd (treated as empty). As built, accepts optional additive tuning.
 */
export declare function classifyDirectory(
  cwd: string,
  opts?: ClassifyOptions, // as built (NFR-010)
): Promise<DirectoryClassification>;

/** FR-011/FR-027..FR-029: identify a Next/Astro app from on-disk signals (additive tuning as built). */
export declare function detectApp(cwd: string, opts?: DetectOptions): Promise<DetectionResult>;

// ────────────────────────────────────────────────────────────── autodiscovery ──

/**
 * FR-010, FR-022: infer each folder's role from its contents; a per-folder marker overrides.
 * Indexing/grounding of the content is downstream (specs 003/004); this only classifies.
 * Eager-vs-lazy + consent before reading is [NEEDS CLARIFICATION: CL-6].
 */
export declare function autodiscover(
  cwd: string,
  opts?: AutodiscoverOptions, // as built (NFR-010)
): Promise<ContentSummary>;

// ───────────────────────────────────────────────────────────────── on-ramps ──

export type SeedSource =
  | { kind: "prompt"; intent?: string } // FR-006/FR-036 — `intent` is the typed sentence the agent grounds in
  | { kind: "docs"; folder: string } // FR-005
  | { kind: "blank" }; // FR-007

/**
 * The three relationships offered when an app is detected (§71.2; FR-030). Only "init-in-place" is
 * implemented by THIS feature; the others delegate to specs 015 (migration) / 014 (shadow).
 */
export type DetectedAppChoice = "init-in-place" | "source-migration" | "observe-traffic";

export type ModelServing = "hosted" | "local" | "in-browser"; // §71.1 (hosted-first, §34)

export interface ScaffoldOnboardingInputs {
  name: string;
  seed: SeedSource;
  gitHost: string; // a TOKEN resolved via GitProvider (spec 008); never an inlined secret (NFR-003)
  modelServing: ModelServing;
}

export interface OnRampResult {
  root: string; // the produced/initialized repo root
  createdPaths: string[]; // exactly what was written — for the non-destructiveness assertion
  committed: true; // FR-003: every on-ramp commits
  configPath: string; // always "<root>/ever.yml" (FR-018/020)
}

/**
 * FR-001..FR-007: scaffold a NEW data repo (ever.yml + .ever/, zero app code), then commit.
 * Used by `npx create-ever-zero` and by bare `0` in an empty dir (FR-009). Commit routes through the
 * GitProvider seam (isomorphic-git + Octokit, Appendix L.4 / Principle 8).
 */
export declare function scaffold(
  inputs: ScaffoldOnboardingInputs,
  opts?: { targetDir?: string } & OnRampDeps, // as built: targetDir override + injectable Git seam (NFR-011)
): Promise<OnRampResult>;

/**
 * FR-013..FR-016, NFR-004: add ONLY `.ever/` + root `ever.yml` to the CURRENT repo.
 * MUST NOT modify or delete any existing file; MUST NOT create a new repository (FR-014/015).
 * Invoked by `0 init` (FR-017) and by the detected-app "init in place" choice.
 * Re-run over an existing `.ever/` is [NEEDS CLARIFICATION: CL-2].
 */
export declare function initInPlace(
  cwd: string,
  opts?: { siteName?: string } & OnRampDeps, // as built: siteName override (defaults to basename) + Git seam
): Promise<OnRampResult>;

// ─────────────────────────────────────────────────────── config-name rules ──

/** §13.1: accepted config names (all equal; extensionless parsed as YAML). */
export const ACCEPTED_CONFIG_NAMES = [
  "ever.yml",
  ".ever.yml",
  "ever.json",
  ".ever.json",
  "ever",
  ".ever",
] as const;

/** Canonical root config name — non-colliding with the `.ever/` directory (FR-020; §13.1). */
export const ROOT_CONFIG_NAME = "ever.yml" as const;

/**
 * FR-021 / §13.1: if two accepted config names appear in one folder, FAIL FAST (no guessing).
 * Returns the single resolved config path, or throws on duplicates.
 * As built: accepts `{ isRoot? }` so a bare `.ever` *file* at the repo root is rejected (FR-020).
 */
export declare function resolveFolderConfig(
  folder: string,
  opts?: { isRoot?: boolean },
): Promise<string | null>;

// ─────────────────────────────────────────────── as-built additive surface (drift) ──
//
// The sketch above is the Phase-1 contract; the shipped engine (apps/create-ever-zero/src/onramp/, with a
// TODO(M2) to move to @ever-zero/core/onramp) adds the OPTIONAL, defaulted seams below. They never change
// the required shapes — they only widen recognition or inject dependencies (NFR-010/NFR-011).

/** Additive tuning — defaults reproduce the documented behavior; maps EXTEND, never shrink (NFR-010). */
export interface DetectOptions {
  extraDepSignals?: Readonly<Record<string, FrameworkId>>;
  extraNoteHints?: Readonly<Record<string, string>>;
}
export interface AutodiscoverOptions {
  extraIgnoredDirs?: Iterable<string>;
  frontMatterSniffBytes?: number; // defaults to FRONT_MATTER_SNIFF_BYTES
}
export interface ClassifyOptions {
  detect?: DetectOptions;
  autodiscover?: AutodiscoverOptions;
}

/** Injectable Git seam + author for the write on-ramps (NFR-011, D7, Principle 8). */
export interface OnRampDeps {
  git?: CommitCapableGitProvider;
  author?: { name: string; email: string };
}
export interface CommitRequest {
  dir: string;
  add?: string[];
  message: string;
  author: { name: string; email: string };
}
/** Extends the foundation `GitProvider`; a provider satisfying this also binds `GitProviderRef`. */
export interface CommitCapableGitProvider {
  init(dir: string): Promise<void>;
  isRepo(dir: string): Promise<boolean>;
  commit(req: CommitRequest): Promise<string>;
  remotes(dir: string): Promise<string[]>;
}

/** Commit author used when none is injected (NFR-011). */
export declare const DEFAULT_AUTHOR: Readonly<{ name: string; email: string }>;

/** Exported recognition constants (read/compose without forking) (NFR-010). */
export declare const IMAGE_EXTS: ReadonlySet<string>;
export declare const PROSE_EXTS: ReadonlySet<string>;
export declare const MARKDOWN_EXTS: ReadonlySet<string>;
export declare const IGNORED_DIRS: ReadonlySet<string>;
export declare const EMPTY_IGNORED: ReadonlySet<string>;
export declare const FRONT_MATTER_SNIFF_BYTES: number;

/** Fail-fast errors thrown by `resolveFolderConfig` (FR-020/FR-021). */
export declare class DuplicateConfigError extends Error {
  readonly folder: string;
  readonly names: string[];
}
export declare class RootConfigCollisionError extends Error {
  readonly name: string;
}
