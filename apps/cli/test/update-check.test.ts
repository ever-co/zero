/**
 * update-check — the bare-`0` startup self-update offer. These tests assert REAL behavior with every IO
 * leg faked (no network, no process, no clock): the pure semver compare, the throttle cache (round-trip
 * + corrupt/missing → null), the TTY/CI/opt-out gate, and the full offer matrix (stale vs throttled,
 * newer vs current, accept/decline, install ok/fail, offline) — including that the flow NEVER throws and
 * NEVER prompts/installs on a non-interactive process.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough, Writable } from "node:stream";
import {
  compareSemver,
  isNewerVersion,
  isStale,
  readCache,
  writeCache,
  defaultCacheFile,
  shouldRunUpdateCheck,
  maybeOfferSelfUpdate,
  fetchLatestVersion,
  runGlobalUpdate,
  UPDATE_CHECK_TTL_MS,
  type UpdateCheckCache,
  type UpdateCheckDeps,
} from "../src/update-check.js";

describe("compareSemver / isNewerVersion — dependency-free semver compare", () => {
  it("orders core MAJOR.MINOR.PATCH numerically (not lexically)", () => {
    expect(compareSemver("0.1.14", "0.1.9")).toBe(1); // 14 > 9 numerically, NOT '14' < '9' lexically
    expect(compareSemver("0.1.9", "0.1.14")).toBe(-1);
    expect(compareSemver("1.0.0", "0.9.9")).toBe(1);
    expect(compareSemver("0.2.0", "0.1.99")).toBe(1);
    expect(compareSemver("0.1.14", "0.1.14")).toBe(0);
  });

  it("treats a release as greater than its prerelease, and orders prereleases", () => {
    expect(compareSemver("0.1.0", "0.1.0-rc.1")).toBe(1);
    expect(compareSemver("0.1.0-rc.1", "0.1.0")).toBe(-1);
    expect(compareSemver("0.1.0-rc.2", "0.1.0-rc.1")).toBe(1);
    expect(compareSemver("0.1.0-rc.1", "0.1.0-rc.10")).toBe(-1); // numeric identifier compare
  });

  it("strips a leading v and build metadata", () => {
    expect(compareSemver("v0.1.15", "0.1.14")).toBe(1);
    expect(compareSemver("0.1.14+build.5", "0.1.14")).toBe(0);
  });

  it("returns null when either side is unparseable", () => {
    expect(compareSemver("not-a-version", "0.1.0")).toBeNull();
    expect(compareSemver("0.1.0", "")).toBeNull();
    expect(compareSemver("0.1", "0.1.0")).toBeNull();
  });

  it("isNewerVersion is true ONLY for a strictly-greater candidate (never on equal/older/garbage)", () => {
    expect(isNewerVersion("0.1.15", "0.1.14")).toBe(true);
    expect(isNewerVersion("0.1.14", "0.1.14")).toBe(false);
    expect(isNewerVersion("0.1.13", "0.1.14")).toBe(false);
    expect(isNewerVersion("garbage", "0.1.14")).toBe(false);
  });
});

describe("isStale — throttle window", () => {
  it("is stale when there is no cache", () => {
    expect(isStale(null, 1_000_000)).toBe(true);
  });
  it("is fresh within the TTL and stale at/after it", () => {
    const cache: UpdateCheckCache = { lastCheck: 1_000_000, latestVersion: "0.1.14" };
    expect(isStale(cache, 1_000_000 + UPDATE_CHECK_TTL_MS - 1)).toBe(false);
    expect(isStale(cache, 1_000_000 + UPDATE_CHECK_TTL_MS)).toBe(true);
  });
});

describe("readCache / writeCache — best-effort throttle persistence", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-update-cache-"));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("round-trips a cache record (creating parent dirs)", () => {
    const file = path.join(dir, "nested", "update-check.json");
    const rec: UpdateCheckCache = { lastCheck: 42, latestVersion: "0.1.15" };
    writeCache(file, rec);
    expect(readCache(file)).toEqual(rec);
  });

  it("returns null for a missing file", () => {
    expect(readCache(path.join(dir, "nope.json"))).toBeNull();
  });

  it("returns null for corrupt / wrong-shape JSON (never throws)", async () => {
    const bad = path.join(dir, "bad.json");
    await fs.writeFile(bad, "{ this is not json", "utf8");
    expect(readCache(bad)).toBeNull();
    const wrong = path.join(dir, "wrong.json");
    await fs.writeFile(wrong, JSON.stringify({ lastCheck: "nope" }), "utf8");
    expect(readCache(wrong)).toBeNull();
  });
});

describe("defaultCacheFile — per-user cache path (not the data repo)", () => {
  it("ends with ever/update-check.json and is absolute", () => {
    const file = defaultCacheFile({});
    expect(path.isAbsolute(file)).toBe(true);
    expect(file.replace(/\\/g, "/")).toMatch(/\/ever\/update-check\.json$/);
  });
});

describe("shouldRunUpdateCheck — REAL local TTY only, never automation", () => {
  const tty = { isTTY: true } as Pick<NodeJS.ReadStream, "isTTY">;
  const notty = { isTTY: false } as Pick<NodeJS.ReadStream, "isTTY">;

  it("runs for a real TTY with a clean env", () => {
    expect(shouldRunUpdateCheck({}, tty)).toBe(true);
  });
  it("skips a non-TTY stdin (piped / CI / hosted relay)", () => {
    expect(shouldRunUpdateCheck({}, notty)).toBe(false);
  });
  it("skips the hosted/relayed console (EVER_FORCE_CONSOLE=1) even on a TTY", () => {
    expect(shouldRunUpdateCheck({ EVER_FORCE_CONSOLE: "1" }, tty)).toBe(false);
  });
  it("skips CI and the explicit opt-out and the post-update loop guard", () => {
    expect(shouldRunUpdateCheck({ CI: "true" }, tty)).toBe(false);
    expect(shouldRunUpdateCheck({ EVER_NO_UPDATE_CHECK: "1" }, tty)).toBe(false);
    expect(shouldRunUpdateCheck({ EVER_SELF_UPDATE_JUST_RAN: "1" }, tty)).toBe(false);
  });
});

/** A baseline set of deps: interactive, fresh-enough clock, in-memory cache, every IO faked. */
function baseDeps(over: Partial<UpdateCheckDeps> = {}): {
  deps: UpdateCheckDeps;
  store: { cache: UpdateCheckCache | null };
  logs: string[];
} {
  const store: { cache: UpdateCheckCache | null } = { cache: null };
  const logs: string[] = [];
  const deps: UpdateCheckDeps = {
    isInteractive: true,
    now: () => 10 * UPDATE_CHECK_TTL_MS, // far enough that a null/old cache is stale
    cacheFile: "/virtual/update-check.json",
    readCache: () => store.cache,
    writeCache: (_f, c) => {
      store.cache = c;
    },
    runningVersion: () => "0.1.14",
    fetchLatest: async () => "0.1.15",
    confirm: async () => true,
    runUpdate: async () => ({ ok: true }),
    log: (l) => logs.push(l),
    ...over,
  };
  return { deps, store, logs };
}

