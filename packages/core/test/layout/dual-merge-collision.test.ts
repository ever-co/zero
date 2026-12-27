/**
 * T013 — same-name collision across merged UNION roots (open [NEEDS CLARIFICATION])
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/dual-merge-collision.test.ts
 *
 * Against `dual-dotever-and-root/`, `skills` is a UNION concept: the recognizer reads BOTH
 * `.ever/skills/` and root `skills/`. The fixture seeds a SAME-named `shared/SKILL.md` under both
 * roots plus a distinct `extra/SKILL.md` only at the repo root. The dual binding lists both folders,
 * `.ever/`-first (FR-005). The PER-ID collision outcome (proposed default: a higher-precedence root
 * SHADOWS the same name; distinct names UNION) is an open `[NEEDS CLARIFICATION]` — the chosen/
 * shadowed record surface is not yet specified, so that assertion is SKIPPED pending Governance.
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("dual-dotever-and-root");

describe("T013 · skills union recognizes both roots, .ever/-first", () => {
  it("resolve('skills') is one dual binding listing both folders, .ever/-first", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    const skills = chosen.resolve("skills");
    expect(skills?.paths).toEqual([".ever/skills/", "skills/"]);
    expect(skills?.paths.length).toBe(2);
    expect(skills?.convention).toBe("ever"); // winning (highest-precedence) convention
  });
});

describe("T013 · same-name collision across merged roots (open [NEEDS CLARIFICATION])", () => {
  // Proposed default (research Decision 6, pending Governance ratification): a same-named
  // SKILL.md under the higher-precedence `.ever/skills/` SHADOWS the same name from root `skills/`;
  // distinct names (e.g. `extra/`) UNION in. The per-id chosen/shadowed record is not yet a
  // specified surface, so this assertion is intentionally skipped until the clarification lands.
  it.skip("TODO(NEEDS CLARIFICATION): .ever/skills/shared shadows root skills/shared; extra/ unions", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    // When the merge gains per-id collision records, assert here that `shared` resolves to the
    // .ever/ copy (chosen) with the root copy recorded as shadowed, and `extra` unions in.
    expect(chosen.resolve("skills")).toBeDefined();
  });
});
