/**
 * T008 — the read-only recognizer defaults a greenfield repo to the `.ever/` tree
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/default-dotever.test.ts
 *
 * Against the `greenfield-dotever/` fixture (a `.ever/` tree, NO `ever.yml`), the always-on native
 * recognizer (`createLayoutResolver(reader).detect(root)`) detects ONLY the `ever` convention and
 * resolves every concept to its `.ever/` path — and the repo resolves WITHOUT an `ever.yml`
 * (FR-003, FR-015, acceptance #1).
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader` (the IO seam it CONSUMES); the
 * recognizer itself is the seam under build and is NOT mocked. Offline / creds-free / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("greenfield-dotever");

describe("T008 · greenfield repo defaults to the .ever/ tree (no ever.yml needed)", () => {
  it("detects ONLY the ever convention on disk", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const result = await resolver.detect(ROOT);
    expect(result.detected).toEqual(["ever"]);
    expect(result.root).toBe(ROOT);
  });

  it("resolves instructions/memory/skills/agents/workflows to their .ever/ paths", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { chosen } = await resolver.detect(ROOT);
    expect(chosen.resolve("instructions")?.paths).toEqual([".ever/instructions.md"]);
    expect(chosen.resolve("memory")?.paths).toEqual([".ever/memory/"]);
    expect(chosen.resolve("skills")?.paths).toEqual([".ever/skills/"]);
    expect(chosen.resolve("agents")?.paths).toEqual([".ever/agents/"]);
    expect(chosen.resolve("workflows")?.paths).toEqual([".ever/workflows/"]);
  });

  it("every resolved concept reports the ever convention as its source convention", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { chosen } = await resolver.detect(ROOT);
    for (const c of ["instructions", "memory", "skills", "agents", "workflows"] as const) {
      expect(chosen.resolve(c)?.convention).toBe("ever");
    }
  });

  it("resolves with no ever.yml present (configName-free greenfield boot)", async () => {
    const reader = realFsReader(ROOT);
    expect(await reader.exists("ever.yml")).toBe(false);
    const { chosen } = await createLayoutResolver(reader).detect(ROOT);
    expect(chosen.resolve("memory")).toBeDefined();
  });
});
