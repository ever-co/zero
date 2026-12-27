/**
 * `0 dev` UX fixes found by real end-user testing:
 *   - PORT AUTO-FALLBACK: a requested port that is already in use (EADDRINUSE) no longer hard-fails —
 *     the server binds the NEXT free port (up to a bounded number of attempts). `--no-port-fallback`
 *     restores the hard-fail. (`listenWithFallback` is exercised directly with a pre-bound port.)
 *   - `--json` OBSERVABILITY: `0 dev` (long-lived) flushes a `listening` line carrying the REAL
 *     previewUrl as soon as the listener is bound, instead of buffering it until process exit.
 *   - `0 serve` ALIAS: subclasses `Dev`, so it serves identically (same REAL bound port + serving:true).
 *
 * Creds-free: the offline echo agent renders; ephemeral/real ports are bound locally (no network).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as http from "node:http";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { startDevServer, listenWithFallback } from "../../src/dev-server.js";
import type { DevServer } from "../../src/dev-server.js";
import Dev from "../../src/commands/dev.js";
import Serve from "../../src/commands/serve.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

/** Bind a throwaway listener so a specific port is guaranteed IN USE; resolves the bound port. */
function occupyPort(): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve) => {
    const server = http.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      resolve({ server, port });
    });
  });
}

describe("listenWithFallback — auto-increments past an in-use port (EADDRINUSE)", () => {
  it("binds the NEXT free port when the requested one is taken", async () => {
    const busy = await occupyPort();
    const server = http.createServer();
    try {
      // Ask for the already-bound port; with attempts left it should land on a later port.
      await listenWithFallback(server, busy.port, "127.0.0.1", 10);
      const addr = server.address();
      const bound = typeof addr === "object" && addr !== null ? addr.port : 0;
      expect(bound).toBeGreaterThan(0);
      expect(bound).not.toBe(busy.port);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      await new Promise<void>((r) => busy.server.close(() => r()));
    }
  });

  it("rejects with EADDRINUSE when NO fallback attempts are allowed (the --no-port-fallback path)", async () => {
    const busy = await occupyPort();
    const server = http.createServer();
    try {
      await expect(listenWithFallback(server, busy.port, "127.0.0.1", 0)).rejects.toMatchObject({
        code: "EADDRINUSE",
      });
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      await new Promise<void>((r) => busy.server.close(() => r()));
    }
  });
});

describe("startDevServer — portFallbackAttempts binds past a busy requested port", () => {
  let dir: string;
  let server: DevServer | null = null;
  let busy: { server: http.Server; port: number } | null = null;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home", "utf8");
  });
  afterEach(async () => {
    if (server) await server.close();
    server = null;
    if (busy) await new Promise<void>((r) => busy!.server.close(() => r()));
    busy = null;
    await rmTmpDir(dir);
  });

  it("serves on a DIFFERENT port than the busy requested one", async () => {
    busy = await occupyPort();
    server = await startDevServer({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      port: busy.port,
      liveReload: false,
      portFallbackAttempts: 10,
    });
    expect(server.port).not.toBe(busy.port);
    expect(server.port).toBeGreaterThan(0);
    // and it really answers on the fallback port.
    const res = await fetch(server.url + "/");
    expect(res.status).toBe(200);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Command-level: 0 dev / 0 serve through the real oneShot.
// ─────────────────────────────────────────────────────────────────────────────

function makeCtx(dir: string, logs: string[]): CommandContext {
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
    agent: makeOfflineEchoAgent(),
    agentOffline: false,
    resolved: {} as never,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  } as unknown as CommandContext;
}

/** Drive a command's oneShot with canned parse flags, capturing `this.log` lines (the JSON output). */
function run(
  Cmd: { new (a: never[], b: never): { oneShot(ctx: CommandContext): Promise<unknown> } },
  parsed: { flags: Record<string, unknown> },
  ctx: CommandContext,
  logs: string[],
): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => parsed;
  inst.log = (msg: string) => logs.push(msg);
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

describe("0 dev / 0 serve — port fallback + --json listening flush", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home", "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("0 dev --once flushes a `listening` JSON line with the REAL previewUrl as soon as it binds", async () => {
    const logs: string[] = [];
    // Note: with `--once` the verb is single-shot, so it does NOT emit the long-lived listening line.
    // The buffered-output bug is about the LONG-LIVED case, so assert the listening line there instead —
    // we drive a long-lived run and close it via SIGINT after capturing the first flushed line.
    const ctx = makeCtx(dir, logs);
    const inst = new (Dev as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
    inst.parse = async () => ({ flags: { port: 0, once: false, "port-fallback": true, json: true } });
    inst.log = (msg: string) => logs.push(msg as string);
    const p = (inst.oneShot as (c: CommandContext) => Promise<{ output: unknown }>)(ctx);
    // Poll until the listening line is flushed (it is emitted BEFORE keepAlive blocks).
    for (let i = 0; i < 100 && !logs.some((l) => l.includes('"event":"listening"')); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const listening = logs.find((l) => l.includes('"event":"listening"'));
    expect(listening, "no listening line was flushed while serving").toBeDefined();
    const parsed = JSON.parse(listening!) as { previewUrl: string; serving: boolean; port: number };
    expect(parsed.serving).toBe(true);
    expect(parsed.port).toBeGreaterThan(0);
    expect(parsed.previewUrl).toContain("http://127.0.0.1:");
    // Tear the long-lived server down (it installed a SIGINT handler in keepAlive).
    process.emit("SIGINT");
    await p;
  });

  it("0 dev --once auto-falls-back to the next free port when the requested one is busy", async () => {
    const busy = await occupyPort();
    const logs: string[] = [];
    try {
      const result = await run(
        Dev as never,
        { flags: { port: busy.port, once: true, "port-fallback": true, json: false } },
        makeCtx(dir, logs),
        logs,
      );
      expect(result.ok).toBe(true);
      const out = result.output as { serving: boolean; port: number; requestedPort: number; portFellBack: boolean };
      expect(out.serving).toBe(true);
      expect(out.port).not.toBe(busy.port);
      expect(out.requestedPort).toBe(busy.port);
      expect(out.portFellBack).toBe(true);
    } finally {
      await new Promise<void>((r) => busy.server.close(() => r()));
    }
  });

  it("0 dev --once --no-port-fallback FAILS honestly (ok:false, error:port-in-use) on a busy port", async () => {
    const busy = await occupyPort();
    const logs: string[] = [];
    try {
      const result = await run(
        Dev as never,
        { flags: { port: busy.port, once: true, "port-fallback": false, json: false } },
        makeCtx(dir, logs),
        logs,
      );
      expect(result.ok).toBe(false);
      expect(result.exitCode).not.toBe(0);
      expect((result.output as { error: string }).error).toBe("port-in-use");
    } finally {
      await new Promise<void>((r) => busy.server.close(() => r()));
    }
  });

  it("0 serve --once is an ALIAS of 0 dev: same REAL bound port + serving:true", async () => {
    const logs: string[] = [];
    const result = await run(
      Serve as never,
      { flags: { port: 0, once: true, "port-fallback": true, json: false } },
      makeCtx(dir, logs),
      logs,
    );
    expect(result.ok).toBe(true);
    const out = result.output as { serving: boolean; port: number; previewUrl: string };
    expect(out.serving).toBe(true);
    expect(out.port).toBeGreaterThan(0);
    expect(out.previewUrl).toBe(`http://127.0.0.1:${out.port}`);
  });
});
