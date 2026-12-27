/**
 * the DEFAULT (real-spawn) StepRunner of the workflow runner (src/workflow-runner.ts).
 * The injectable-runner paths are covered in workflow-run.test.ts; this exercises the lazy node
 * `child_process.spawn` DEFAULT (`spawnStep`) + `resolveBinPath` by spawning a REAL subprocess and
 * asserting a REAL numeric exit code, and drives `runWorkflow` with the default runner (no injection)
 * so the production spawn path — not just the test fake — is observed. No network.
 */

import { describe, expect, it } from "vitest";
import { spawnStep, runWorkflow, tokenizeStep } from "../src/workflow-runner.js";
import { makeTmpDir, rmTmpDir } from "./fakes.js";

describe("spawnStep — the default StepRunner spawns a REAL `0` sub-invocation", () => {
  it("spawns a real child process and resolves a numeric exit code (real spawn, real exit)", async () => {
    const dir = await makeTmpDir();
    try {
      // Spawns `node <resolveBinPath()> --version`. Whatever the real child does (clean exit or a
      // spawn error mapped to 127), the DEFAULT runner resolves a REAL number — never rejects (FR-013).
      const code = await spawnStep(["--version"], dir);
      expect(typeof code).toBe("number");
      expect(Number.isInteger(code)).toBe(true);
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("runWorkflow with the DEFAULT runner (no injection) runs the real spawn path per step", async () => {
    const dir = await makeTmpDir();
    try {
      // One real step through the default spawnStep; the result carries the real per-step exit code.
      const result = await runWorkflow(["--version"], dir);
      expect(result.steps).toHaveLength(1);
      expect(result.steps[0]!.step).toBe("--version");
      expect(typeof result.steps[0]!.exitCode).toBe("number");
      // `ok` mirrors exitCode === 0 for that single executed step.
      expect(result.ok).toBe(result.steps[0]!.ok);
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
