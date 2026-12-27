/**
 * package-manager — the install/uninstall half of `0 add` / `0 remove` (audit Tier-2 #14: the verbs
 * wired ever.yml but never touched node_modules — deferred to M2). These tests assert REAL behavior:
 *   - detectPackageManager reads the repo's lockfile (pnpm/yarn/npm), defaulting to npm;
 *   - install/uninstall build the correct PM argv;
 *   - runPackageManager SPAWNS the pm (asserted via an injected spawn) with the right command+args;
 *   - a spawn error (offline / no PM on PATH) is GUARDED → `unavailable`, never a throw;
 *   - a non-zero PM exit → `failed` with the exit code propagated.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  detectPackageManager,
  installArgs,
  uninstallArgs,
  runPackageManager,
  withLatestTag,
} from "../../src/package-manager.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

/** A fake child process that emits `close` (with `code`) or `error` on the next tick. */
function fakeChild(opts: { code?: number; error?: boolean }): EventEmitter {
  const ee = new EventEmitter();
  queueMicrotask(() => {
    if (opts.error) ee.emit("error", new Error("ENOENT"));
    else ee.emit("close", opts.code ?? 0);
  });
  return ee;
}

describe("detectPackageManager — read the repo's lockfile (default npm)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("detects pnpm from pnpm-lock.yaml", async () => {
    await fs.writeFile(path.join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n", "utf8");
    await expect(detectPackageManager(dir)).resolves.toBe("pnpm");
  });

  it("detects yarn from yarn.lock", async () => {
    await fs.writeFile(path.join(dir, "yarn.lock"), "# yarn\n", "utf8");
    await expect(detectPackageManager(dir)).resolves.toBe("yarn");
  });

  it("detects npm from package-lock.json", async () => {
    await fs.writeFile(path.join(dir, "package-lock.json"), "{}\n", "utf8");
    await expect(detectPackageManager(dir)).resolves.toBe("npm");
  });

  it("defaults to npm when no lockfile is present", async () => {
    await expect(detectPackageManager(dir)).resolves.toBe("npm");
  });
});

describe("withLatestTag — pin `@latest` so a re-run UPGRADES a stale install", () => {
  it("appends @latest to a bare SCOPED name (the scope sigil is not a version separator)", () => {
    expect(withLatestTag("@ever-zero/provider-claude-code")).toBe("@ever-zero/provider-claude-code@latest");
    expect(withLatestTag("@ever-zero/plugin-ui")).toBe("@ever-zero/plugin-ui@latest");
  });

  it("appends @latest to a bare UNSCOPED name", () => {
    expect(withLatestTag("ever-plugin-foo")).toBe("ever-plugin-foo@latest");
  });

  it("leaves an already version/tag-pinned spec UNCHANGED (idempotent)", () => {
    expect(withLatestTag("@ever-zero/provider-claude-code@0.1.1")).toBe("@ever-zero/provider-claude-code@0.1.1");
    expect(withLatestTag("@ever-zero/plugin-ui@latest")).toBe("@ever-zero/plugin-ui@latest");
    expect(withLatestTag("ever-plugin-foo@next")).toBe("ever-plugin-foo@next");
    expect(withLatestTag("foo@1.2.3")).toBe("foo@1.2.3");
  });
});

describe("install/uninstall argv per package manager", () => {
  it("builds the ADD args, pinning @latest so a re-run upgrades a stale copy", () => {
    expect(installArgs("pnpm", "@ever-zero/plugin-ui")).toEqual(["add", "@ever-zero/plugin-ui@latest"]);
    expect(installArgs("yarn", "@ever-zero/plugin-ui")).toEqual(["add", "@ever-zero/plugin-ui@latest"]);
    expect(installArgs("npm", "@ever-zero/plugin-ui")).toEqual(["install", "@ever-zero/plugin-ui@latest"]);
  });

  it("does NOT double-pin a spec that already carries a version/tag", () => {
    expect(installArgs("npm", "@ever-zero/plugin-ui@0.2.0")).toEqual(["install", "@ever-zero/plugin-ui@0.2.0"]);
    expect(installArgs("pnpm", "@ever-zero/plugin-ui@next")).toEqual(["add", "@ever-zero/plugin-ui@next"]);
  });

  it("builds the REMOVE args (no tag — uninstall targets the installed name)", () => {
    expect(uninstallArgs("pnpm", "@ever-zero/proto-mcp")).toEqual(["remove", "@ever-zero/proto-mcp"]);
    expect(uninstallArgs("yarn", "@ever-zero/proto-mcp")).toEqual(["remove", "@ever-zero/proto-mcp"]);
    expect(uninstallArgs("npm", "@ever-zero/proto-mcp")).toEqual(["uninstall", "@ever-zero/proto-mcp"]);
  });
});

describe("runPackageManager — REALLY spawns the pm (guarded)", () => {
  it("SPAWNS the pm with the install command + args and reports `installed` on exit 0", async () => {
    const spawnSpy = vi.fn(() => fakeChild({ code: 0 }));
    const res = await runPackageManager(
      "/repo",
      "pnpm",
      "install",
      "@ever-zero/plugin-ui",
      spawnSpy as never,
    );

    // the pm was invoked with the right command + args, in the repo cwd.
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    const [cmd, args, opts] = spawnSpy.mock.calls[0] as [string, string[], { cwd: string }];
    expect(cmd).toBe("pnpm");
    expect(args).toEqual(["add", "@ever-zero/plugin-ui@latest"]);
    expect(opts.cwd).toBe("/repo");
    expect(res).toEqual({
      pm: "pnpm",
      action: "install",
      package: "@ever-zero/plugin-ui",
      status: "installed",
      exitCode: 0,
    });
  });

  it("reports `uninstalled` on a clean uninstall", async () => {
    const spawnSpy = vi.fn(() => fakeChild({ code: 0 }));
    const res = await runPackageManager("/repo", "npm", "uninstall", "ever-plugin-foo", spawnSpy as never);
    const [cmd, args] = spawnSpy.mock.calls[0] as [string, string[]];
    expect(cmd).toBe("npm");
    expect(args).toEqual(["uninstall", "ever-plugin-foo"]);
    expect(res.status).toBe("uninstalled");
  });

  it("GUARDS a missing pm / offline box → `unavailable` (never throws)", async () => {
    const spawnSpy = vi.fn(() => fakeChild({ error: true }));
    const res = await runPackageManager("/repo", "pnpm", "install", "@ever-zero/plugin-ui", spawnSpy as never);
    expect(res.status).toBe("unavailable");
    expect(res.exitCode).toBeUndefined();
  });

  it("reports `failed` + the exit code on a non-zero pm exit", async () => {
    const spawnSpy = vi.fn(() => fakeChild({ code: 1 }));
    const res = await runPackageManager("/repo", "npm", "install", "@ever-zero/plugin-ui", spawnSpy as never);
    expect(res.status).toBe("failed");
    expect(res.exitCode).toBe(1);
  });
});
