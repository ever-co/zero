/**
 * the `0 env` verb command class (src/commands/env.ts). The `EverYmlEnvOps`
 * engine is exercised elsewhere; this drives the REAL `Env.oneShot(ctx)` over a REAL temp `.ever/`
 * repo so the verb's own switch + guards + result shapes are covered: the repo gate (exit 2), each
 * action (ls/add/update/rm/pull/run), the usage guards (missing positionals → exit 2), the
 * secret-value-rejected catch arm, and a REAL `env run` that spawns the running node binary and
 * propagates its exit code (FR-006/FR-007; no network, no real model).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import Env from "../../src/commands/env.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { TeachingJournalStore } from "../../src/journal.js";

function makeCtx(dir: string, over: Partial<CommandContext> = {}): CommandContext {
  const { repo: repoOver, ...rest } = over;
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
      ...(repoOver ?? {}),
    },
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(dir),
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
    ...rest,
  };
}

/** Run the REAL Env verb with a canned parse (args/flags/argv) over `ctx`. */
function run(
  parsed: { args?: Record<string, unknown>; flags?: Record<string, unknown>; argv?: string[] },
  ctx: CommandContext,
): Promise<VerbResult> {
  const inst = new (Env as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: parsed.args ?? {}, flags: parsed.flags ?? {}, argv: parsed.argv ?? [] });
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir();
  await makeEverRepo(dir, "agent: ever-provider-local\n");
});
afterEach(async () => {
  await rmTmpDir(dir);
});

describe("0 env — repo gate", () => {
  it("fails with exit 2 outside an ever repo", async () => {
    const res = await run(
      { args: { action: "ls" } },
      makeCtx(dir, { isEverRepo: false, repo: {
        cwd: dir, isEverRepo: false, dirState: "empty", detectedApp: null, everYmlPath: null, everDir: null,
      } }),
    );
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("not-an-ever-repo");
  });
});

describe("0 env ls", () => {
  it("returns the env-var map + the per-environment resolved model (read-only)", async () => {
    const res = await run({ args: { action: "ls" }, flags: { env: "development" } }, makeCtx(dir));
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    const out = res.output as { action: string; env: string; env_vars: Record<string, string>; model: string };
    expect(out.action).toBe("ls");
    expect(out.env).toBe("development");
    expect(out.model).toBe("ever-provider-local"); // resolved from ever.yml `agent:`
    expect(typeof out.env_vars).toBe("object");
  });
});

describe("0 env add / update / rm — write the by-name reference into ever.yml", () => {
  it("add writes a scoped env reference (then ls surfaces it)", async () => {
    const add = await run(
      { args: { action: "add", name: "DATABASE_URL", ref: "@db-url" }, flags: { env: "production" } },
      makeCtx(dir),
    );
    expect(add.ok).toBe(true);
    const out = add.output as { action: string; name: string; ref: string };
    expect(out).toMatchObject({ action: "add", name: "DATABASE_URL", ref: "@db-url" });

    const yml = await fs.readFile(path.join(dir, "ever.yml"), "utf8");
    expect(yml).toContain("DATABASE_URL");
    expect(yml).toContain("@db-url");
  });

  it("update re-points the reference (idempotent over add)", async () => {
    await run({ args: { action: "add", name: "API_KEY", ref: "@api" }, flags: { env: "production" } }, makeCtx(dir));
    const upd = await run(
      { args: { action: "update", name: "API_KEY", ref: "@api-v2" }, flags: { env: "production" } },
      makeCtx(dir),
    );
    expect(upd.ok).toBe(true);
    expect((upd.output as { ref: string }).ref).toBe("@api-v2");
  });

  it("add/update WITHOUT both name and ref → usage failure (exit 2)", async () => {
    const res = await run({ args: { action: "add", name: "ONLYNAME" }, flags: {} }, makeCtx(dir));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("usage");
  });

  it("rejects a literal secret VALUE (not a @ref) with secret-value-rejected (exit 2)", async () => {
    // withSecretRef refuses an inline value that LOOKS like a literal secret (a long mixed blob,
    // not a by-name reference) — Principle 9. A 40+ char no-space mixed-case blob trips the guard.
    const res = await run(
      { args: { action: "add", name: "SECRET", ref: "sk_live_AbCd1234EfGh5678IjKl9012MnOp3456QrSt7890" }, flags: { env: "production" } },
      makeCtx(dir),
    );
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("secret-value-rejected");
  });

  it("rm removes a previously-added reference", async () => {
    await run({ args: { action: "add", name: "GONE", ref: "@gone" }, flags: { env: "preview" } }, makeCtx(dir));
    const res = await run({ args: { action: "rm", name: "GONE" }, flags: { env: "preview" } }, makeCtx(dir));
    expect(res.ok).toBe(true);
    expect((res.output as { action: string; name: string }).action).toBe("rm");
    const yml = await fs.readFile(path.join(dir, "ever.yml"), "utf8");
    // The reference value is no longer present under the preview scope.
    expect(yml).not.toContain("@gone");
  });

  it("rm WITHOUT a name → usage failure (exit 2)", async () => {
    const res = await run({ args: { action: "rm" }, flags: {} }, makeCtx(dir));
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect((res.output as { error: string }).error).toBe("usage");
  });
});

describe("0 env pull — writes a local env file", () => {
  it("default writes the by-name references to .env.ever", async () => {
    await run({ args: { action: "add", name: "FOO", ref: "@foo" }, flags: { env: "development" } }, makeCtx(dir));
    const res = await run({ args: { action: "pull" }, flags: { env: "development", resolve: false } }, makeCtx(dir));
    expect(res.ok).toBe(true);
    const out = res.output as { file: string; wroteFile: boolean; resolved: boolean };
    expect(out.wroteFile).toBe(true);
    expect(out.resolved).toBe(false);
    expect(out.file).toBe(".env.ever");
    const written = await fs.readFile(path.join(dir, ".env.ever"), "utf8");
    expect(written).toContain("FOO=@foo");
  });

  it("--file overrides the destination path", async () => {
    const res = await run(
      { args: { action: "pull" }, flags: { env: "development", file: ".env.custom" } },
      makeCtx(dir),
    );
    expect(res.ok).toBe(true);
    expect((res.output as { file: string }).file).toBe(".env.custom");
    await expect(fs.access(path.join(dir, ".env.custom"))).resolves.toBeUndefined();
  });
});

describe("0 env run — injects vars and spawns a REAL child (no disk write)", () => {
  it("spawns the running node binary and propagates its exit code 0", async () => {
    const res = await run(
      { args: { action: "run" }, flags: { env: "development" }, argv: ["run", "--", process.execPath, "-e", "process.exit(0)"] },
      makeCtx(dir),
    );
    expect(res.ok).toBe(true);
    const out = res.output as { action: string; exitCode: number; wroteFile: boolean; command: string[] };
    expect(out.action).toBe("run");
    expect(out.exitCode).toBe(0);
    expect(out.wroteFile).toBe(false);
    // The `--` separator is stripped; the real command remains.
    expect(out.command).toEqual([process.execPath, "-e", "process.exit(0)"]);
  });

  it("propagates a non-zero exit code from the real child", async () => {
    const res = await run(
      { args: { action: "run" }, flags: { env: "development" }, argv: ["run", process.execPath, "-e", "process.exit(7)"] },
      makeCtx(dir),
    );
    expect(res.ok).toBe(true);
    expect((res.output as { exitCode: number }).exitCode).toBe(7);
  });
});
