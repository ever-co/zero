/**
 * @ever-zero/plugin-opengap — T011 sub-agent recognition (045, FR-004; acceptance #7; Principle 1).
 *
 * Offline-deterministic. Against `full/`, both the recursive `agents/<n>/` form (a nested manifest)
 * and the single-file `agents/<n>.md` form are recognized as delegation targets for the existing
 * sub-agent registry, with nothing relocated. The recognizer reads AS-IS and reports paths only.
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { recognizeAgents } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

describe("T011 — sub-agents recognized both forms, nothing relocated (FR-004)", () => {
  it("recognizes the recursive agents/<n>/ AND single-file agents/<n>.md delegation targets", async () => {
    const status = await recognizeAgents(fx("full"));
    expect(status).toBeDefined();
    expect(status?.concept).toBe("agents");
    expect(status?.strategy).toBe("recognize");
    const names = status!.paths.map((p) => p.split(/[\\/]/).slice(-2).join("/")).sort();
    // researcher (recursive dir) + analyst.md (single file).
    expect(names).toContain("agents/researcher");
    expect(names).toContain("agents/analyst.md");
  });

  it("is undefined when no agents/ folder is present (minimal)", async () => {
    expect(await recognizeAgents(fx("minimal"))).toBeUndefined();
  });

  it("binds paths UNDER the repo root (as-is, nothing relocated)", async () => {
    const status = await recognizeAgents(fx("full"));
    for (const p of status!.paths) {
      expect(p.startsWith(fx("full"))).toBe(true);
    }
  });
});
