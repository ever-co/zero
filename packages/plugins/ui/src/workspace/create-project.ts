/**
 * Create a project = write ONE `projects/<name>.yml` registry entry (FR-007).
 *
 * The entry records the project's name · a pointer to its OWN data repo · the setup inferred at
 * import · render/deploy config — and NOTHING else. The project's CONTENT lives in its own data
 * repo (project ↔ repo) and is NEVER copied into the workspace. We validate the entry through the
 * registry schema (whose `.strict()` rule structurally forbids a content field) before writing,
 * refuse a duplicate name, and emit declarative YAML (never code).
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { stringify as stringifyYaml } from 'yaml';

import { expectValid, parseProjectEntry } from './registry-schema.js';
import type { InferredSetup, ProjectRegistryEntry, RepoPointer } from './model.js';
import type { ResolvedWorkspace } from './resolve-workspace.js';

/** Input to create a project — a name and a pointer to its OWN data repo (never its content). */
export interface CreateProjectInput {
  readonly name: string;
  /** Pointer to the project's OWN data repo. `host` defaults to "github". */
  readonly dataRepo: { host?: string; owner: string; repo: string; ref?: string };
  readonly setup?: InferredSetup;
  readonly render?: { renderer?: string };
  readonly deploy?: { target?: string; domain?: string };
  /**
   * Upper bound on the project name length (default {@link DEFAULT_MAX_PROJECT_NAME_LENGTH}).
   * Additive — omit it to keep the current behavior.
   */
  readonly maxNameLength?: number;
}

/** A conflict surfaced distinctly so the UI can prompt for a different name. */
export class DuplicateProjectError extends Error {
  override readonly name = 'DuplicateProjectError';
  readonly projectName: string;
  constructor(projectName: string, path: string) {
    super(`A project named "${projectName}" already exists (${path}). Choose a different name.`);
    this.projectName = projectName;
    Object.setPrototypeOf(this, DuplicateProjectError.prototype);
  }
}

/** Reject names that would escape the projects/ dir or collide with the filesystem. */
const SAFE_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/i;

/**
 * Upper bound on a project name's length. Generous — no realistic name approaches it — so this only
 * guards against a pathological value that could blow past a filesystem path limit. Configurable per
 * call via {@link CreateProjectInput.maxNameLength} (defaulting here keeps existing behavior).
 */
export const DEFAULT_MAX_PROJECT_NAME_LENGTH = 100;

/** The absolute path the entry for `name` would live at. */
export function projectEntryPath(ws: ResolvedWorkspace, name: string): string {
  return join(ws.projectsDir, `${name}.yml`);
}

/**
 * Build the typed registry entry from create input, applying the "github" host default. Pure — does
 * no I/O — so callers can validate/preview before writing.
 */
export function buildProjectEntry(input: CreateProjectInput): ProjectRegistryEntry {
  const dataRepo: RepoPointer = {
    host: input.dataRepo.host && input.dataRepo.host.length ? input.dataRepo.host : 'github',
    owner: input.dataRepo.owner,
    repo: input.dataRepo.repo,
  };
  if (input.dataRepo.ref) dataRepo.ref = input.dataRepo.ref;

  const entry: ProjectRegistryEntry = {
    name: input.name,
    dataRepo,
    setup: input.setup ?? {},
  };
  if (input.render) entry.render = input.render;
  if (input.deploy) entry.deploy = input.deploy;
  return entry;
}

/**
 * Write a new `projects/<name>.yml`. Validates the entry (registry-not-vault enforced by the
 * schema's `.strict()`), refuses a duplicate, and writes declarative YAML. Returns the validated
 * entry + the path it was written to. NO project content is ever written here.
 */
export function createProject(
  ws: ResolvedWorkspace,
  input: CreateProjectInput,
): { entry: ProjectRegistryEntry; path: string } {
  const maxLen = input.maxNameLength ?? DEFAULT_MAX_PROJECT_NAME_LENGTH;
  if (!SAFE_NAME_RE.test(input.name)) {
    throw new Error(
      `Invalid project name "${input.name}" — use letters, digits, ".", "_", or "-" (no path separators).`,
    );
  }
  if (input.name.length > maxLen) {
    throw new Error(
      `Invalid project name "${input.name}" — must be at most ${maxLen} characters.`,
    );
  }

  const path = projectEntryPath(ws, input.name);
  if (existsSync(path)) throw new DuplicateProjectError(input.name, path);

  // Round-trip through the validator so the on-disk file is guaranteed schema-valid + content-free.
  const entry = expectValid(parseProjectEntry(buildProjectEntry(input)), `new project "${input.name}"`);

  const yaml = stringifyYaml(entry, { indent: 2 });
  // `flag: 'wx'` makes the write fail if the file appeared between the existsSync check above and now
  // (a create/create race), which we translate back into the same DuplicateProjectError callers expect.
  try {
    writeFileSync(path, yaml, { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    // The `existsSync(path)` check above already rejects an existing entry; this EEXIST arm only fires
    // on a create/create TOCTOU race (the file appearing between the check and this `wx` write), which
    // is not reproducible in a single-threaded deterministic test.
    /* v8 ignore next 3 */
    if (isErrnoException(err) && err.code === 'EEXIST') {
      throw new DuplicateProjectError(input.name, path);
    }
    throw err;
  }
  return { entry, path };
}

/** Narrow an unknown error to a Node `ErrnoException` (has a string `code`). */
function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && typeof (err as NodeJS.ErrnoException).code === 'string';
}
