/**
 * `0 deploy` makes an HONEST re-render claim (re-audit #3/#8). The earlier result claimed
 * `rerendered: !flags.prebuilt`, but the CLI deploy path NEVER re-renders — with or without
 * `--prebuilt` it ships an EXISTING `0 build` artifact (or a synthetic placeholder reference when none
 * exists on disk); a true re-render is the runtime engine's job, invoked by `0 build`. The command now
 * reports `rerendered: false` with the render's honest `renderSource`.
 *
 * These tests assert REAL behavior creds-free (a tmp repo + an injected fake DeployTarget — no network,
 * no real render engine):
 *   - `resolveDeployRender` reports `existing` when a manifest render is present, `synthetic` when not;
 *   - the deploy command's emitted result carries `rerendered: false` + the honest source for BOTH the
 *     default deploy and `--prebuilt` (the prior `!prebuilt` lie is gone).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import Deploy from "../../src/commands/deploy.js";
import { runBuild } from "../../src/ops/build-op.js";
import type { DeployTargetOps } from "../../src/ops/contracts.js";
import { resolveNodeDeployOps, resolveDeployRender } from "../../src/ops/deploy-ops.js";
import { makeFakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

async function seedManifest(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, "ever.output"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "ever.output", "manifest.json"),
    JSON.stringify({
      renders: [
        { id: "rndr_007", env: "production", commit: "c7", pinnedBy: { intent: "home", dataVersion: "v1", seed: 3 } },
      ],
    }),
    "utf8",
  );
}

describe("resolveDeployRender — honest render source (creds-free)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("reports `existing` and the real render id when a `0 build` artifact is on disk", async () => {
    await seedManifest(dir);
    const { render, source } = await resolveDeployRender(dir, "production");
    expect(source).toBe("existing");
    expect(render.id).toBe("rndr_007");
  });

  it("reports `synthetic` with a placeholder reference when NO render exists for the env", async () => {
    const { render, source } = await resolveDeployRender(dir, "preview", "render-fixed");
    expect(source).toBe("synthetic");
    expect(render.id).toBe("render-fixed");
    expect(render.output).toBe("ever.output/");
  });
});

/**
 * Drive the REAL `Deploy.oneShot` with a stubbed oclif `parse` (canned flags) + a `CommandContext`
 * whose `resolved` registry resolves the injected fake DeployTarget — exercising the command's actual
 * result-builder (not a re-implementation). The fake target records the render it shipped.
 */
class TestDeploy extends Deploy {
  constructor(
    private readonly flags: { prod: boolean; prebuilt: boolean; target?: string; json: boolean },
    private readonly ctx: CommandContext,
  ) {
    // oclif Command(argv, config) — argv/config are unused because we stub parse().
    super([], {} as never);
  }
  // Stub oclif arg parsing with the canned flags.
  override async parse(): Promise<{ flags: typeof this.flags; args: Record<string, never>; argv: string[]; raw: never[] }> {
    return { flags: this.flags, args: {}, argv: [], raw: [] };
  }
  // Expose the protected one-shot body for a direct, deterministic assertion.
  async runOneShot(): Promise<VerbResult> {
    return this.oneShot(this.ctx);
  }
}

function ctxWith(dir: string, target: DeployTargetOps): CommandContext {
  // A minimal CommandContext whose resolved registry resolves the deploy target (what resolveTarget reads).
  const resolved = { registry: { resolve: () => target } } as unknown as CommandContext["resolved"];
  return { cwd: dir, isEverRepo: true, resolved } as unknown as CommandContext;
}

describe("0 deploy — HONEST rerendered claim (re-audit #3/#8)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await seedManifest(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("hands a real build to the registered Node target and records the existing render", async () => {
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    const index = path.join(dir, "content", "index.md");
    await fs.writeFile(index, "# First edition");
    await runBuild(dir, "preview", { localBake: true });
    const html = await fs.readFile(path.join(dir, "ever.output", "public", "index.html"), "utf8");
    await fs.writeFile(index, "# Next edition");
    const node = await resolveNodeDeployOps();
    if (!node || !("stopAll" in node) || typeof node.stopAll !== "function") throw new Error("missing Node ops");
    try {
      const deploy = new TestDeploy({ prod: false, prebuilt: true, json: true }, ctxWith(dir, node));
      const result = await deploy.runOneShot();
      expect(result.ok).toBe(true);
      const data = (result as { output: Record<string, unknown> }).output;
      expect(data).toMatchObject({ renderSource: "existing", rerendered: false, prebuilt: true });
      const response = await fetch(String(data.url));
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(html);
      const history = await fs.readFile(path.join(dir, "ever.output", "deployments.json"), "utf8");
      expect(history).toContain(data.renderId);
    } finally {
      await node.stopAll();
    }
  });

  it("default deploy reports rerendered:false (CLI never re-renders) + the existing source", async () => {
    const target = makeFakeDeployTarget();
    const cmd = new TestDeploy({ prod: true, prebuilt: false, json: false }, ctxWith(dir, target));
    const result = await cmd.runOneShot();
    expect(result.ok).toBe(true);
    const data = (result as { output: Record<string, unknown> }).output;
    // The honest claim: NO re-render happened on the CLI deploy path (the prior `!prebuilt` lie is gone).
    expect(data.rerendered).toBe(false);
    expect(data.renderSource).toBe("existing");
    expect(data.renderId).toBe("rndr_007");
    expect(String(data.rerenderNote)).toMatch(/no re-render|0 build/);
    // The shipped render is the existing artifact (the fake target deployed it as-is).
    expect(target.deployed).toHaveLength(1);
    expect(target.deployed[0]!.id).toBe("rndr_007");
  });

  it("--prebuilt ALSO reports rerendered:false (no re-render either way — claim is consistent + honest)", async () => {
    const target = makeFakeDeployTarget();
    const cmd = new TestDeploy({ prod: true, prebuilt: true, json: false }, ctxWith(dir, target));
    const result = await cmd.runOneShot();
    const data = (result as { output: Record<string, unknown> }).output;
    expect(data.rerendered).toBe(false);
    expect(data.prebuilt).toBe(true);
    expect(data.renderSource).toBe("existing");
  });

  it("with NO render on disk the source is honestly `synthetic` and still rerendered:false", async () => {
    await fs.rm(path.join(dir, "ever.output"), { recursive: true, force: true });
    const target = makeFakeDeployTarget();
    const cmd = new TestDeploy({ prod: false, prebuilt: false, json: false }, ctxWith(dir, target));
    const result = await cmd.runOneShot();
    const data = (result as { output: Record<string, unknown> }).output;
    expect(data.rerendered).toBe(false);
    expect(data.renderSource).toBe("synthetic");
    expect(String(data.rerenderNote)).toMatch(/0 build/);
  });
});
