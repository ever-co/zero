/**
 * ops/artifact — the immutable-render reference + retention guard (T024, FR-004, FR-005).
 *
 * Directly exercises the load-bearing invariant: when a referenced render is pruned/missing,
 * resolution FAILS CLEARLY (`RenderNotFoundError`) — promote/rollback NEVER silently rebuild.
 * Also covers the retention-window helpers the rollback path reads: newest-first ordering, the
 * per-environment filter, and the `latestRender` default for `0 deploy --prebuilt`.
 *
 * Pure fs over a tmp `ever.output/manifest.json` — no model, no network, no real deploy target.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  EVER_OUTPUT,
  RenderNotFoundError,
  latestRender,
  listRenders,
  renderExists,
  resolveRender,
} from "../../src/ops/artifact.js";
import { renderForDeploy } from "../../src/ops/deploy-ops.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

interface Entry {
  id: string;
  env: "production" | "preview" | "development";
  commit: string;
}

/** Write `ever.output/manifest.json` with the given entries (in manifest/append order). */
async function writeManifest(dir: string, entries: Entry[]): Promise<void> {
  await fs.mkdir(path.join(dir, "ever.output"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "ever.output", "manifest.json"),
    JSON.stringify({
      renders: entries.map((e) => ({
        id: e.id,
        env: e.env,
        commit: e.commit,
        pinnedBy: { intent: "deploy", dataVersion: "v1", seed: 7 },
      })),
    }),
    "utf8",
  );
}

describe("ops/artifact — immutable render retention guard (FR-004)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("resolveRender returns the immutable render contract for a present id", async () => {
    await writeManifest(dir, [{ id: "rndr_a", env: "production", commit: "c1" }]);
    const render = await resolveRender(dir, "rndr_a");
    expect(render.id).toBe("rndr_a");
    expect(render.env).toBe("production");
    expect(render.commit).toBe("c1");
    // `output` is ALWAYS `ever.output/` and is never committed (Principle 1, §62).
    expect(render.output).toBe(EVER_OUTPUT);
    expect(render.pinnedBy.seed).toBe(7);
  });

  it("resolveRender THROWS RenderNotFoundError for a pruned id — NEVER silently rebuilds", async () => {
    await writeManifest(dir, [{ id: "rndr_a", env: "production", commit: "c1" }]);
    await expect(resolveRender(dir, "rndr_gone")).rejects.toBeInstanceOf(RenderNotFoundError);
    // The error names the missing id and the "re-point, never rebuild" contract (FR-004).
    await expect(resolveRender(dir, "rndr_gone")).rejects.toThrow(/rndr_gone/);
    await expect(resolveRender(dir, "rndr_gone")).rejects.toThrow(/never rebuild/i);
  });

  it("RenderNotFoundError carries a stable machine code + the offending id", async () => {
    const err = new RenderNotFoundError("rndr_x");
    expect(err.code).toBe("render-not-found");
    expect(err.renderId).toBe("rndr_x");
    expect(err.name).toBe("RenderNotFoundError");
  });

  it("a missing manifest resolves to empty — resolveRender still fails clearly (no rebuild)", async () => {
    // No ever.output/ at all → an empty render index, NOT a thrown fs error.
    await expect(resolveRender(dir, "anything")).rejects.toBeInstanceOf(RenderNotFoundError);
    expect(await renderExists(dir, "anything")).toBe(false);
    expect(await latestRender(dir)).toBeNull();
    expect(await listRenders(dir)).toEqual([]);
  });

  it("renderExists is the retention predicate (present vs pruned)", async () => {
    await writeManifest(dir, [{ id: "rndr_a", env: "production", commit: "c1" }]);
    expect(await renderExists(dir, "rndr_a")).toBe(true);
    expect(await renderExists(dir, "rndr_b")).toBe(false);
  });

  it("listRenders returns renders newest-first (the rollback-depth window)", async () => {
    // Manifest is append order (oldest first); listRenders reverses to newest-first.
    await writeManifest(dir, [
      { id: "rndr_old", env: "production", commit: "c1" },
      { id: "rndr_mid", env: "production", commit: "c2" },
      { id: "rndr_new", env: "production", commit: "c3" },
    ]);
    const ids = (await listRenders(dir, "production")).map((r) => r.id);
    expect(ids).toEqual(["rndr_new", "rndr_mid", "rndr_old"]);
  });

  it("listRenders filters by environment; omitting env returns all", async () => {
    await writeManifest(dir, [
      { id: "rndr_prod", env: "production", commit: "c1" },
      { id: "rndr_prev", env: "preview", commit: "c2" },
    ]);
    expect((await listRenders(dir, "preview")).map((r) => r.id)).toEqual(["rndr_prev"]);
    expect((await listRenders(dir)).map((r) => r.id).sort()).toEqual(["rndr_prev", "rndr_prod"]);
  });

  it("latestRender returns the most recent render for an env (the --prebuilt default)", async () => {
    await writeManifest(dir, [
      { id: "rndr_old", env: "preview", commit: "c1" },
      { id: "rndr_new", env: "preview", commit: "c2" },
    ]);
    const latest = await latestRender(dir, "preview");
    expect(latest?.id).toBe("rndr_new");
  });

  it("renderForDeploy reuses the latest render, else falls back to a synthetic ref", async () => {
    // With a manifest, deploy targets the existing latest render (no fresh synthetic id).
    await writeManifest(dir, [{ id: "rndr_latest", env: "production", commit: "c9" }]);
    const reused = await renderForDeploy(dir, "production");
    expect(reused.id).toBe("rndr_latest");

    // Empty manifest → a synthetic, pinned, reproducible ref pointing at ever.output/.
    const empty = await makeTmpDir();
    try {
      const fresh = await renderForDeploy(empty, "preview", "render-fixed");
      expect(fresh.id).toBe("render-fixed");
      expect(fresh.env).toBe("preview");
      expect(fresh.output).toBe(EVER_OUTPUT);
      expect(fresh.pinnedBy).toEqual({ intent: "deploy", dataVersion: "0", seed: 0 });
    } finally {
      await rmTmpDir(empty);
    }
  });

  it("a malformed manifest degrades to an empty index rather than crashing", async () => {
    await fs.mkdir(path.join(dir, "ever.output"), { recursive: true });
    await fs.writeFile(path.join(dir, "ever.output", "manifest.json"), "{ not json", "utf8");
    expect(await listRenders(dir)).toEqual([]);
    await expect(resolveRender(dir, "x")).rejects.toBeInstanceOf(RenderNotFoundError);
  });
});
