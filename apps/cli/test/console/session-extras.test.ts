/**
 * Additive coverage for the session value helpers (setGoal, addAllowRule) and the configurable
 * compaction keep-count. The default compact(keep) is still 50 (DEFAULT_COMPACT_KEEP); a custom
 * keep trims to that tail; a non-positive keep falls back to the default (never erases everything).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  newSession,
  appendTranscript,
  setGoal,
  addAllowRule,
  SessionStore,
  DEFAULT_COMPACT_KEEP,
} from "../../src/console/session.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";
import type { AllowRule } from "../../src/console/contracts.js";

describe("session value helpers (additive, immutable)", () => {
  it("setGoal sets and clears the goal without mutating the original", () => {
    const s0 = newSession("/r");
    const s1 = setGoal(s0, "freshen the homepage");
    expect(s0.goal).toBeNull();
    expect(s1.goal).toBe("freshen the homepage");
    expect(setGoal(s1, null).goal).toBeNull();
  });

  it("addAllowRule appends a rule and de-dupes by (pattern, repoRoot)", () => {
    const s0 = newSession("/r");
    const rule: AllowRule = { repoRoot: "/r", pattern: "content/*", grantedAt: "t" };
    const s1 = addAllowRule(s0, rule);
    expect(s0.allowRules).toHaveLength(0); // immutable.
    expect(s1.allowRules).toHaveLength(1);
    const s2 = addAllowRule(s1, { ...rule, grantedAt: "later" });
    expect(s2.allowRules).toHaveLength(1); // de-duped.
    expect(s2).toBe(s1); // returns the same value when nothing changed.
  });

  it("DEFAULT_COMPACT_KEEP is 50 (the historical value)", () => {
    expect(DEFAULT_COMPACT_KEEP).toBe(50);
  });
});

describe("SessionStore.compact — configurable keep (default unchanged)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  async function seed(store: SessionStore, n: number) {
    let s = newSession(dir, "main");
    for (let i = 0; i < n; i++) {
      s = appendTranscript(s, { turnId: `t${i}`, role: "user", content: `m${i}`, at: "2026-01-01T00:00:00Z" });
    }
    await store.save(s);
    return s;
  }

  it("a custom keep trims to that tail", async () => {
    const store = new SessionStore(dir);
    const s = await seed(store, 30);
    await store.compact(s.id, 10);
    const after = await store.load(s.id);
    expect(after!.transcript).toHaveLength(10);
    expect(after!.transcript[0]!.content).toBe("m20");
  });

  it("a non-positive keep falls back to the default (never erases everything)", async () => {
    const store = new SessionStore(dir);
    const s = await seed(store, 60);
    await store.compact(s.id, 0);
    const after = await store.load(s.id);
    expect(after!.transcript).toHaveLength(DEFAULT_COMPACT_KEEP);
  });
});
