/**
 * promote/rollback re-point an EXISTING immutable render — there is NO rebuild entry point on this
 * path (T007, FR-002/-003/-004; quickstart §2).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { DeployOps, RenderNotFoundError } from "../../src/ops/deploy-ops.js";
import { makeFakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

async function seedManifest(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, "ever.output"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "ever.output", "manifest.json"),
    JSON.stringify({
      renders: [
        { id: "rndr_001", env: "production", commit: "a1", pinnedBy: { intent: "x", dataVersion: "v1", seed: 7 } },
        { id: "rndr_002", env: "production", commit: "b2", pinnedBy: { intent: "x", dataVersion: "v2", seed: 7 } },
      ],
    }),
    "utf8",
  );
}

describe("promote/rollback — re-point only, no rebuild (FR-004)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await seedManifest(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("promote(id) calls ONLY repointTo + the target has NO rebuildOnPromote member", async () => {
    const target = makeFakeDeployTarget();
    const ops = new DeployOps({ cwd: dir, target });
    await ops.promote("rndr_001");
    expect(target.repointTo).toHaveBeenCalledTimes(1);
    expect(target.repointTo).toHaveBeenCalledWith("rndr_001");
    // No rebuild/re-render entry point on the promote path (quickstart §2).
    expect(target).not.toHaveProperty("rebuildOnPromote");
  });

  it("a pruned/missing render id FAILS clearly rather than silently rebuilding", async () => {
    const target = makeFakeDeployTarget();
    const ops = new DeployOps({ cwd: dir, target });
    await expect(ops.promote("rndr_pruned")).rejects.toBeInstanceOf(RenderNotFoundError);
    expect(target.repointTo).not.toHaveBeenCalled();
  });

  it("bare rollback reverts to the previous production render via repointTo", async () => {
    const target = makeFakeDeployTarget({ productionRenderId: "rndr_002", previousProductionRenderId: "rndr_001" });
    const ops = new DeployOps({ cwd: dir, target });
    await ops.rollback();
    expect(target.repointTo).toHaveBeenCalledWith("rndr_001");
  });

  it("rollback with no previous production render reports 'nothing to roll back to'", async () => {
    const target = makeFakeDeployTarget({ productionRenderId: null, previousProductionRenderId: null });
    // No prior production render in the manifest either → bare rollback has nothing to revert to.
    await fs.writeFile(
      path.join(dir, "ever.output", "manifest.json"),
      JSON.stringify({ renders: [{ id: "rndr_002", env: "production", commit: "b2", pinnedBy: { intent: "x", dataVersion: "v2", seed: 7 } }] }),
      "utf8",
    );
    const ops = new DeployOps({ cwd: dir, target });
    await expect(ops.rollback()).rejects.toThrow(/nothing to roll back to/i);
  });

  it("promote/rollback status reports the pending re-point op", async () => {
    const target = makeFakeDeployTarget();
    const ops = new DeployOps({ cwd: dir, target });
    await ops.promote("rndr_001");
    const status = await ops.repointStatus();
    expect(status.pending).toBe(true);
    expect(status.to).toBe("rndr_001");
  });

  it("undoing a rollback is a promote (the same re-point entry point)", async () => {
    const target = makeFakeDeployTarget({ productionRenderId: "rndr_002", previousProductionRenderId: "rndr_001" });
    const ops = new DeployOps({ cwd: dir, target });
    await ops.rollback(); // → rndr_001
    await ops.promote("rndr_002"); // undo = promote back
    expect(target.repointTo).toHaveBeenLastCalledWith("rndr_002");
  });
});
