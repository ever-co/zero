/**
 * @ever-zero/plugin-opengap — T013 memory recognition, no schema change (045, FR-007; acceptance #5).
 *
 * Offline-deterministic. Against `full/`, the `memory/` folder (incl. `MEMORY.md` and any sibling
 * substructure) is recognized as a source for the EXISTING memory store with NO schema change,
 * leveraging the leading-`memory/`-prefix normalization so the path lines up. The recognizer reads
 * AS-IS, strategy `recognize`, merge `dual` (it coexists with a native `.ever/memory/`).
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { recognizeMemory } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

describe("T013 — memory recognized into the existing store, no schema change (FR-007)", () => {
  it("recognizes the memory/ folder with strategy `recognize`", async () => {
    const status = await recognizeMemory(fx("full"));
    expect(status).toBeDefined();
    expect(status?.concept).toBe("memory");
    expect(status?.strategy).toBe("recognize");
    expect(status!.paths.some((p) => p.endsWith("memory") || p.includes("memory"))).toBe(true);
  });

  it("binds the leading-`memory/`-prefix folder under the repo root (path lines up)", async () => {
    const status = await recognizeMemory(fx("full"));
    const memDir = join(fx("full"), "memory");
    expect(status!.paths).toContain(memDir);
  });

  it("recognizes memory/ on the dual fixture too (coexists with .ever/, merge dual)", async () => {
    const status = await recognizeMemory(fx("dual-with-dotever"));
    expect(status).toBeDefined();
    expect(status!.paths).toContain(join(fx("dual-with-dotever"), "memory"));
  });

  it("is undefined when no memory/ folder is present (minimal)", async () => {
    expect(await recognizeMemory(fx("minimal"))).toBeUndefined();
  });
});
