/**
 * `0 deploy --target=<name>` named-environment resolution + the deploy-failed fallback (FR-005, §70.1). These exercise the REAL `Deploy.oneShot` branches that the
 * existing `deploy-honesty` suite does NOT reach:
 *
 *   - `--target=<unknown>` → a clear `unknown-target` failure carrying the KNOWN env set (never a
 *     silent fall-back to a default), with the built-in env list reported back;
 *   - `--target=<custom>` declared under ever.yml `environments:` → deploy proceeds in that named env;
 *   - the deploy adapter throwing → the command catch surfaces a `deploy-failed` failure that STILL
 *     carries the deterministic, creds-free deploy PLAN (FR-013), so a credless environment gets a
 *     reviewable plan rather than a bare crash.
 *
 * All creds-free: a tmp ever repo + an injected fake DeployTarget — no network, no real render engine.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Deploy from "../../src/commands/deploy.js";
import { makeFakeDeployTarget, type FakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

type Flags = { prod: boolean; prebuilt: boolean; target?: string; json: boolean };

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

function ctxWith(dir: string, target: FakeDeployTarget | null): CommandContext {
  const resolved = { registry: { resolve: () => target } } as unknown as CommandContext["resolved"];
  return { cwd: dir, isEverRepo: true, resolved } as unknown as CommandContext;
}

describe("0 deploy --target — named-environment resolution + failure plan (creds-free)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("--target=<unknown> fails with `unknown-target` and reports the KNOWN env set (no silent default)", async () => {
    await makeEverRepo(dir, "plugins: []\n"); // no custom environments declared
    const target = makeFakeDeployTarget();
    const cmd = new TestDeploy({ prod: false, prebuilt: false, target: "staging", json: false }, ctxWith(dir, target));
    const result = await cmd.runOneShot();

    expect(result.ok).toBe(false);
    const data = (result as { output: Record<string, unknown> }).output;
    expect(data.error).toBe("unknown-target");
    expect(data.target).toBe("staging");
    // The clear error reports the built-in known set (the deploy never silently falls back to a default).
    expect(data.known).toEqual(expect.arrayContaining(["production", "preview", "development"]));
    expect(String(data.message)).toMatch(/staging/);
    // Nothing was shipped on the unknown-target path.
    expect(target.deployed).toHaveLength(0);
  });

  it("--target=<custom> declared under ever.yml `environments:` resolves + deploys in that named env", async () => {
    await makeEverRepo(
      dir,
      "plugins: []\nenvironments:\n  staging:\n    model: ever-provider-local\n",
    );
    const target = makeFakeDeployTarget();
    const cmd = new TestDeploy({ prod: false, prebuilt: false, target: "staging", json: false }, ctxWith(dir, target));
    const result = await cmd.runOneShot();

    expect(result.ok).toBe(true);
    const data = (result as { output: Record<string, unknown> }).output;
    expect(data.env).toBe("staging"); // the custom named env was honored
    expect(data.rerendered).toBe(false); // CLI deploy path never re-renders
    expect(target.deployed).toHaveLength(1); // the render WAS shipped to the named env
  });

  it("a throwing deploy adapter yields `deploy-failed` that STILL carries the deterministic plan (FR-013)", async () => {
    await makeEverRepo(dir, "plugins: []\n");
    // A target whose deploy() throws — the command catch must surface the failure + the credless plan.
    const target = makeFakeDeployTarget({
      deploy: async () => {
        throw new Error("no live target token");
      },
    });
    const cmd = new TestDeploy({ prod: true, prebuilt: false, json: false }, ctxWith(dir, target));
    const result = await cmd.runOneShot();

    expect(result.ok).toBe(false);
    const data = (result as { output: Record<string, unknown> }).output;
    expect(data.error).toBe("deploy-failed");
    expect(String(data.message)).toMatch(/no live target token/);
    // The reviewable plan is present even though the live upload failed (creds-free determinism). The
    // catch nests the env INSIDE the plan (as-built shape: `plan: { env, routes, ... }`).
    const plan = data.plan as Record<string, unknown>;
    expect(plan).toBeDefined();
    expect(plan.env).toBe("production");
    expect(Array.isArray(plan.routes)).toBe(true);
  });

  it("a non-ever repo (or null resolved) fails fast with `not-an-ever-repo`", async () => {
    // No makeEverRepo: isEverRepo false short-circuits before any plan work.
    const ctx = { cwd: dir, isEverRepo: false, resolved: null } as unknown as CommandContext;
    const cmd = new TestDeploy({ prod: false, prebuilt: false, json: false }, ctx);
    const result = await cmd.runOneShot();
    expect(result.ok).toBe(false);
    expect((result as { output: Record<string, unknown> }).output.error).toBe("not-an-ever-repo");
  });
});
