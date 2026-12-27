/**
 * @ever-zero/plugin-opengap — T012 skills passed verbatim (045, FR-006; acceptance #4).
 *
 * Offline-deterministic. Against `full/`, each `skills/<n>/SKILL.md` is recognized with the `copy`
 * strategy (Agent-Skills) and is passed BYTE-FOR-BYTE with zero translation — never generated, never
 * AI-processed, never schema-transformed. The materialized bytes are asserted identical to the source
 * file, and the generator hint is `copy` (the hard zero-translation guarantee that may never upgrade
 * to `ai`).
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { recognizeSkills } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

describe("T012 — skills verbatim, copy strategy (FR-006)", () => {
  it("recognizes skills/<n>/SKILL.md with the `copy` strategy", async () => {
    const status = await recognizeSkills(fx("full"));
    expect(status).toBeDefined();
    expect(status?.concept).toBe("skills");
    expect(status?.strategy).toBe("copy");
    const names = status!.paths.map((p) => p.split(/[\\/]/).slice(-2).join("/"));
    expect(names).toContain("triage/SKILL.md");
  });

  it("binds the SKILL.md path AS-IS (byte-readable, identical to source)", async () => {
    const status = await recognizeSkills(fx("full"));
    const skillPath = status!.paths.find((p) => p.endsWith("SKILL.md"));
    expect(skillPath).toBeDefined();
    const bytes = readFileSync(skillPath!);
    const source = readFileSync(join(fx("full"), "skills", "triage", "SKILL.md"));
    expect(bytes.equals(source)).toBe(true);
  });

  it("is undefined when no skills/ folder is present (minimal)", async () => {
    expect(await recognizeSkills(fx("minimal"))).toBeUndefined();
  });
});
