/**
 * `0 pull` now has a REAL, no-infra half: `DeployOps.pullPlan` reads the local binding + the env-var
 * references in scope (by name) so the command reports what it WOULD reconcile (residual 034). The
 * LIVE fetch of hosted settings stays TODO(infra). Distinct from `0 env pull` (a local env file).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { DeployOps } from "../../src/ops/deploy-ops.js";
import { makeFakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

const YML = [
  "link:",
  "  project: proj_123",
  "  target: deploy-vercel",
  "env:",
  "  GLOBAL_TOKEN: '@global-token'",
  "environments:",
  "  production:",
  "    env:",
  "      DATABASE_URL: '@db-url'",
  "",
].join("\n");

describe("DeployOps.pullPlan — the no-infra pull plan (034, FR-008)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await fs.writeFile(path.join(dir, "ever.yml"), YML, "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("reports the local binding + the env refs in scope (by name only)", async () => {
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget() });
    const plan = await ops.pullPlan("production");
    expect(plan.link).toEqual({ project: "proj_123", target: "deploy-vercel" });
    // production scope layers the env scope over the top-level env map; refs are by NAME.
    expect(plan.env_refs["GLOBAL_TOKEN"]).toBe("@global-token");
    expect(plan.env_refs["DATABASE_URL"]).toBe("@db-url");
  });

  it("with no env, reports just the top-level env refs + the binding", async () => {
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget() });
    const plan = await ops.pullPlan();
    expect(plan.env_refs["GLOBAL_TOKEN"]).toBe("@global-token");
    expect(plan.env_refs["DATABASE_URL"]).toBeUndefined(); // not in the unscoped top-level map.
  });

  it("returns a null binding when the repo is not linked", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "env: {}\n", "utf8");
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget() });
    const plan = await ops.pullPlan("production");
    expect(plan.link).toBeNull();
  });
});
