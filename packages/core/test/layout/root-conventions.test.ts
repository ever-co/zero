/**
 * T010 — the recognizer recognizes repo-root conventions in place
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/root-conventions.test.ts
 *
 * Against the `root-conventions/` fixture (an `agent.yaml` + `SOUL.md` pair, plus `RULES.md`/
 * `DUTIES.md`/`PROMPT.md`/`AGENTS.md` and root `skills/`/`memory/`/`knowledge/`/`agents/`/`hooks/`/
 * `workflows/`), the root-level identity files and root concept folders are recognized as the
 * per-concept sources, with NOTHING relocated (FR-001, FR-004, acceptance #3).
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("root-conventions");

describe("T010 · repo-root conventions are recognized in place", () => {
  it("detects ONLY the repo-root convention (signal: agent.yaml + SOUL.md pair)", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { detected } = await resolver.detect(ROOT);
    expect(detected).toEqual(["repo-root"]);
  });

  it("binds instructions to the root SOUL.md identity file", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { chosen } = await resolver.detect(ROOT);
    const instructions = chosen.resolve("instructions");
    expect(instructions?.convention).toBe("repo-root");
    expect(instructions?.paths).toContain("SOUL.md");
  });

  it("recognizes the root skills/memory/knowledge/agents/hooks/workflows folders", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { chosen } = await resolver.detect(ROOT);
    expect(chosen.resolve("skills")?.paths).toEqual(["skills/"]);
    expect(chosen.resolve("memory")?.paths).toEqual(["memory/"]);
    expect(chosen.resolve("knowledge")?.paths).toEqual(["knowledge/"]);
    expect(chosen.resolve("agents")?.paths).toEqual(["agents/"]);
    expect(chosen.resolve("hooks")?.paths).toEqual(["hooks/"]);
    expect(chosen.resolve("workflows")?.paths).toEqual(["workflows/"]);
  });

  it("every recognized concept reports source 'detected' (single present convention)", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { chosen } = await resolver.detect(ROOT);
    for (const c of ["instructions", "skills", "memory", "knowledge"] as const) {
      expect(chosen.resolve(c)?.source).toBe("detected");
    }
  });
});
