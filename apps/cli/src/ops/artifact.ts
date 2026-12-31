/**
 * ops/artifact — the immutable-render reference + retention guard (T024, FR-004).
 *
 * `0 build` emits an immutable render under `ever.output/` (the Build-Output-API analog, §62). The
 * render is pinned by `(intent, dataVersion, seed)` and is reproducible by construction (Principle 3).
 * `ever.output/` is NEVER committed to the data repo (Principle 1).
 *
 * LOAD-BEARING INVARIANT: when a referenced render is pruned/missing, resolution FAILS CLEARLY —
 * promote/rollback NEVER silently rebuild (FR-004, edge case "promote/rollback to a render that no
 * longer exists").
 *
 * TODO(M5): live retention window + rollback depth come from the resolved DeployTarget's render
 *   store — deferred: requires the live deploy store (infra, M5); this local resolver reads the
 *   `ever.output/` manifest the runtime writes and fails clearly on a missing render.
 *   Rollback depth is still open (research.md).
 */

import { randomUUID } from "node:crypto";
import { BUILD_INTENT, localRender } from "./local-render.js";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { Environment, ImmutableRender } from "./contracts.js";

/** Raised when an ops verb references a render that no longer exists (never silently rebuild). */
export class RenderNotFoundError extends Error {
  readonly code = "render-not-found" as const;
  constructor(readonly renderId: string) {
    super(
      `Render "${renderId}" is not available (pruned or missing). promote/rollback re-point an ` +
        `EXISTING render — they NEVER rebuild (FR-004). Run \`0 build\` to produce a fresh render.`,
    );
    this.name = "RenderNotFoundError";
  }
}

/** The on-disk shape of an entry in the `ever.output/manifest.json` render index. */
interface RenderManifestEntry {
  id: string;
  env: Environment;
  commit: string;
  pinnedBy: { intent: string; dataVersion: string; seed: number };
}

interface RenderManifest {
  renders: RenderManifestEntry[];
}

/** Always `ever.output/` — the immutable artifact dir (§62). */
export const EVER_OUTPUT = "ever.output/" as const;

/** Read the `ever.output/manifest.json` render index, or an empty index if absent. */
async function readManifest(cwd: string, strict = false): Promise<RenderManifest> {
  const p = path.join(cwd, "ever.output", "manifest.json");
  try {
    const raw = await fs.readFile(p, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as RenderManifest).renders)) {
      return parsed as RenderManifest;
    }
    if (strict) throw new Error("Cannot update the malformed ever.output/manifest.json render index.");
  } catch (error) {
    if (strict && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return { renders: [] };
}

/** One working bundle can be replaced. Leave every adapter-managed render and index field intact. */
export async function registerBuild(cwd: string, env: Environment): Promise<void> {
  const index = await readManifest(cwd, true);
  const { id, commit, pinnedBy } = await localRender(cwd, env);
  const renders = index.renders.filter((entry) => entry.pinnedBy?.intent !== BUILD_INTENT);
  renders.push({ id, env, commit, pinnedBy });
  const dest = path.join(cwd, EVER_OUTPUT, "manifest.json");
  const temp = dest + "." + randomUUID();
  await fs.writeFile(temp, JSON.stringify({ ...index, renders }) + "\n", { flag: "wx" });
  await fs.rename(temp, dest);
}

/** Map a manifest entry to the immutable-render contract shape. */
function toRender(entry: RenderManifestEntry): ImmutableRender {
  return {
    id: entry.id,
    env: entry.env,
    commit: entry.commit,
    output: EVER_OUTPUT,
    pinnedBy: entry.pinnedBy,
  };
}

/**
 * Resolve an `ImmutableRender` by id from `ever.output/`. THROWS `RenderNotFoundError` when the id is
 * pruned/missing — the verb surfaces a clear failure rather than rebuilding (FR-004).
 */
export async function resolveRender(cwd: string, renderId: string): Promise<ImmutableRender> {
  const manifest = await readManifest(cwd);
  const entry = manifest.renders.find((r) => r.id === renderId);
  if (entry === undefined) {
    throw new RenderNotFoundError(renderId);
  }
  return toRender(entry);
}

/** Whether a render id is still present in `ever.output/` (the retention guard predicate). */
export async function renderExists(cwd: string, renderId: string): Promise<boolean> {
  const manifest = await readManifest(cwd);
  return manifest.renders.some((r) => r.id === renderId);
}

/** List all retained renders for an environment, newest first (the rollback-depth window). */
export async function listRenders(cwd: string, env?: Environment): Promise<readonly ImmutableRender[]> {
  const manifest = await readManifest(cwd);
  const entries = env === undefined ? manifest.renders : manifest.renders.filter((r) => r.env === env);
  return entries.map(toRender).reverse();
}

/** The most recent render `0 build` emitted (the default `0 deploy --prebuilt` target). */
export async function latestRender(cwd: string, env?: Environment): Promise<ImmutableRender | null> {
  const all = await listRenders(cwd, env);
  return all[0] ?? null;
}
