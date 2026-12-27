/**
 * @ever-zero/plugin-opengap — T010 instruction sources + deterministic order (045, FR-005; NFR-003).
 *
 * Offline-deterministic. Against `full/`, `SOUL.md` + `RULES.md` + `DUTIES.md` + `PROMPT.md` + the
 * sectioned `AGENTS.md` are surfaced as instruction SOURCES in a deterministic, documented order, and
 * the same fixture yields the same order every run. Assembly itself is NOT re-implemented — only the
 * sources + their order are produced (041 owns assembly).
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";
import { assemblyOrder } from "@ever-zero/core";

import { recognizeInstructions } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

describe("T010 — instruction sources in deterministic order (FR-005)", () => {
  it("surfaces SOUL first, then RULES/DUTIES/PROMPT, with the sectioned AGENTS.md last", async () => {
    const status = await recognizeInstructions(fx("full"));
    expect(status).toBeDefined();
    expect(status?.concept).toBe("instructions");
    expect(status?.strategy).toBe("assemble");
    // The canonical order is NOT re-implemented here — it is the 036 `assemblyOrder` from
    // `@ever-zero/core` (conventions.ts `ASSEMBLY_ORDER`): SOUL → RULES → DUTIES → PROMPT → AGENTS
    // (the sectioned `AGENTS.md` is appended LAST). Matched case-sensitively to canonical casing.
    const names = status!.paths.map((p) => p.split(/[\\/]/).pop());
    expect(names).toEqual(["SOUL.md", "RULES.md", "DUTIES.md", "PROMPT.md", "AGENTS.md"]);
  });

  it("is deterministic — same fixture, same order every run", async () => {
    const a = await recognizeInstructions(fx("full"));
    const b = await recognizeInstructions(fx("full"));
    expect(a?.paths).toEqual(b?.paths);
  });

  it("does NOT fork the order — it matches the 036 `assemblyOrder` canon from @ever-zero/core", async () => {
    const status = await recognizeInstructions(fx("full"));
    const names = status!.paths.map((p) => p.split(/[\\/]/).pop()!);
    // Feeding the present filenames through 036's pure ordering rule yields the SAME sequence: the
    // plugin must delegate ordering to @ever-zero/core, never re-implement it (U3 no-fork mandate).
    expect([...assemblyOrder(names)]).toEqual(names);
  });

  it("surfaces only the present instruction files (minimal has just SOUL.md)", async () => {
    const status = await recognizeInstructions(fx("minimal"));
    const names = status!.paths.map((p) => p.split(/[\\/]/).pop());
    expect(names).toEqual(["SOUL.md"]);
  });
});
