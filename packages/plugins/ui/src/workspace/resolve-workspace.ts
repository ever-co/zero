/**
 * `0 ui [path]` workspace resolution + validation (FR-002).
 *
 * Resolves the workspace root from an explicit `[path]`, `"."`, or the implicit cwd, then validates
 * that it is a real `ever-workspace` repo (an `ever.yml` plus a `projects/` registry directory)
 * BEFORE anything is served. When the target is NOT a valid workspace, we surface a clear, DISTINCT
 * error (not an empty dashboard) so the failure is legible.
 *
 * FR-002: surface BOTH a clear error-with-guidance AND an offer-to-initialise,
 * letting the user decide. This module stays a PURE resolver — it throws the typed
 * `WorkspaceResolutionError` (reason + path + guidance message); `runUiCommand` catches it, shows the
 * guidance, and (when given an interactive `confirm` + `initWorkspace`) offers to scaffold one.
 */
import { existsSync, statSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { isAbsolute, join, resolve as resolvePath } from 'node:path';

/** A located, validated workspace root on disk. */
export interface ResolvedWorkspace {
  /** Absolute path to the workspace repo root. */
  readonly root: string;
  /** Absolute path to `ever.yml`. */
  readonly configPath: string;
  /** Absolute path to the `projects/` registry directory. */
  readonly projectsDir: string;
  /** Absolute path to the committed `.ever/` guidance+state directory (may not yet exist). */
  readonly stateDir: string;
}

/** Why a path is not a usable workspace — distinct reasons so the UI can guide the user. */
export type WorkspaceResolutionReason =
  | 'not-found' // the path does not exist
  | 'not-a-directory' // the path exists but is a file
  | 'missing-ever-yml' // a directory, but no ever.yml — likely not a workspace
  | 'missing-projects'; // has ever.yml but no projects/ registry dir

/** A distinct, surfaceable resolution failure (never a generic load error). */
export class WorkspaceResolutionError extends Error {
  readonly reason: WorkspaceResolutionReason;
  readonly path: string;

  constructor(reason: WorkspaceResolutionReason, path: string, message: string) {
    super(message);
    this.name = 'WorkspaceResolutionError';
    this.reason = reason;
    this.path = path;
    Object.setPrototypeOf(this, WorkspaceResolutionError.prototype);
  }
}

/** Normalise the CLI `[path]` argument (`undefined` / `.` / relative / absolute) to an absolute path. */
export function resolveWorkspacePath(input?: string, cwd: string = process.cwd()): string {
  if (!input || input === '.' || input === './') return resolvePath(cwd);
  return isAbsolute(input) ? resolvePath(input) : resolvePath(cwd, input);
}

/**
 * Resolve + validate a workspace root. Throws {@link WorkspaceResolutionError} with a distinct
 * `reason` when the target is not a usable `ever-workspace`.
 */
export function resolveWorkspace(input?: string, cwd: string = process.cwd()): ResolvedWorkspace {
  const root = resolveWorkspacePath(input, cwd);

  // A single stat (in a try) settles both existence and directory-ness — fewer syscalls and no
  // exists→stat TOCTOU window than two separate probes.
  let rootStat: Stats;
  try {
    rootStat = statSync(root);
  } catch {
    throw new WorkspaceResolutionError(
      'not-found',
      root,
      `No such path: ${root}. Point \`0 ui\` at an ever-workspace repo (a folder with ever.yml).`,
    );
  }
  if (!rootStat.isDirectory()) {
    throw new WorkspaceResolutionError(
      'not-a-directory',
      root,
      `${root} is a file, not an ever-workspace directory.`,
    );
  }

  const configPath = join(root, 'ever.yml');
  if (!existsSync(configPath)) {
    throw new WorkspaceResolutionError(
      'missing-ever-yml',
      root,
      `${root} is not an ever-workspace: no ever.yml found. Run \`0 ui\` in a workspace repo, or initialise one first.`,
    );
  }

  const projectsDir = join(root, 'projects');
  if (!existsSync(projectsDir)) {
    throw new WorkspaceResolutionError(
      'missing-projects',
      root,
      `${root} has an ever.yml but no projects/ registry directory — it does not look like an ever-workspace.`,
    );
  }

  return { root, configPath, projectsDir, stateDir: join(root, '.ever') };
}

/** Non-throwing variant: `null` instead of an error, for callers that probe before committing. */
export function tryResolveWorkspace(
  input?: string,
  cwd: string = process.cwd(),
): ResolvedWorkspace | null {
  try {
    return resolveWorkspace(input, cwd);
  } catch (err) {
    if (err instanceof WorkspaceResolutionError) return null;
    throw err;
  }
}
