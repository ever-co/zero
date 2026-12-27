/**
 * @ever-zero/plugin-runtime-flue — the REAL `flue build` L2 runner (FR-009).
 *
 * Drives {@link spawnFlueBuildRunner} against a REAL child process — NOT a scripted fake. The audit
 * flagged that nothing ever spawns the public `flue` CLI; this proves the spawn seam end-to-end by
 * pointing the runner at `process.execPath` (the real `node` binary) running a tiny stand-in script
 * that mimics the two `flue build` outcomes (exit 0 / non-zero) plus the CL-2 absent-binary path.
 * The REAL `flue` CLI leg (a genuine `flue build` over a staged tree) lives in
 * flue-substrate.live.test.ts (skipIf on the toolchain), so this suite stays creds-free + toolchain-free.
 *
 * Verified: (1) exit 0 → `{ ok: true }` with stdout captured; (2) non-zero exit → `{ ok: false }` with
 * the exit code + combined output as diagnostics (retry grounding); (3) CL-2 — an absent binary FAILS
 * CLOSED (`ok: false`, spawn diagnostic) rather than silently passing; (4) the runner spawns over the
 * given `cwd` (the staged dir), not an arg.
 */

import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { spawnFlueBuildRunner } from "../src/index.js";

const dirs: string[] = [];
function tempStaged(script: string): { stagedDir: string; scriptPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "flue-build-"));
  dirs.push(dir);
  const scriptPath = join(dir, "fake-flue.mjs");
  writeFileSync(scriptPath, script, "utf8");
  return { stagedDir: dir, scriptPath };
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("spawnFlueBuildRunner — spawns a REAL child process as the L2 validator (FR-009)", () => {
  it("a clean build (exit 0) → { ok: true } with stdout captured verbatim", async () => {
    const { stagedDir, scriptPath } = tempStaged(
      `process.stdout.write("flue: build ok\\n"); process.exit(0);`,
    );
    const runner = spawnFlueBuildRunner({ command: process.execPath, args: [scriptPath] });
    const verdict = await runner.build(stagedDir);
    expect(verdict.ok).toBe(true);
    expect(verdict.diagnostics).toContain("flue: build ok");
  });

  it("a failed build (non-zero exit) → { ok: false } with the exit code + output as diagnostics", async () => {
    const { stagedDir, scriptPath } = tempStaged(
      `process.stderr.write("type error in tools/search.ts\\n"); process.exit(2);`,
    );
    const runner = spawnFlueBuildRunner({ command: process.execPath, args: [scriptPath] });
    const verdict = await runner.build(stagedDir);
    expect(verdict.ok).toBe(false);
    expect(verdict.diagnostics).toContain("exited 2");
    expect(verdict.diagnostics).toContain("type error in tools/search.ts");
  });

  it("CL-2 — an ABSENT `flue` binary fails CLOSED (ok:false + spawn diagnostic), never a silent pass", async () => {
    const runner = spawnFlueBuildRunner({
      command: "definitely-no-such-flue-binary-xyz",
      args: ["build"],
    });
    const verdict = await runner.build(process.cwd());
    expect(verdict.ok).toBe(false);
    expect(verdict.diagnostics).toMatch(/failed to spawn/i);
  });

  it("spawns over the staged `cwd`, not an arg (the staged tree is the working dir)", async () => {
    // The stand-in prints its cwd; assert it is the staged dir the runner passed.
    const { stagedDir, scriptPath } = tempStaged(
      `process.stdout.write(process.cwd()); process.exit(0);`,
    );
    const runner = spawnFlueBuildRunner({ command: process.execPath, args: [scriptPath] });
    const verdict = await runner.build(stagedDir);
    expect(verdict.ok).toBe(true);
    // realpath/case can differ on some platforms; assert the staged dir basename appears in the cwd.
    expect(verdict.diagnostics.toLowerCase()).toContain(
      join(stagedDir).split(/[\\/]/).pop()!.toLowerCase(),
    );
  });
});
