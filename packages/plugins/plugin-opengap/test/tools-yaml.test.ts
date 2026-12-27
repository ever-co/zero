/**
 * @ever-zero/plugin-opengap — T014 tools + bring-your-own-code (045, FR-004; 037 FR-025; edge case).
 *
 * Offline-deterministic. Against `tools-only/` and `full/`, `tools/<n>.yaml` (MCP-compatible,
 * JSON-Schema IO) is recognized as facts; a sidecar implementation (`.py`/`.sh`/`.js`) next to the
 * YAML is treated as bring-your-own-code — used as-is by a target that can consume it, never
 * clobbered, never required. The open `[NEEDS CLARIFICATION]` (per-guest sidecar handling) is a
 * skipped TODO pending research.md.
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { recognizeTools } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

describe("T014 — tools recognized as YAML facts; sidecar is BYO-code (FR-004; 037 FR-025)", () => {
  it("recognizes tools/<n>.yaml with strategy `recognize`", async () => {
    const status = await recognizeTools(fx("tools-only"));
    expect(status).toBeDefined();
    expect(status?.concept).toBe("tools");
    expect(status?.strategy).toBe("recognize");
    expect(status!.paths).toContain(join(fx("tools-only"), "tools", "fetch.yaml"));
  });

  it("recognizes the YAML facts but does NOT bind the sidecar .py as a recognized fact path", async () => {
    // The sidecar is bring-your-own-code: present, used as-is by a guest, but it is not a recognized
    // declarative fact (only the YAML is). It must never be clobbered or required.
    const status = await recognizeTools(fx("tools-only"));
    const py = join(fx("tools-only"), "tools", "fetch.py");
    expect(status!.paths).not.toContain(py);
    // and the YAML it pairs with IS recognized.
    expect(status!.paths.some((p) => p.endsWith("fetch.yaml"))).toBe(true);
  });

  it("recognizes the full fixture's tools/search.yaml too", async () => {
    const status = await recognizeTools(fx("full"));
    expect(status!.paths).toContain(join(fx("full"), "tools", "search.yaml"));
  });

  it("is undefined when no tools/ folder is present (minimal)", async () => {
    expect(await recognizeTools(fx("minimal"))).toBeUndefined();
  });

  // [NEEDS CLARIFICATION] (T014): exact per-guest sidecar handling (which guest runtimes can consume
  // a .py vs .js vs .sh sidecar, and how it is surfaced to the materialization target). Pending research.md.
  it.todo("per-guest sidecar handling is specified (pending research.md)");
});