describe("maybeOfferSelfUpdate — the offer flow (never throws, never blocks)", () => {
  it("a real update: stale + newer + accept + install ok ⇒ updated:true and the throttle is recorded", async () => {
    const { deps, store } = baseDeps();
    const out = await maybeOfferSelfUpdate(deps);
    expect(out).toMatchObject({ currentVersion: "0.1.14", latestVersion: "0.1.15", offered: true, accepted: true, updated: true });
    expect(store.cache).toEqual({ lastCheck: 10 * UPDATE_CHECK_TTL_MS, latestVersion: "0.1.15" });
  });

  it("decline ⇒ offered but NOT updated, throttle still recorded, and NOTHING logged (silent, snappy startup)", async () => {
    const { deps, store, logs } = baseDeps({ confirm: async () => false });
    const out = await maybeOfferSelfUpdate(deps);
    expect(out).toMatchObject({ offered: true, accepted: false, updated: false });
    expect(store.cache?.latestVersion).toBe("0.1.15");
    expect(logs).toHaveLength(0); // decline is silent (matches the local-AI offer)
  });

  it("already up to date (latest == running) ⇒ no offer, no prompt, throttle recorded", async () => {
    const confirm = vi.fn(async () => true);
    const { deps, store } = baseDeps({ fetchLatest: async () => "0.1.14", confirm });
    const out = await maybeOfferSelfUpdate(deps);
    expect(out.offered).toBe(false);
    expect(out.updated).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    expect(store.cache?.latestVersion).toBe("0.1.14");
  });

  it("within the throttle window ⇒ NO network probe, no offer, and the cache is NOT re-stamped", async () => {
    const fetchLatest = vi.fn(async () => "0.1.99");
    const writeCache = vi.fn();
    const { deps } = baseDeps({
      fetchLatest,
      writeCache,
      readCache: () => ({ lastCheck: 10 * UPDATE_CHECK_TTL_MS - 1000, latestVersion: "0.1.14" }),
    });
    const out = await maybeOfferSelfUpdate(deps);
    expect(fetchLatest).not.toHaveBeenCalled();
    // The throttle must NOT re-stamp lastCheck on a throttled launch (else the 24h window never elapses).
    expect(writeCache).not.toHaveBeenCalled();
    expect(out.offered).toBe(false);
  });

  it("a stale probe writes the throttle EXACTLY once (one write per real probe)", async () => {
    const writeCache = vi.fn();
    const { deps } = baseDeps({ writeCache });
    await maybeOfferSelfUpdate(deps);
    expect(writeCache).toHaveBeenCalledTimes(1);
    expect(writeCache).toHaveBeenCalledWith("/virtual/update-check.json", {
      lastCheck: 10 * UPDATE_CHECK_TTL_MS,
      latestVersion: "0.1.15",
    });
  });

  it("non-interactive ⇒ never probes, prompts, or installs", async () => {
    const fetchLatest = vi.fn(async () => "0.1.15");
    const confirm = vi.fn(async () => true);
    const runUpdate = vi.fn(async () => ({ ok: true }));
    const { deps } = baseDeps({ isInteractive: false, fetchLatest, confirm, runUpdate });
    const out = await maybeOfferSelfUpdate(deps);
    expect(out).toMatchObject({ offered: false, updated: false });
    expect(fetchLatest).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(runUpdate).not.toHaveBeenCalled();
  });

  it("unknown running version ⇒ skip (don't guess)", async () => {
    const fetchLatest = vi.fn(async () => "0.1.15");
    const { deps } = baseDeps({ runningVersion: () => null, fetchLatest });
    const out = await maybeOfferSelfUpdate(deps);
    expect(out.offered).toBe(false);
    expect(fetchLatest).not.toHaveBeenCalled();
  });

  it("offline / probe returns null ⇒ silent no-op, throttle recorded with empty latest", async () => {
    const { deps, store } = baseDeps({ fetchLatest: async () => null });
    const out = await maybeOfferSelfUpdate(deps);
    expect(out.offered).toBe(false);
    expect(store.cache).toEqual({ lastCheck: 10 * UPDATE_CHECK_TTL_MS, latestVersion: "" });
  });

  it("a probe that THROWS is swallowed (treated as offline, never propagates)", async () => {
    const { deps } = baseDeps({
      fetchLatest: async () => {
        throw new Error("network down");
      },
    });
    await expect(maybeOfferSelfUpdate(deps)).resolves.toMatchObject({ offered: false, updated: false });
  });

  it("accept but the install FAILS ⇒ accepted:true, updated:false, with a manual-update hint", async () => {
    const { deps, logs } = baseDeps({ runUpdate: async () => ({ ok: false }) });
    const out = await maybeOfferSelfUpdate(deps);
    expect(out).toMatchObject({ offered: true, accepted: true, updated: false });
    expect(logs.join("\n")).toMatch(/Could not update automatically/);
  });

  it("an install that THROWS degrades to updated:false (never propagates)", async () => {
    const { deps } = baseDeps({
      runUpdate: async () => {
        throw new Error("EACCES");
      },
    });
    await expect(maybeOfferSelfUpdate(deps)).resolves.toMatchObject({ accepted: true, updated: false });
  });

  it("the DEFAULT confirm (no confirm injected) prompts via promptYesNo: ENTER accepts and the message shows the version delta", async () => {
    // Drive the real default-confirm wiring (promptYesNo + the deps.prompt streams) end-to-end so the
    // [Y/n] message string and ENTER-defaults-to-yes contract are locked, not just the injected branch.
    const input = new PassThrough() as unknown as NodeJS.ReadableStream & { isTTY?: boolean };
    input.isTTY = true;
    setImmediate(() => (input as unknown as PassThrough).write("\n")); // bare ENTER ⇒ defaultYes
    const out: string[] = [];
    const output = new Writable({
      write(chunk, _enc, cb) {
        out.push(String(chunk));
        cb();
      },
    });
    const runUpdate = vi.fn(async () => ({ ok: true }));
    const { deps } = baseDeps({ confirm: undefined, prompt: { input, output }, runUpdate });
    const result = await maybeOfferSelfUpdate(deps);
    expect(result).toMatchObject({ accepted: true, updated: true });
    expect(runUpdate).toHaveBeenCalledTimes(1);
    expect(out.join("")).toMatch(/A newer 0 is available \(0\.1\.14 → 0\.1\.15\)\. Update now\? \[Y\/n\]/);
  });
});

