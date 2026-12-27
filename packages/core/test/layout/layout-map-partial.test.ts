/**
 * T017 — a partial `layout:` map overrides only the set keys; unset keys keep default precedence
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/layout-map-partial.test.ts
 *
 * Against `partial-layout/` (a `layout:` map setting ONLY `skills:`+`memory:`), the set keys
 * override those concepts and EVERY unset key falls back to default precedence (`.ever/` -> single
 * present), proving each key is optional and the map additive (FR-006, acceptance #8).
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import type { LayoutOverrides } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("partial-layout");
// What the host parses out of partial-layout/ever.yml `layout:` (only skills + memory set).
const OVERRIDE: LayoutOverrides = {
  skills: "repo-root",
  memory: "memory/",
};

describe("T017 · the partial layout: map is additive — set keys override, unset keep precedence", () => {
  it("the set skills key overrides to the repo-root convention (source 'config')", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT, {
      layoutOverride: OVERRIDE,
    });
    const skills = chosen.resolve("skills");
    expect(skills?.source).toBe("config");
    expect(skills?.convention).toBe("repo-root");
    expect(skills?.paths).toEqual(["skills/"]);
  });

  it("the set memory key overrides to root memory/ (source 'config')", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT, {
      layoutOverride: OVERRIDE,
    });
    const memory = chosen.resolve("memory");
    expect(memory?.source).toBe("config");
    expect(memory?.paths).toEqual(["memory/"]);
  });

  it("an UNSET key (instructions) keeps default precedence -> .ever/", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT, {
      layoutOverride: OVERRIDE,
    });
    const instructions = chosen.resolve("instructions");
    expect(instructions?.source).not.toBe("config");
    expect(instructions?.convention).toBe("ever");
  });

  it("the override map is equivalent additively to having no override for the unset keys", async () => {
    const withPartial = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT, {
      layoutOverride: OVERRIDE,
    });
    const withNone = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    expect(withPartial.chosen.resolve("instructions")).toEqual(
      withNone.chosen.resolve("instructions"),
    );
  });
});
