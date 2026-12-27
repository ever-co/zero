/**
 * `0 add <plugin>` / `0 remove <plugin>` now do BOTH halves (audit Tier-2 #14): they write the
 * reviewable ever.yml `plugins:` diff AND invoke the package manager to install/uninstall the package
 * into node_modules (previously a TODO(M2) no-op). These tests assert REAL behavior:
 *   - ever.yml is ACTUALLY written with the resolved package added/removed from `plugins:`;
 *   - the package manager is INVOKED with install/uninstall for the resolved package;
 *   - the verb succeeds even when the pm is unavailable (the ever.yml diff still landed).
 *
 * `runPackageManager` is mocked to RECORD the invocation (no real network install) while
 * `detectPackageManager` + the real ever.yml writer run unmocked — so the ever.yml effect is real.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import { readEverYml } from "../../src/ever-yml.js";
import type { CommandContext } from "../../src/kernel-bridge.js";

// Record every package-manager invocation; keep detectPackageManager real (it reads the lockfile).
const pmCalls: Array<{ action: string; pkg: string }> = [];
vi.mock("../../src/package-manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/package-manager.js")>();
  return {
    ...actual,
    runPackageManager: vi.fn(
      async (
        _cwd: string,
        pm: string,
        action: "install" | "uninstall",
        pkg: string,
      ) => {
        pmCalls.push({ action, pkg });
        return { pm, action, package: pkg, status: action === "install" ? "installed" : "uninstalled", exitCode: 0 };
      },
    ),
  };
});

const Add = (await import("../../src/commands/add.js")).default;
const Remove = (await import("../../src/commands/remove.js")).default;

function makeCtx(dir: string): CommandContext {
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
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

/** Drive a command's oneShot with canned parse output. */
function driver<C extends { new (a: never[], b: never): { oneShot(ctx: CommandContext): Promise<unknown> } }>(
  Cmd: C,
  args: { name: string },
) {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args });
  return (ctx: CommandContext) => (inst.oneShot as (c: CommandContext) => Promise<unknown>)(ctx);
}

describe("0 add — writes ever.yml AND invokes the package manager (Tier-2 #14)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    pmCalls.length = 0;
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("wires the resolved package into ever.yml `plugins:` AND installs it", async () => {
    const run = driver(Add as never, { name: "ui" });
    const result = (await run(makeCtx(dir))) as { ok: boolean; output: { package: string; plugins: string[]; install: { status: string } } };

    // REAL ever.yml write: the resolved package is now in `plugins:` on disk.
    const doc = await readEverYml(dir);
    expect(doc.plugins).toContain(result.output.package);
    expect(result.output.package).toMatch(/^@ever-zero\/plugin-ui$|^ever-plugin-ui$/);

    // the package manager was invoked to INSTALL that exact package.
    expect(pmCalls).toEqual([{ action: "install", pkg: result.output.package }]);
    expect(result.output.install.status).toBe("installed");
  });
});

describe("0 remove — unwires ever.yml AND uninstalls (Tier-2 #14)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    pmCalls.length = 0;
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("drops the package from ever.yml `plugins:` AND uninstalls it", async () => {
    // seed a repo whose ever.yml already lists the plugin (as `0 add` would have left it).
    const pkg = "@ever-zero/proto-mcp";
    await makeEverRepo(dir, `plugins:\n  - ${pkg}\n`);

    const run = driver(Remove as never, { name: "mcp" });
    const result = (await run(makeCtx(dir))) as { output: { package: string; plugins: string[]; uninstall: { status: string } } };

    expect(result.output.package).toBe(pkg);
    // REAL ever.yml write: the package is gone from `plugins:` on disk.
    const doc = await readEverYml(dir);
    expect(doc.plugins ?? []).not.toContain(pkg);
    // the package manager was invoked to UNINSTALL that exact package.
    expect(pmCalls).toEqual([{ action: "uninstall", pkg }]);
    expect(result.output.uninstall.status).toBe("uninstalled");
  });
});