describe("fetchLatestVersion / runGlobalUpdate — fail-safe parse + exit-code mapping (injected exec/spawn)", () => {
  it("fetchLatestVersion trims stdout, and maps empty / throw → null", async () => {
    expect(await fetchLatestVersion("ever-zero-cli", 1000, async () => ({ stdout: "  0.1.15 \n" }))).toBe("0.1.15");
    expect(await fetchLatestVersion("ever-zero-cli", 1000, async () => ({ stdout: "" }))).toBeNull();
    expect(
      await fetchLatestVersion("ever-zero-cli", 1000, async () => {
        throw new Error("offline / 404 / auth");
      }),
    ).toBeNull();
  });

  it("runGlobalUpdate maps exit status / spawn error → ok", async () => {
    expect(await runGlobalUpdate(() => ({ status: 0 }))).toEqual({ ok: true });
    expect(await runGlobalUpdate(() => ({ status: 1 }))).toEqual({ ok: false });
    expect(await runGlobalUpdate(() => ({ status: null }))).toEqual({ ok: false });
    expect(await runGlobalUpdate(() => ({ status: null, error: new Error("ENOENT") }))).toEqual({ ok: false });
  });
});

describe("defaultCacheFile — per-OS branches + env overrides (platform injected)", () => {
  it("win32 honors LOCALAPPDATA", () => {
    const f = defaultCacheFile({ LOCALAPPDATA: "/custom/local" }, "win32").replace(/\\/g, "/");
    expect(f).toMatch(/\/custom\/local\/ever\/update-check\.json$/);
  });
  it("linux honors XDG_CACHE_HOME", () => {
    const f = defaultCacheFile({ XDG_CACHE_HOME: "/custom/xdg" }, "linux").replace(/\\/g, "/");
    expect(f).toMatch(/\/custom\/xdg\/ever\/update-check\.json$/);
  });
  it("darwin uses ~/Library/Caches", () => {
    const f = defaultCacheFile({}, "darwin").replace(/\\/g, "/");
    expect(f).toMatch(/\/Library\/Caches\/ever\/update-check\.json$/);
  });
});
