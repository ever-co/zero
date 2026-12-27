/**
 * @ever-zero/plugin-opengap — T015 hooks/workflows read as data, never executed (045, FR-008, FR-011).
 *
 * Offline-deterministic. Against `full/`, `hooks/` (`*.yaml` + scripts) and `workflows/` are
 * recognized AS DATA (their content is available to the hook/workflow surfaces) and recognizing them
 * EXECUTES NOTHING — `node:child_process` exec/spawn APIs are stubbed to throw for the duration, and
 * the call still succeeds (Principles 5/6). A recognized hook SCRIPT runs only behind the policy
 * gate + sandbox, never by the act of recognition.
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { recognizeHooks, recognizeWorkflows } from "../src/index.js";

// Make every child_process exec/spawn API THROW so any attempt to RUN a recognized hook script during
// recognition fails loudly. Recognition reads hooks/workflows AS DATA — it must never execute them.
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  const fail =
    (name: string) =>
    (): never => {
      throw new Error(`recognition must not execute: child_process.${name}`);
    };
  return {
    ...actual,
    exec: fail("exec"),
    execSync: fail("execSync"),
    spawn: fail("spawn"),
    spawnSync: fail("spawnSync"),
    execFile: fail("execFile"),
    execFileSync: fail("execFileSync"),
    fork: fail("fork"),
  };
});

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

describe("T015 — hooks + workflows recognized as data, never executed (FR-008, FR-011)", () => {
  it("recognizes hooks/ (yaml + scripts) with the `bridge` strategy", async () => {
    const status = await recognizeHooks(fx("full"));
    expect(status).toBeDefined();
    expect(status?.concept).toBe("hooks");
    expect(status?.strategy).toBe("bridge");
    expect(status!.paths.some((p) => p.endsWith("pre_tool_use.yaml"))).toBe(true);
    expect(status!.paths.some((p) => p.endsWith("notify.sh"))).toBe(true);
  });

  it("recognizes workflows/ with the `recognize` strategy (facts in place)", async () => {
    const status = await recognizeWorkflows(fx("full"));
    expect(status).toBeDefined();
    expect(status?.concept).toBe("workflows");
    expect(status?.strategy).toBe("recognize");
    expect(status!.paths.some((p) => p.endsWith("daily.yaml"))).toBe(true);
  });

  it("executes NOTHING by recognizing — child_process exec/spawn throw if entered", async () => {
    // The module-level vi.mock above arms every exec/spawn API to throw; recognition must still
    // resolve, proving it reads hooks/workflows AS DATA and never runs a script.
    await expect(recognizeHooks(fx("full"))).resolves.toBeDefined();
    await expect(recognizeWorkflows(fx("full"))).resolves.toBeDefined();
  });

  it("are undefined when absent (minimal carries neither)", async () => {
    expect(await recognizeHooks(fx("minimal"))).toBeUndefined();
    expect(await recognizeWorkflows(fx("minimal"))).toBeUndefined();
  });
});
