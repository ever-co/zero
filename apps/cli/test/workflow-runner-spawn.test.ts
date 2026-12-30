/**
 * the DEFAULT (real-spawn) StepRunner of the workflow runner (src/workflow-runner.ts).
 * The injectable-runner paths are covered in workflow-run.test.ts; this exercises the lazy node
 * `child_process.spawn` DEFAULT (`spawnStep`) + `cliArgs` by spawning a REAL subprocess and
 * requiring a successful version lookup, and drives `runWorkflow` with the default runner (no injection)
 * so the production spawn path — not just the test fake — is observed. No network.
 */

import { describe, expect, it } from "vitest";
import { spawnStep, runWorkflow, tokenizeStep } from "../src/workflow-runner.js";
import { makeTmpDir, rmTmpDir } from "./fakes.js";

describe("spawnStep — the default StepRunner spawns a REAL `0` sub-invocation", () => {
  it("loads the CLI entry point and exits successfully for --version", async () => {
    const dir = await makeTmpDir();
    try {
      expect(await spawnStep(["--version"], dir)).toBe(0);
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("runWorkflow with the DEFAULT runner (no injection) runs the real spawn path per step", async () => {
    const dir = await makeTmpDir();
    try {
      const result = await runWorkflow(["--version"], dir);
      expect(result).toEqual({ ok: true, steps: [{ step: "--version", exitCode: 0, ok: true }] });
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("a blank/whitespace-only step is a no-op success (defensive empty-argv branch)", async () => {
    // tokenizeStep collapses whitespace to []; runWorkflow records that step as a no-op success
    // WITHOUT spawning anything (the empty-argv branch).
    expect(tokenizeStep("   ")).toEqual([]);
    const result = await runWorkflow(["   "], "/repo");
    expect(result.ok).toBe(true);
    expect(result.steps[0]).toEqual({ step: "   ", exitCode: 0, ok: true });
  });
});
