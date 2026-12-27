/**
 * Registry git-state + project data-repo access (Edge Cases; data-model `ProjectDataRepo`).
 *
 * Two distinct concerns, both about NOT mistaking an access/edit problem for a generic load failure:
 *   1. The git working state of the registry files — clean vs. an uncommitted edit-in-progress vs.
 *      a merge conflict — so the dashboard never renders a half-edited registry as authoritative.
 *   2. Whether a project's OWN data repo is reachable with the current GitHub token —
 *      `ok | unauthorized | missing` — so a 401/404 surfaces as an access problem, not a load error.
 *
 * Both are behind small injectable PORTS so this module stays vendor-free and typechecks without
 * pinning isomorphic-git's / Octokit's exact surface (the plan names both; their concrete clients
 * are wired at the call site).
 */
import type { ProjectDataRepo, RegistryRepoState, RepoPointer } from './model.js';
import type { ResolvedWorkspace } from './resolve-workspace.js';

/**
 * Port over the git working-tree status of a repo path. The default implementation uses
 * isomorphic-git's `statusMatrix` (Appendix L.4); injected here so this module needs no git import.
 *
 * Returns one entry per changed file. `conflicted` is true for a path in a merge-conflict state.
 */
export interface GitStatusPort {
  changes(dir: string): Promise<Array<{ path: string; conflicted: boolean }>>;
}

/**
 * Port over "can this repo be read with the current token". The default implementation is a thin
 * Octokit `repos.get` call mapping 200→ok, 401/403→unauthorized, 404→missing. Injected so this
 * module needs no Octokit import and stays testable with a stub.
 */
export interface RepoAccessPort {
  probe(pointer: RepoPointer): Promise<'ok' | 'unauthorized' | 'missing'>;
}

/** Classify the registry's git working state from a status port. */
export async function registryRepoState(
  ws: ResolvedWorkspace,
  git: GitStatusPort,
): Promise<RegistryRepoState> {
  const changes = await git.changes(ws.root);
  if (changes.some((c) => c.conflicted)) return 'conflicted';
  // Only registry files (ever.yml / team.yml / projects/** / .ever/**) make the registry "dirty".
  const dirty = changes.some((c) => isRegistryPath(c.path));
  return dirty ? 'dirty' : 'clean';
}

/** Top-level registry files (exact match) that make the registry dirty when changed. */
const REGISTRY_FILES: readonly string[] = ['ever.yml', 'team.yml'];

/** Registry directories (prefix match) whose changes make the registry dirty. */
const REGISTRY_DIRS: readonly string[] = ['projects/', '.ever/'];

/**
 * Is `p` a path inside the registry (ever.yml / team.yml / projects/** / .ever/**)? Windows-style
 * backslash separators are normalised first so the classification is platform-independent.
 */
export function isRegistryPath(p: string): boolean {
  if (!p) return false;
  const norm = p.replace(/\\/g, '/');
  return REGISTRY_FILES.includes(norm) || REGISTRY_DIRS.some((dir) => norm.startsWith(dir));
}

/**
 * Resolve a project's data-repo access state via the access port. Never throws for an access
 * problem — it RETURNS the state so the project view can render the distinct condition.
 */
export async function projectDataRepoAccess(
  pointer: RepoPointer,
  access: RepoAccessPort,
): Promise<ProjectDataRepo> {
  try {
    return { pointer, access: await access.probe(pointer) };
  } catch {
    // A transport failure is treated as "missing" from the dashboard's perspective (still distinct
    // from a registry load failure, which would have thrown earlier).
    return { pointer, access: 'missing' };
  }
}
