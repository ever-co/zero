/**
 * 006 FR-008 — user-granted allow-rules PERSIST PER REPO ACROSS SESSIONS.
 *
 * THE GAP this closes: a `prompt`-mode confirm grants a standing allow-rule that was held only on the
 * live session (and that session's JSON). A NEW `0` launch always started a FRESH session with
 * `allowRules: []` and never re-seeded the gate from any persisted per-repo rule set — so a granted
 * rule did NOT survive a relaunch, violating FR-008. The fix: a repo-scoped `AllowRuleStore`
 * (`.ever/allow-rules.json`) the console SEEDS the gate from at boot and APPENDS a new grant to.
 *
 * These tests drive the REAL seam:
 *   - the store round-trips rules per repo (durable across "processes" — read straight from disk);
 *   - a rule granted in "session 1" (append) is LOADED and SEEDED into a NEW launchConsole for the
 *     SAME repoRoot, so `handle.tools.getAllowRules()` carries it (the gate is pre-seeded);
 *   - the PermissionGate then CLEARS the matching write in `prompt` mode WITHOUT a new confirm
 *     (allow), where the same write with NO seed still stops for confirm — proving persistence works.
 */

import { afterEach, describe, expect, it } from "vitest";
import { launchConsole, type ConsoleHandle } from "../../src/console/launch.js";
import { AllowRuleStore } from "../../src/console/allow-rule-store.js";
import { PermissionGate } from "../../src/console/permission.js";
import { makeFakeAgent, makeTmpDir, rmTmpDir } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout } from "./ink-tty.js";
import type { RenderOptions } from "ink";
import type { AllowRule, RepoEdit } from "../../src/console/contracts.js";

const handles: ConsoleHandle[] = [];
afterEach(() => {
  while (handles.length > 0) {
    try {
      handles.pop()!.unmount();
    } catch {
      /* already unmounted */
    }
  }
});

/** Launch a console for `repoRoot` with a fake TTY (no real terminal), seeding the given options. */
function mount(repoRoot: string, over: Partial<Parameters<typeof launchConsole>[0]> = {}): ConsoleHandle {
  const stdin = makeFakeStdin();
  const stdout = makeFakeStdout();
  const render: RenderOptions = {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true,
  };
  const handle = launchConsole({ repoRoot, agent: makeFakeAgent("hi"), render, ...over });
  handles.push(handle);
  return handle;
}

/** The pending write the gate evaluates (an approved content edit the prior session standing-approved). */
const EDIT: RepoEdit = { path: "content/pricing.md", target: "content" } as RepoEdit;

describe("AllowRuleStore — durable per-repo allow-rules (FR-008)", () => {
  it("round-trips granted rules per repo, de-duping by (pattern, repoRoot)", async () => {
    const dir = await makeTmpDir();
    try {
      const store = new AllowRuleStore(dir);
      expect(await store.load()).toEqual([]); // a first launch reads empty (no file yet).

      const rule: AllowRule = { repoRoot: dir, pattern: "content/pricing.md", grantedAt: "2026-01-01T00:00:00Z" };
      await store.append(rule);

      // A SEPARATE store instance (a NEW process) reads the persisted rule straight from disk.
      const reopened = new AllowRuleStore(dir);
      const loaded = await reopened.load();
      expect(loaded).toHaveLength(1);
      expect(loaded[0]).toMatchObject({ pattern: "content/pricing.md", repoRoot: dir });

      // Re-granting the same rule does NOT grow the file (de-duped by (pattern, repoRoot)).
      await reopened.append({ ...rule, grantedAt: "2026-02-02T00:00:00Z" });
      expect(await new AllowRuleStore(dir).load()).toHaveLength(1);
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("a missing/corrupt file reads as an empty rule set (a first launch never crashes)", async () => {
    const dir = await makeTmpDir();
    try {
      const store = new AllowRuleStore(dir);
      expect(await store.load()).toEqual([]);
      // A hand-broken file degrades to empty, not a throw.
      const { promises: fs } = await import("node:fs");
      const { dirname } = await import("node:path");
      await fs.mkdir(dirname(store.filePath), { recursive: true });
      await fs.writeFile(store.filePath, "{ not json", "utf8");
      expect(await store.load()).toEqual([]);
    } finally {
      await rmTmpDir(dir);
    }
  });
});

describe("a granted rule survives a RELAUNCH into the gate (FR-008 acceptance)", () => {
  it("SEEDS a new console's gate with the prior session's grant so a matching write clears without a new confirm", async () => {
    const dir = await makeTmpDir();
    try {
      // SESSION 1: the operator standing-approves an edit → the console persists the grant to the store.
      const store = new AllowRuleStore(dir);
      const grant: AllowRule = { repoRoot: dir, pattern: "content/pricing.md", grantedAt: new Date().toISOString() };
      await store.append(grant);

      // SESSION 2 (a NEW launch): bare.ts loads the per-repo rules and SEEDS them into launchConsole.
      const seedAllowRules = await new AllowRuleStore(dir).load();
      expect(seedAllowRules).toHaveLength(1);
      const handle = mount(dir, { seedAllowRules, allowRuleStore: store });

      // The gate is PRE-SEEDED on the fresh session — the granted rule is live, not lost on relaunch.
      const seeded = handle.tools.getAllowRules();
      expect(seeded.map((r) => r.pattern)).toContain("content/pricing.md");

      // The PermissionGate now CLEARS the matching write in prompt mode WITHOUT a new confirm (allow).
      const gate = new PermissionGate();
      expect(gate.evaluate({ mode: "prompt", edit: EDIT, allowRules: seeded })).toBe("allow");

      // CONTRAST: with NO seed (a repo that never granted it), the SAME write still stops for confirm.
      expect(gate.evaluate({ mode: "prompt", edit: EDIT, allowRules: [] })).toBe("confirm");
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("a fresh repo with no prior grants starts with an EMPTY gate (byte-identical to before — additive)", async () => {
    const dir = await makeTmpDir();
    try {
      const seedAllowRules = await new AllowRuleStore(dir).load(); // [] — nothing granted yet.
      const handle = mount(dir, { seedAllowRules, allowRuleStore: new AllowRuleStore(dir) });
      expect(handle.tools.getAllowRules()).toEqual([]);
    } finally {
      await rmTmpDir(dir);
    }
  });
});
