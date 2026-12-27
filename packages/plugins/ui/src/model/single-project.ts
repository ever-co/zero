/**
 * The headless SINGLE-PROJECT model (019 FR-010, single-project mode).
 *
 * The package's workspace surface (`./workspace/*`) loads a multi-project registry from a
 * ever-workspace repo (`ever.yml` + `team.yml` + `projects/*.yml`). The CLI's `0 ui --project <repo>`
 * mode (and the Platform's single-project surfaces) instead point at ONE data repo with no workspace
 * registry. {@link SingleProjectModel} is that headless, registry-free shape; {@link
 * singleProjectFromDataRepo} builds it from a bare data-repo pointer with optimistic defaults
 * (probing repo access / status is a downstream concern, not a model-construction concern).
 *
 * Stays 100% headless (no React/Solid, no HTTP) so it lowers to any renderer (Phase 3+). Reuses
 * {@link RepoPointer} from the workspace model so a single project and a registry entry speak the
 * same data-repo vocabulary.
 */

import type { RepoPointer } from '../workspace/model.js';

/** Data-repo reachability — distinguishes an access problem from a generic load failure. */
export type SingleProjectAccess = 'ok' | 'unauthorized' | 'missing';

/** Provisioning/lifecycle status of the project (drives the status badge + dangling alert). */
export type SingleProjectStatus = 'active' | 'provisioning' | 'dangling' | 'archived';

/**
 * A single project pointed at one data repo, with NO workspace registry. The headless core models,
 * projects, and serializes from this shape exactly as it does from a workspace `RenderedView`.
 */
export interface SingleProjectModel {
  /** Display name (often == the data repo name). */
  readonly name: string;
  /** Pointer to the project's OWN data repo (project ↔ repo), never its content. */
  readonly dataRepo: RepoPointer;
  /** Effective renderer token (defaults to `solid`). */
  readonly renderer: string;
  /** Optional deploy-target token (e.g. `node`, `vercel`). */
  readonly deployTarget?: string;
  /** Optional default branch of the data repo. */
  readonly defaultBranch?: string;
  /** Optional visibility of the project. */
  readonly visibility?: 'public' | 'private';
  /** Data-repo reachability (optimistic `ok` until probed). */
  readonly access: SingleProjectAccess;
  /** Lifecycle status (optimistic `active` until probed). */
  readonly status: SingleProjectStatus;
}

/** Input to {@link singleProjectFromDataRepo} — a data-repo pointer plus optional config/overrides. */
export interface SingleProjectInput {
  readonly name: string;
  readonly dataRepo: RepoPointer;
  readonly renderer?: string;
  readonly deployTarget?: string;
  readonly defaultBranch?: string;
  readonly visibility?: 'public' | 'private';
  readonly access?: SingleProjectAccess;
  readonly status?: SingleProjectStatus;
}

/** The renderer used when the input declares none (matches the workspace DEFAULT_RENDERER). */
const DEFAULT_RENDERER = 'solid';

/** A `--project` spec: `host:owner/repo` or bare `owner/repo` (host defaults to github). */
const PROJECT_SPEC_RE = /^(?:([a-z0-9.-]+):)?([^/\s:]+)\/([^/\s:]+)$/i;

/**
 * Parse a `0 ui --project` spec (`github:acme/jobs`, `gitlab:acme/jobs`, or bare `acme/jobs`) into a
 * {@link RepoPointer}, defaulting the host to `github`. Throws a legible error on a malformed spec so
 * the CLI surfaces it rather than silently serving the wrong thing.
 */
export function parseProjectSpec(spec: string): RepoPointer {
  const m = PROJECT_SPEC_RE.exec(spec.trim());
  if (!m) {
    throw new Error(
      `Invalid --project "${spec}". Expected host:owner/repo or owner/repo (e.g. github:acme/jobs).`,
    );
  }
  return { host: m[1] ?? 'github', owner: m[2]!, repo: m[3]! };
}

/**
 * Build a {@link SingleProjectModel} from a data-repo pointer with sensible, optimistic defaults
 * (`renderer:'solid'`, `access:'ok'`, `status:'active'`). Probing real access/status is a downstream
 * step that produces a refined model; this constructor never touches the network.
 */
export function singleProjectFromDataRepo(input: SingleProjectInput): SingleProjectModel {
  return {
    name: input.name,
    dataRepo: input.dataRepo,
    renderer: input.renderer ?? DEFAULT_RENDERER,
    deployTarget: input.deployTarget,
    defaultBranch: input.defaultBranch,
    visibility: input.visibility,
    access: input.access ?? 'ok',
    status: input.status ?? 'active',
  };
}
