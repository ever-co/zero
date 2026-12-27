/**
 * `0 env run -- <cmd>` now EXECUTES the command with the env-var references injected (residual 034:
 * secret resolution in env run was a TODO(M4) no-op). It spawns the child, propagates the exit code,
 * and writes NOTHING to disk; the live secret DECRYPTION (by-name → value) stays the SecretsProvider's
 * half (TODO(infra)). Uses `node` (always an executable) so the test is platform-robust.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { EverYmlEnvOps } from "../../src/ops/environments.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

const YML = [
  "environments:",
  "  development:",
  "    env:",
  "      FLAG_ENV_RUN: '@flag-env-run'",
  "",
].join("\n");

describe("0 env run — really executes the command (034)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await fs.writeFile(path.join(dir, "ever.yml"), YML, "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("spawns the command and returns its exit code (0 for a clean exit)", async () => {
    const ops = new EverYmlEnvOps(dir);
    const res = await ops.run("development", [process.execPath, "-e", "process.exit(0)"]);
    expect(res.exitCode).toBe(0);
  });

  it("propagates a NON-zero exit code from the child", async () => {
    const ops = new EverYmlEnvOps(dir);
    const res = await ops.run("development", [process.execPath, "-e", "process.exit(3)"]);
    expect(res.exitCode).toBe(3);
  });

  it("injects the env-var references into the child env (read back via process.env)", async () => {
    const ops = new EverYmlEnvOps(dir);
    // The child exits 0 only if it sees the injected reference (by name — Principle 9).
    const res = await ops.run("development", [
      process.execPath,
      "-e",
      "process.exit(process.env.FLAG_ENV_RUN === '@flag-env-run' ? 0 : 9)",
    ]);
    expect(res.exitCode).toBe(0);
  });

  it("writes NOTHING to disk on the run path", async () => {
    const ops = new EverYmlEnvOps(dir);
    const before = (await fs.readdir(dir)).sort();
    await ops.run("development", [process.execPath, "-e", "0"]);
    const after = (await fs.readdir(dir)).sort();
    expect(after).toEqual(before);
  });

  it("an empty command is a no-op success (the injection plan is the result)", async () => {
    const ops = new EverYmlEnvOps(dir);
    const res = await ops.run("development", []);
    expect(res.exitCode).toBe(0);
  });
});
