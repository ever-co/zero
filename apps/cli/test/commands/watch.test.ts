/**
 * `0 watch` now starts a REAL local file watcher (audit Tier-3: the verb returned a static
 * `{ phase: "watch", watching: [...] }` stub — deferred to M2). These tests assert REAL behavior:
 *   - `startWatch` renders a baseline through the resolved AgentProvider (the offline echo agent here);
 *   - an explicit `regenerate()` re-renders every route and bumps the epoch (the same path a change
 *     triggers — deterministic, not dependent on fs.watch event timing);
 *   - a REAL content change observed by `fs.watch` triggers a debounced regeneration (epoch bumps);
 *   - the watcher records a render trace per route so `0 why <url>` resolves provenance end-to-end;
 *   - the `0 watch --once` command renders the baseline + reports the watched roots, then stops.
 *
 * Creds-free + node-built-ins-only (fs.watch) — no chokidar/Vite, no model, no network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { startWatch, WATCH_DIRS, type WatchHandle } from "../../src/watcher.js";
import { explainUrl } from "../../src/provenance.js";
import Watch from "../../src/commands/watch.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

/** Poll `predicate` until true or the timeout elapses (for the real fs.watch event path). */
async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return predicate();
}

function makeCtx(dir: string, agent: CommandContext["agent"]): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
    },
    agent,
    agentOffline: false,
    resolved: {} as never, // a non-null resolved runtime so the repo gate passes.
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

function runWatch(ctx: CommandContext): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Watch as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ flags: { once: true, json: false } });
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

describe("startWatch — a REAL fs.watch loop that re-renders on change (FR-021)", () => {
  let dir: string;
  let handle: WatchHandle | null = null;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\nwelcome", "utf8");
  });
  afterEach(async () => {
    if (handle) await handle.close();
    handle = null;
    await rmTmpDir(dir);
  });

  it("renders a baseline and watches the data-repo roots that exist", async () => {
    handle = await startWatch({ cwd: dir, agent: makeOfflineEchoAgent() });
    // baseline render happened (epoch 1) over the real content route.
    expect(handle.epoch()).toBe(1);
    expect(handle.routes.length).toBeGreaterThan(0);
    // `content` + `.ever` exist (makeEverRepo + our content dir) → both are watched; `pages`/`data` absent.
    expect(handle.watching).toContain("content");
    expect(handle.watching).toContain(".ever");
    expect(handle.watching).not.toContain("pages");
    // the watcher only declares roots from the canonical set.
    for (const w of handle.watching) expect(WATCH_DIRS).toContain(w as (typeof WATCH_DIRS)[number]);
  });

  it("regenerate() re-renders every route and bumps the epoch", async () => {
    handle = await startWatch({ cwd: dir, agent: makeOfflineEchoAgent() });
    const epoch1 = handle.epoch();
    const epoch2 = await handle.regenerate();
    expect(epoch2).toBe(epoch1 + 1);
  });

  it("a REAL content change triggers a debounced regeneration (epoch bumps)", async () => {
    handle = await startWatch({ cwd: dir, agent: makeOfflineEchoAgent(), debounceMs: 20 });
    const before = handle.epoch();
    // Mutate a watched content file — fs.watch should fire, debounce, and regenerate.
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\nUPDATED welcome", "utf8");
    const bumped = await waitFor(() => handle!.epoch() > before);
    expect(bumped).toBe(true);
    expect(handle.changes()).toBeGreaterThan(0);
  });

  it("records a render trace per route so `0 why` resolves provenance end-to-end", async () => {
    handle = await startWatch({ cwd: dir, agent: makeOfflineEchoAgent() });
    // the baseline render wrote a trace for the index route → `0 why /` finds it + names the source
    // file the route rendered from (the grounding SourceRef the planner produced for the route).
    const prov = await explainUrl(dir, "/");
    expect(prov.found).toBe(true);
    expect(prov.facts).toContain("index.md");
  });
});

describe("0 watch command", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\nwelcome", "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("--once renders the baseline + reports the watched roots, then stops (real)", async () => {
    const res = await runWatch(makeCtx(dir, makeOfflineEchoAgent()));
    expect(res.ok).toBe(true);
    const out = res.output as { regenerating: boolean; watching: string[]; routeCount: number; epoch: number };
    expect(out.regenerating).toBe(true);
    expect(out.watching).toContain("content");
    expect(out.routeCount).toBeGreaterThan(0);
    expect(out.epoch).toBe(1);
  });

  it("degrades to a watched-roots acknowledgement with NO agent (Principle 8)", async () => {
    const res = await runWatch(makeCtx(dir, null));
    expect(res.ok).toBe(true);
    const out = res.output as { regenerating: boolean; watching: string[]; reason: string };
    expect(out.regenerating).toBe(false);
    expect(out.reason).toBe("no-agent");
    expect(out.watching).toEqual([...WATCH_DIRS]);
  });

  it("fails outside an Ever Zero repo (exit 2)", async () => {
    const ctx = makeCtx(dir, makeOfflineEchoAgent());
    ctx.isEverRepo = false;
    const res = await runWatch(ctx);
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
  });
});
