/**
 * repo-context — the cheap, NO-MODEL filesystem gate that decides the bare-`0` branch and
 * gates non-scaffold verbs (data-model §1; research D1/D10).
 *
 * The branch decision MUST be a filesystem gate — no model call decides the register.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";

/** The directory state used to branch bare-`0` (data-model §1). */
export type DirState = "empty" | "has-content" | "detected-app" | "ever-repo";

/** Detected pre-existing app framework (signal scan only; detection lives in feature 011/015). */
export type DetectedApp = "next" | "astro" | null;

export interface RepoContext {
  cwd: string;
  /** true iff ever.yml + .ever/ are present here (gates non-scaffold verbs). */
  isEverRepo: boolean;
  dirState: DirState;
  detectedApp: DetectedApp;
  /** absolute path to ever.yml when present. */
  everYmlPath: string | null;
  /** absolute path to the .ever/ dir when present. */
  everDir: string | null;
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

/** Use feature 011's filesystem signals while preserving the CLI's public framework tokens. */
async function detectApp(cwd: string): Promise<DetectedApp> {
  const { detectApp: detect } = await import("create-ever-zero");
  const { framework } = await detect(cwd);
  return framework === "nextjs" ? "next" : framework;
}

/** Resolve the repo context for a cwd — the load-bearing two-register gate (no model call). */
export async function resolveRepoContext(cwd: string): Promise<RepoContext> {
  const everYmlPath = (await exists(path.join(cwd, "ever.yml")))
    ? path.join(cwd, "ever.yml")
    : null;
  const everDir = (await exists(path.join(cwd, ".ever"))) ? path.join(cwd, ".ever") : null;
  const isEverRepo = everYmlPath !== null && everDir !== null;

  if (isEverRepo) {
    return { cwd, isEverRepo, dirState: "ever-repo", detectedApp: null, everYmlPath, everDir };
  }

  const detectedApp = await detectApp(cwd);
  if (detectedApp !== null) {
    return { cwd, isEverRepo, dirState: "detected-app", detectedApp, everYmlPath, everDir };
  }

  let entries: string[] = [];
  try {
    entries = (await fs.readdir(cwd)).filter((e) => e !== ".git" && e !== ".DS_Store");
  } catch {
    entries = [];
  }
  const dirState: DirState = entries.length === 0 ? "empty" : "has-content";
  return { cwd, isEverRepo, dirState, detectedApp: null, everYmlPath, everDir };
}
