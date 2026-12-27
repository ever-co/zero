/**
 * `0 deploy --target-type <node|vercel|...>` — the deploy TARGET TYPE flag (the REF-MISMATCH fix),
 * DISTINCT from `--target=<env>`. Asserts:
 *   - `--target-type node` resolves the OSS node target (the default; reported as `targetType: node`);
 *   - an UNKNOWN `--target-type` fails clearly with `unknown-target-type` (never a silent node default);
 *   - `--target=preview` (the ENVIRONMENT flag) is UNCHANGED by the new target-type flag — both
 *     coexist: target-type selects the family, target selects the env.
 *
 * Drives the REAL `Deploy.oneShot` with a CommandContext that resolves a fake target through the
 * registry (so the node fallback is not needed) + a creds-free repo on disk (FR-013, Principle 4).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Deploy from "../../src/commands/deploy.js";
import { makeFakeDeployTarget, type FakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

type Flags = {
  prod: boolean;
  prebuilt: boolean;
  target?: string;
  "target-type"?: string;
  json: boolean;
};

/** Drive the REAL `Deploy.oneShot` with canned flags + a CommandContext that resolves a fake target. */
class TestDeploy extends Deploy {
  constructor(
    private readonly flags: Flags,
    private readonly ctx: CommandContext,
  ) {
    super([], {} as never);
  }
  override async parse(): Promise<{ flags: Flags; args: Record<string, never>; argv: string[]; raw: never[] }> {
    return { flags: this.flags, args: {}, argv: [], raw: [] };
  }
  async runOneShot(): Promise<VerbResult> {
    return this.oneShot(this.ctx);
  }
}

/** A CommandContext whose registry resolves the fake target (so no node fallback is needed). */
function ctxWith(dir: string, target: FakeDeployTarget | null, deployTargetType = "node"): CommandContext {
  const resolved = { registry: { resolve: () => target } } as unknown as CommandContext["resolved"];
  return { cwd: dir, isEverRepo: true, resolved, deployTargetType } as unknown as CommandContext;
}

function output(result: VerbResult): Record<string, unknown> {
  return (result as { output: Record<string, unknown> }).output;
}

describe("0 deploy --target-type — deploy target-type selection (distinct from --target=env)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("--target-type node resolves the OSS node target + reports targetType: node", async () => {
    await makeEverRepo(dir, "plugins: []\n");
    const target = makeFakeDeployTarget();
    const cmd = new TestDeploy(
      { prod: false, prebuilt: false, "target-type": "node", json: false },
      ctxWith(dir, target),
    );
    const result = await cmd.runOneShot();
    expect(result.ok).toBe(true);
    expect(output(result).targetType).toBe("node");
    // The env default (no --prod, no --target) is still preview — target-type is orthogonal to env.
    expect(output(result).env).toBe("preview");
  });

  it("an UNKNOWN --target-type fails clearly with `unknown-target-type` (no silent node default)", async () => {
    await makeEverRepo(dir, "plugins: []\n");
    const target = makeFakeDeployTarget();
    const cmd = new TestDeploy(
      { prod: false, prebuilt: false, "target-type": "totally-not-a-target", json: false },
      ctxWith(dir, target),
    );
    const result = await cmd.runOneShot();
    expect(result.ok).toBe(false);
    expect(output(result).error).toBe("unknown-target-type");
    expect(output(result)["target-type"]).toBe("totally-not-a-target");
  });

  it("--target=preview (the ENVIRONMENT flag) is UNCHANGED — both flags coexist", async () => {
    await makeEverRepo(dir, "plugins: []\n");
    const target = makeFakeDeployTarget();
    // --target=preview selects the preview ENV; default target-type (node) selects the family.
    const cmd = new TestDeploy(
      { prod: false, prebuilt: false, target: "preview", json: false },
      ctxWith(dir, target),
    );
    const result = await cmd.runOneShot();
    expect(result.ok).toBe(true);
    expect(output(result).env).toBe("preview"); // the env flag still resolves to preview
    expect(output(result).targetType).toBe("node"); // the default target-type
  });

  it("the ever.yml `deploy:` token drives the default target-type at boot (ctx.deployTargetType)", async () => {
    await makeEverRepo(dir, "plugins: []\n");
    const target = makeFakeDeployTarget();
    // No --target-type flag → the boot-resolved ctx.deployTargetType (here: node) is used.
    const cmd = new TestDeploy(
      { prod: false, prebuilt: false, json: false },
      ctxWith(dir, target, "node"),
    );
    const result = await cmd.runOneShot();
    expect(result.ok).toBe(true);
    expect(output(result).targetType).toBe("node");
  });
});
