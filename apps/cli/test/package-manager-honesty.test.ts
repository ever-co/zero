/**
 * `0 add` HONESTY (real end-user bug) — the {@link runPackageManager} half: the verb used to report
 * `{ok:true}`/exit 0 even when the underlying package-manager install FAILED. The fix gives the PM
 * runner honest, observable failure reporting:
 *   - `captureStderr` CAPTURES the PM's stderr and reports `failed` with the real exit code when the
 *     spawned PM exits non-zero (so a dead registry's `ECONNREFUSED` is visible);
 *   - a missing PM binary stays `unavailable` (the ever.yml diff still landed, FR-013);
 *   - a clean exit stays `installed`.
 *
 * The command-level honesty (turning `failed` into a non-zero verb exit) is in
 * `add-install-honesty.test.ts` (which MOCKS this module, so it must live apart from these
 * real-runner assertions). Creds-free + offline: the PM is a FAKE spawn double.
 */

import { describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { runPackageManager } from "../src/package-manager.js";

/**
 * A fake `child_process.spawn` that drives a scripted outcome WITHOUT a real PM: it emits the given
 * stderr text on a piped `stderr` stream, then `close`s with `exitCode` (or `error`s with ENOENT to
 * simulate a missing PM binary). Mirrors only what `runPackageManager` consumes.
 */
function fakeSpawn(opts: {
  exitCode?: number | null;
  stderr?: string;
  missing?: boolean;
}): typeof import("node:child_process").spawn {
  return ((_cmd: string, _args: readonly string[], _spawnOpts: unknown) => {
    const child = new EventEmitter() as EventEmitter & { stderr: PassThrough | null };
    // A real readable stream so `runPackageManager`'s `setEncoding`/`on('data')` work as in production.
    const stderr = new PassThrough();
    child.stderr = stderr;
    setImmediate(() => {
      if (opts.missing) {
        const err = new Error("spawn npm ENOENT") as NodeJS.ErrnoException;
        err.code = "ENOENT";
        child.emit("error", err);
        return;
      }
      if (opts.stderr) stderr.write(opts.stderr);
      stderr.end();
      if (opts.exitCode === null) child.emit("close", null, "SIGTERM");
      else child.emit("close", opts.exitCode ?? 0);
    });
    return child as unknown as ReturnType<typeof import("node:child_process").spawn>;
  }) as unknown as typeof import("node:child_process").spawn;
}

describe("runPackageManager — honest failure reporting (captureStderr)", () => {
  it("does not report an interrupted installation as successful", async () => {
    const result = await runPackageManager("/repo", "npm", "install", "x", fakeSpawn({ exitCode: null }));
    expect(result.status).toBe("failed");
    expect(result.exitCode).toBeUndefined();
  });

  it("reports `failed` with the exit code AND the captured stderr when the PM exits non-zero", async () => {
    const result = await runPackageManager(
      "/repo",
      "npm",
      "install",
      "ever-plugin-some-nonexistent-thing",
      fakeSpawn({ exitCode: 1, stderr: "npm error code ECONNREFUSED\nnpm error network request failed" }),
      { captureStderr: true },
    );
    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("ECONNREFUSED");
  });

  it("reports `installed` (no failure) when the PM exits 0", async () => {
    const result = await runPackageManager("/repo", "pnpm", "install", "@ever-zero/plugin-ui", fakeSpawn({ exitCode: 0 }), {
      captureStderr: true,
    });
    expect(result.status).toBe("installed");
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBeUndefined();
  });

  it("reports `unavailable` (NOT failed) when the PM binary is missing — the ever.yml diff still landed (FR-013)", async () => {
    const result = await runPackageManager("/repo", "npm", "install", "@ever-zero/proto-mcp", fakeSpawn({ missing: true }), {
      captureStderr: true,
    });
    expect(result.status).toBe("unavailable");
    expect(result.exitCode).toBeUndefined();
  });

  it("flips status to `failed` even WITHOUT captureStderr (status reacts; stderr just absent)", async () => {
    const result = await runPackageManager("/repo", "npm", "install", "x", fakeSpawn({ exitCode: 7 }));
    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(7);
    expect(result.stderr).toBeUndefined();
  });
});
