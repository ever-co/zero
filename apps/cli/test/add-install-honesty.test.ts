/**
 * `0 add <plugin>` HONESTY (real end-user bug) — the COMMAND half: the verb used to return
 * `{ok:true}`/exit 0 even when the package-manager install FAILED. The fix turns a `failed` install
 * into `{ok:false, error:"install-failed"}` with a NON-ZERO exit + the installer's stderr, while:
 *   - the ever.yml `plugins:` diff STILL lands (reviewable declarative intent) so `0 remove` reverses it;
 *   - a clean install stays a success;
 *   - an `unavailable` install (no PM on PATH) STAYS a success (FR-013).
 *
 * This file MOCKS `../src/package-manager.js` so the install resolves to a scripted PmResult WITHOUT a
 * real spawn — so it lives apart from `package-manager-honesty.test.ts` (which exercises the real
 * runner). Creds-free + offline.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { CommandContext } from "../src/kernel-bridge.js";
import type { PmResult } from "../src/package-manager.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";

const pmMock = vi.hoisted(() => ({ result: { status: "installed" } as PmResult }));
vi.mock("../src/package-manager.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/package-manager.js")>();
  return {
    ...actual,
    detectPackageManager: vi.fn(async () => "npm" as const),
    runPackageManager: vi.fn(async () => pmMock.result),
  };
});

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
    agentOffline: true,
    resolved: {} as never,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  } as unknown as CommandContext;
}

async function runAdd(dir: string, name: string): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const { default: Add } = await import("../src/commands/add.js");
  const inst = new (Add as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: { name }, flags: {} });
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(
    makeCtx(dir),
  );
}

describe("0 add <plugin> — honest exit on a FAILED install", () => {
  let dir: string;
  afterEach(async () => {
    if (dir) await rmTmpDir(dir);
  });

  it("returns {ok:false, error:'install-failed'} with a NON-ZERO exit + the installer stderr (the bug)", async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    pmMock.result = {
      pm: "npm",
      action: "install",
      package: "ever-plugin-some-nonexistent-thing",
      status: "failed",
      exitCode: 1,
      stderr: "npm error code ECONNREFUSED",
    };
    const res = await runAdd(dir, "some-nonexistent-thing");
    expect(res.ok).toBe(false);
    expect(res.exitCode).not.toBe(0);
    const out = res.output as { error: string; stderr?: string; plugins: string[] };
    expect(out.error).toBe("install-failed");
    expect(out.stderr).toContain("ECONNREFUSED");
    // The ever.yml `plugins:` diff STILL landed (reviewable declarative intent) and is reported.
    expect(out.plugins).toContain("ever-plugin-some-nonexistent-thing");
    // And it was actually written to disk so `0 remove` can reverse it.
    const yml = await fs.readFile(path.join(dir, "ever.yml"), "utf8");
    expect(yml).toContain("ever-plugin-some-nonexistent-thing");
  });

  it("leaves the project configuration intact when a startup install fails", async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    const file = path.join(dir, "ever.yml");
    const before = await fs.readFile(file);
    const { offerLocalAi, SERVER_PROVIDER_PACKAGE } = await import("../src/local-ai-offer.js");
    pmMock.result = { pm: "npm", action: "install", package: SERVER_PROVIDER_PACKAGE, status: "failed", exitCode: 1 };
    const result = await offerLocalAi(makeCtx(dir), {
      env: {},
      detect: async () => [{ kind: "server", id: "ollama", label: "Local", baseUrl: "http://127.0.0.1:11434/v1" }],
      confirm: async () => true,
    });
    expect(result).toMatchObject({ accepted: true, wired: false, live: false });
    expect(result.message).toContain(SERVER_PROVIDER_PACKAGE);
    expect(await fs.readFile(file)).toEqual(before);
  });

  it("STAYS a success on a clean install (success path unchanged)", async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    pmMock.result = { pm: "npm", action: "install", package: "@ever-zero/plugin-ui", status: "installed", exitCode: 0 };
    const res = await runAdd(dir, "ui");
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
  });

  it("STAYS a success on an `unavailable` install (no PM on PATH) — FR-013", async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    pmMock.result = { pm: "npm", action: "install", package: "@ever-zero/proto-mcp", status: "unavailable" };
    const res = await runAdd(dir, "mcp");
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
  });
});
