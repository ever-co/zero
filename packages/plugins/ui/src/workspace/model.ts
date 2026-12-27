/**
 * The ever-workspace data model — the TS shapes the dashboard renders from (data-model.md).
 *
 * The dashboard has NO database; its entire state is facts in a user-owned `ever-workspace` Git
 * repo (§67/§71.5). These interfaces describe the YAML registry files (`ever.yml`, `team.yml`,
 * `projects/<name>.yml`) and the runtime objects derived from them. The authoritative validators
 * live in `./registry-schema.ts`; these are the inferred output shapes.
 *
 * Invariants encoded here by type: registry-not-vault (no project `content` field anywhere),
 * project↔repo separation (`dataRepo` is a pointer, never content), secrets-never-in-YAML.
 */

/** A pointer to a project's OWN data repo (project ↔ repo) — never its content. */
export interface RepoPointer {
  /** Git host token (default "github" — Octokit ops, Appendix L.4). */
  host: string;
  /** e.g. the user's GitHub account. */
  owner: string;
  /** The data repo name (often == project name). */
  repo: string;
  /** Optional branch/ref. */
  ref?: string;
}

/** ever.yml — workspace settings. MUST NOT carry secrets (Principle 9, NFR-005). */
export interface WorkspaceConfig {
  /** The single team's handle (one team locally, §67). */
  team: string;
  /** Defaults applied to new projects. */
  defaults?: {
    /** A DeployTarget token (e.g. "vercel" | "node" | "cloudflare"). */
    deployTarget?: string;
    visibility?: 'public' | 'private';
    /** A RenderEngine/renderer token (Solid default per Appendix L.3). */
    renderer?: string;
  };
}

/**
 * The dashboard's closed role vocabulary: `owner` (full control), `admin`
 * (manage members + settings), `member` (contribute), `viewer` (read-only — sees the dashboard,
 * changes nothing). Distinct from the platform's database `Membership.role`.
 */
export type Role = 'owner' | 'admin' | 'member' | 'viewer';

/** One member of the single local team. */
export interface Member {
  /** Identity handle (e.g. GitHub login) — resolved against the EverAuthAdapter user. */
  handle: string;
  role: Role;
}

/** team.yml — members + roles, one team locally. */
export interface TeamConfig {
  members: Member[];
}

/** The setup inferred at import (source signals of §24.1) — declarative, not code. */
export interface InferredSetup {
  seededFrom?: 'template' | 'prompt' | 'import';
  /** e.g. inferred tone/intent from README/metadata. */
  notes?: string;
}

/**
 * projects/<name>.yml — ONE registry entry per project. Records name · a pointer to its own data
 * repo · the setup inferred at import · render/deploy config. MUST NOT include the project's
 * content (registry-not-vault, FR-007).
 */
export interface ProjectRegistryEntry {
  name: string;
  /** Pointer to the project's OWN data repo, NEVER the content. */
  dataRepo: RepoPointer;
  setup: InferredSetup;
  render?: { renderer?: string };
  /**
   * Deploy config (052-domains ADDITIVE widening, FR-012/NFR-004):
   *  - `target` — a DeployTarget token (unchanged).
   *  - `domain` — the UNCHANGED legacy single attached domain (NOT removed; still honored).
   *  - `domains` — NEW: VERIFIED domain NAMES attached to this project (unique, normalized FQDNs).
   *    Names only — status/challenge live in the `Domain` entity, never in the registry
   *    (registry-not-vault, NFR-001). Readers treat the de-duplicated union `domain ∪ domains` as
   *    the attached set — the BINDING `attachedDomainsOf` helper (registry-schema.ts, FR-021).
   */
  deploy?: { target?: string; domain?: string; domains?: string[] };
}

/**
 * The whole workspace as the dashboard holds it in memory. A read-time cache over the Git repo —
 * never a source of truth (the repo is). `projects` is empty on a usable first-run workspace.
 */
export interface Workspace {
  config: WorkspaceConfig;
  team: TeamConfig;
  projects: ProjectRegistryEntry[];
  /** The committed `.ever/` guidance + state the dashboard ships with the workspace. */
  state: WorkspaceState;
}

/**
 * The dashboard's own committed `.ever/` folder (guidance + state — reviewable, data not code).
 * `.ever/` layout: an OPEN `filename → text` map — the dashboard reads any
 * committed `.ever/` file without enforcing a fixed sub-layout (max flexibility, §67/§71.5).
 */
export interface WorkspaceState {
  /** Relative file name → text content of each committed `.ever/` file the dashboard reads. */
  files: Record<string, string>;
}

/** The separate Git repo that actually holds a project's content (linked, not contained). */
export interface ProjectDataRepo {
  pointer: RepoPointer;
  /** Computed at read time via the GitHub token — distinguishes access problems from load failures. */
  access: 'ok' | 'unauthorized' | 'missing';
}

/** The git working state of the registry files (so an edit-in-progress is not mistaken for clean). */
export type RegistryRepoState = 'clean' | 'dirty' | 'conflicted';
