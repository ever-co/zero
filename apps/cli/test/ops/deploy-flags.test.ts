/**
 * `0 deploy` flags: default preview, --prod production, --prebuilt deploys the existing render
 * WITHOUT re-rendering (T008, FR-005).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  DeployOps,
  renderForDeploy,
  UnknownTargetEnvironmentError,
} from "../../src/ops/deploy-ops.js";
import { makeFakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

async function seedManifest(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, "ever.output"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "ever.output", "manifest.json"),
    JSON.stringify({
      renders: [{ id: "rndr_002", env: "production", commit: "b2", pinnedBy: { intent: "x", dataVersion: "v2", seed: 7 } }],
    }),
    "utf8",
  );
}

describe("deploy flags (FR-005)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await seedManifest(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("--prebuilt deploys the EXISTING render without re-rendering (no rebuild invoked)", async () => {
    const target = makeFakeDeployTarget();
    const ops = new DeployOps({ cwd: dir, target });
    const render = await renderForDeploy(dir, "production");
    const result = await ops.deploy(render, { prod: true, prebuilt: true });
    expect(result.url).toContain("rndr_002");
    // The deployed render is the existing one; no re-render entry point exists on this path.
    expect(target.deployed).toHaveLength(1);
    expect(target.deployed[0]!.id).toBe("rndr_002");
    expect(target).not.toHaveProperty("rerender");
  });

  it("default (no --prod) targets preview; --prod targets production", async () => {
    // renderForDeploy resolves the latest render for the env; preview has none → synthetic ref.
    const preview = await renderForDeploy(dir, "preview");
    expect(preview.env).toBe("preview");
    const prod = await renderForDeploy(dir, "production");
    expect(prod.env).toBe("production");
  });

  describe("--target=<custom-env> selects a named custom environment", () => {
    // RESOLVED: `--target=<name>` resolves a NAMED environment declared under ever.yml `environments:`
    // (beyond the three built-ins) and deploys to it (env = the named target). preview/--prod unchanged.
    async function seedEverYml(d: string, yml: string): Promise<void> {
      await fs.writeFile(path.join(d, "ever.yml"), yml, "utf8");
    }

    it("`--target=staging` deploys with env \"staging\" when ever.yml declares it", async () => {
      await seedEverYml(
        dir,
        "environments:\n  staging:\n    model: ever-provider-local\n    env:\n      API_URL: \"@staging-api\"\n",
      );
      const target = makeFakeDeployTarget();
      const ops = new DeployOps({ cwd: dir, target });

      // The render resolves to a synthetic ref stamped with the named env (no prebuilt staging render).
      const render = await renderForDeploy(dir, "staging");
      expect(render.env).toBe("staging");

      const result = await ops.deploy(render, { target: "staging" });
      // The deployed render carries env "staging" — the named target was selected (not preview/prod).
      expect(target.deployed).toHaveLength(1);
      expect(target.deployed[0]!.env).toBe("staging");
      expect(result.url).toContain(render.id);
    });

    it("resolveDeployTargetEnv resolves a declared named env and stamps a prebuilt render too", async () => {
      await seedEverYml(dir, "environments:\n  staging: {}\n");
      const target = makeFakeDeployTarget();
      const ops = new DeployOps({ cwd: dir, target });
      // The seeded manifest render id is rndr_002 (env production); --target re-stamps it to staging.
      const render = await renderForDeploy(dir, "production");
      await ops.deploy(render, { prebuilt: true, target: "staging" });
      expect(target.deployed[0]!.id).toBe("rndr_002"); // the existing render is shipped (prebuilt)…
      expect(target.deployed[0]!.env).toBe("staging"); // …re-stamped to the named target env.
    });

    it("an unknown --target errors clearly (never silently falls back to a default)", async () => {
      await seedEverYml(dir, "environments:\n  staging: {}\n");
      const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget() });
      const render = await renderForDeploy(dir, "production");
      await expect(ops.deploy(render, { target: "nope" })).rejects.toBeInstanceOf(
        UnknownTargetEnvironmentError,
      );
      // The error names the unknown target and lists the known set (built-ins + declared).
      await expect(ops.deploy(render, { target: "nope" })).rejects.toThrow(/Unknown --target environment "nope"/);
    });

    it("a built-in env name still works as a --target (production)", async () => {
      const target = makeFakeDeployTarget();
      const ops = new DeployOps({ cwd: dir, target });
      const render = await renderForDeploy(dir, "production");
      await ops.deploy(render, { target: "production" });
      expect(target.deployed[0]!.env).toBe("production");
    });
  });
});
