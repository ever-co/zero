/**
 * Read the ever-workspace registry into the typed `Workspace` model (FR-004/FR-005).
 *
 * Reads `ever.yml` + `team.yml` + every `projects/*.yml` + the committed `.ever/` folder from the
 * resolved workspace root, parses the YAML, and validates each file through the registry schema
 * (registry-not-vault + no-secrets enforced there). The result is an in-memory CACHE of the repo
 * state — never a source of truth (the repo is, §67). A workspace with zero `projects/*.yml` yields
 * the usable empty-state shape (a legible first-run, not an error).
 *
 * Git access: file CONTENT is read from the working tree via `node:fs` here; the git WORKING STATE
 * (clean/dirty/conflicted) is computed separately in `./repo-state.ts` via isomorphic-git. Reading
 * content from the checked-out tree is correct for the dashboard's render-from-data path.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

import { parse as parseYaml } from 'yaml';

import {
  expectValid,
  parseProjectEntry,
  parseTeamConfig,
  parseWorkspaceConfig,
} from './registry-schema.js';
import type {
  ProjectRegistryEntry,
  TeamConfig,
  Workspace,
  WorkspaceConfig,
  WorkspaceState,
} from './model.js';
import type { ResolvedWorkspace } from './resolve-workspace.js';

/** File extensions treated as YAML registry files. */
const YAML_EXTENSIONS: readonly string[] = ['.yml', '.yaml'];

/**
 * Read + parse one YAML file into an unknown JS value (caller validates the shape). A YAML syntax
 * error is re-thrown with the offending file path attached so the failure is legible rather than an
 * opaque parser error far from its source.
 */
function readYaml(path: string): unknown {
  const text = readFileSync(path, 'utf8');
  try {
    return parseYaml(text) as unknown;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse YAML in ${path}: ${detail}`, { cause: err });
  }
}

function readWorkspaceConfig(ws: ResolvedWorkspace): WorkspaceConfig {
  return expectValid(parseWorkspaceConfig(readYaml(ws.configPath)), 'ever.yml');
}

function readTeamConfig(ws: ResolvedWorkspace): TeamConfig {
  const teamPath = join(ws.root, 'team.yml');
  if (!existsSync(teamPath)) {
    // A workspace must declare a team; surface this distinctly rather than rendering a teamless UI.
    throw new Error(`Missing team.yml in ${ws.root} — an ever-workspace declares one team locally (§67).`);
  }
  return expectValid(parseTeamConfig(readYaml(teamPath)), 'team.yml');
}

/** List `projects/*.yml` (sorted) — the registry entries. Empty array on a first-run workspace. */
export function listProjectFiles(ws: ResolvedWorkspace): string[] {
  if (!existsSync(ws.projectsDir)) return [];
  // `withFileTypes` lets us skip a directory that merely ends in `.yml` (only real files are entries).
  return readdirSync(ws.projectsDir, { withFileTypes: true })
    .filter((d) => d.isFile() && YAML_EXTENSIONS.includes(extname(d.name).toLowerCase()))
    .map((d) => d.name)
    .sort()
    .map((name) => join(ws.projectsDir, name));
}

function readProjects(ws: ResolvedWorkspace): ProjectRegistryEntry[] {
  return listProjectFiles(ws).map((file) =>
    expectValid(parseProjectEntry(readYaml(file)), `project registry entry ${file}`),
  );
}

/** Read the committed `.ever/` guidance+state as a flat name→text map (data, never code). */
function readWorkspaceState(ws: ResolvedWorkspace): WorkspaceState {
  const files: Record<string, string> = {};
  if (!existsSync(ws.stateDir)) return { files };
  // `withFileTypes` avoids a per-entry statSync syscall (faster on a directory of guidance files).
  for (const entry of readdirSync(ws.stateDir, { withFileTypes: true })) {
    if (entry.isFile()) files[entry.name] = readFileSync(join(ws.stateDir, entry.name), 'utf8');
  }
  return { files };
}

/**
 * Read the whole workspace into the typed model. Validation failures throw a readable error naming
 * the offending file; a workspace with no projects returns `projects: []` (the empty-state shape).
 */
export function readRegistry(ws: ResolvedWorkspace): Workspace {
  return {
    config: readWorkspaceConfig(ws),
    team: readTeamConfig(ws),
    projects: readProjects(ws),
    state: readWorkspaceState(ws),
  };
}
