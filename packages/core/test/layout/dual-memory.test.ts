/**
 * T012 — the recognizer recognizes a DUAL memory binding (`.ever/memory/` AND root `memory/`)
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/dual-memory.test.ts
 *
 * Against `dual-dotever-and-root/` (both `.ever/memory/` and root `memory/`), the recognizer sees
 * BOTH on disk; `memory` is an EXCLUSIVE concept so `resolve('memory')` returns the precedence
 * winner (`.ever/`), while `locate('memory')` still surfaces the alternative for an auditing
 * consumer, and the ordering is deterministic (FR-005, acceptance #4).
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("dual-dotever-and-root");

describe("T012 · dual-memory recognition (.ever/ + repo-root both present)", () => {
  it("detects BOTH the ever and repo-root conventions", async () => {
    const { detected } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    expect([...detected].sort()).toEqual(["ever", "repo-root"]);
  });

  it("memory is EXCLUSIVE: resolve() picks .ever/memory/ (dotever precedence)", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    const memory = chosen.resolve("memory");
    expect(memory?.convention).toBe("ever");
    expect(memory?.source).toBe("dotever");
    expect(memory?.paths).toEqual([".ever/memory/"]);
  });

  it("locate('memory') still surfaces the root memory/ alternative (audit view)", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    const all = chosen.locate("memory").flatMap((b) => b.paths);
    expect(all).toContain(".ever/memory/");
    expect(all).toContain("memory/");
  });

  it("the dual recognition is deterministic across repeated detect() calls", async () => {
    const a = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    const b = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    expect(a.chosen.locate("memory")).toEqual(b.chosen.locate("memory"));
  });
});
