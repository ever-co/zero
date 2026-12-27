/**
 * T019 — a `layout:` entry naming a MISSING folder is reported honestly (open [NEEDS CLARIFICATION])
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/layout-map-absent-target.test.ts
 *
 * Against `absent-layout-target/` (a `layout:` entry naming a folder that does NOT exist on disk),
 * the recognizer reports the missing target honestly (a typed warning on the decision record) rather
 * than silently behaving as if the key were unset. The proposed default (research): the override
 * STILL WINS (the author asked for it) but a typed warning is recorded — NOT silent, NOT a hard
 * boot block. The open `[NEEDS CLARIFICATION]` (warn-and-fall-through vs block-boot) is encoded as a
 * SKIPPED assertion pending Governance.
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import type { LayoutOverrides } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("absent-layout-target");
// absent-layout-target/ever.yml points skills at a folder that is not present on disk.
const OVERRIDE: LayoutOverrides = { skills: "does-not-exist/" };

describe("T019 · an absent override target is reported, not silently treated as unset", () => {
  it("the override still wins (source 'config') — the author asked for it explicitly", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT, {
      layoutOverride: OVERRIDE,
    });
    const skills = chosen.resolve("skills");
    expect(skills?.source).toBe("config");
    expect(skills?.paths).toEqual(["does-not-exist/"]);
  });

  it("the decision records a typed warning that the target is missing (not silent)", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT, {
      layoutOverride: OVERRIDE,
    });
    // The proposed default surfaces the missing-target signal on the binding reason/warning.
    expect(chosen.resolve("skills")?.reason ?? "").toMatch(/miss|absent|not.*(exist|found)/i);
  });

  // Open [NEEDS CLARIFICATION] (research, pending Governance): warn-and-fall-through vs block-boot.
  // Until ratified, the exact warning surface (typed `LayoutDecision.warning` vs a thrown boot
  // error) is not asserted.
  it.skip("TODO(NEEDS CLARIFICATION): absent target — warn-and-fall-through vs block-boot policy", () => {
    expect(true).toBe(true);
  });
});
