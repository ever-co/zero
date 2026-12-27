/**
 * @ever-zero/e2e — load trajectory tasks from the framework-owned `apps/e2e/tasks/` corpus (FR-016).
 *
 * Tasks are authored as YAML (`task-folder format`) and validated against {@link TrajectoryTask}
 * before they run, so a malformed budget or a non-`fixture://` sandbox is rejected at load, never
 * mid-run (NFR-006). The corpus is framework-owned (monorepo), NOT the site's `.ever/` data repo.
 */

import { readFile, readdir } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parse as parseYaml } from "yaml";

import { TrajectoryTask } from "./schemas.js";

/** The file extensions a task file may use. */
export const TASK_FILE_EXTENSIONS = [".yaml", ".yml"] as const;

/** Where the framework-owned task corpus lives (`apps/e2e/tasks/`). */
export function tasksRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "tasks");
}

/** True when `name` ends in a recognized task-file extension (case-insensitive). */
function isTaskFile(name: string): boolean {
  const ext = extname(name).toLowerCase();
  return (TASK_FILE_EXTENSIONS as readonly string[]).includes(ext);
}

/**
 * Parse + validate one task YAML file into a {@link TrajectoryTask}. On a parse/validation failure the
 * thrown error names the offending FILE (the underlying ZodError/YAML error is preserved as `cause`),
 * so a malformed task is attributable at a glance — it fails at LOAD, never mid-run (FR-010).
 */
export async function loadTask(path: string): Promise<TrajectoryTask> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (cause) {
    throw new Error(`could not read task file ${path}`, { cause });
  }
  let data: unknown;
  try {
    data = parseYaml(raw);
  } catch (cause) {
    throw new Error(`task file ${path} is not valid YAML`, { cause });
  }
  // `.parse` throws a ZodError with the offending field on a malformed task — fail at load (FR-010).
  const result = TrajectoryTask.safeParse(data);
  if (!result.success) {
    throw new Error(
      `task file ${path} is not a valid TrajectoryTask: ${result.error.message}`,
      { cause: result.error },
    );
  }
  return result.data;
}

/** Options for {@link loadCorpus}; defaults preserve the current (flat, top-level) behavior. */
export interface LoadCorpusOptions {
  /**
   * Recurse into subdirectories (default `false`). Lets a corpus be organized into folders (e.g.
   * `tasks/render/…`, `tasks/migration/…`) while still loading as one corpus. Flat by default so
   * existing callers are unaffected.
   */
  readonly recursive?: boolean;
}

/**
 * Load every `*.yaml` / `*.yml` task in `dir` (default: the corpus root) as a validated task.
 * Files are loaded in a STABLE (sorted-by-path) order so a corpus run is reproducible
 * (NFR-001-adjacent). With `{ recursive: true }` it also descends into subdirectories.
 */
export async function loadCorpus(
  dir: string = tasksRoot(),
  options: LoadCorpusOptions = {},
): Promise<TrajectoryTask[]> {
  const files = await listTaskFiles(dir, options.recursive ?? false);
  return Promise.all(files.map(loadTask));
}

/**
 * Enumerate the task files under `dir` in a stable sorted order WITHOUT parsing them. Useful for a
 * dry `--list` of the corpus, or to count cases before running. Honors the same recursion flag.
 */
export async function listTaskFiles(
  dir: string = tasksRoot(),
  recursive = false,
): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isFile() && isTaskFile(e.name)) {
      files.push(full);
    } else if (recursive && e.isDirectory()) {
      files.push(...(await listTaskFiles(full, true)));
    }
  }
  // Stable order so a corpus run is reproducible (NFR-001-adjacent).
  return files.sort();
}
