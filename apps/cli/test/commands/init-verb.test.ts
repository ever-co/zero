/**
 * `0 init` — the LIVE in-place-init verb, converged onto the engine writer (011-scaffolder-init:
 * FR-025/FR-024/FR-016; the outstanding T054). AS-6 ("`0 init` in place") end-to-end.
 *
 * These tests drive the REAL seam, not the already-tested engine module in isolation: they assemble a
 * real `CommandContext` via `makeContext` (so the actual `resolveRepoContext` FS gate decides
 * `isEverRepo`) over a real tmp dir, then run the REAL `Init.oneShot`. That is exactly the path `0
 * init` takes at the terminal (bare-command `run` calls `makeContext({ skipBoot: !requiresBoot })` →
 * `oneShot`). No kernel boot, no model, no network — creds-free.
 *
 * What they prove:
 *   - `0 init` now writes the FULL `.ever/` skeleton (instructions.md + state.json + kit/ + journal/ +
 *     evals/) + a root `ever.yml` — the SAME set the engine `initInPlace()` writes (FR-025 convergence),
 *     NOT the old thin `.ever/instructions.md`-only writer;
 *   - the change lands as ONE REAL git commit through the GitProvider seam (asserted by resolving HEAD
 *     with isomorphic-git — a real 40-char sha), so `0 init` and bare-`0` choice (a) cannot diverge;
 *   - a pre-existing host app is left BYTE-FOR-BYTE untouched (NFR-004 non-destructiveness);
 *   - the verbatim §71.2 success lines are surfaced (FR-016);
 *   - the verb is idempotent on an already-initialized repo (CL-2).
 */

import { afterEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as nodeFs from "node:fs";
import * as path from "node:path";
import * as git from "isomorphic-git";
import { initInPlace } from "create-ever-zero";
import Init, { IN_PLACE_SUCCESS_REPORT } from "../../src/commands/init.js";
import { makeContext } from "../../src/kernel-bridge.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

let dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.map(rmTmpDir));
  dirs = [];
});

async function tmp(prefix = "ever-init-verb-"): Promise<string> {
  const dir = await makeTmpDir(prefix);
  dirs.push(dir);
  return dir;
}

/** The output shape `0 init` returns (mirrors commands/init.ts). */
interface InitOutput {
  phase: "init";
  already?: boolean;
  created?: string[];
  configPath?: string;
  inPlace?: boolean;
  committed?: boolean;
  report?: string[];
}

/** Drive the REAL `0 init` verb the way the terminal does: real ctx via makeContext → oneShot. */
async function runInit(cwd: string): Promise<{ result: VerbResult; out: InitOutput }> {
  // `Init.requiresBoot === false`, so the bare command runs it with `skipBoot: true` — no kernel, no
  // model. We assemble the SAME context here, so the real `resolveRepoContext` gate runs.
  const ctx: CommandContext = await makeContext({ cwd, skipBoot: true });
  const inst = new (Init as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  const result = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
  return { result, out: result.output as InitOutput };
}

/** The full `.ever/` skeleton set the engine `initInPlace` writes for an in-place init. */
const EXPECTED_SKELETON = [
  ".ever/instructions.md",
  ".ever/state.json",
  ".ever/kit/README.md",
  ".ever/journal/README.md",
  ".ever/evals/README.md",
];

/** Resolve the current HEAD commit sha, or null if the dir is not a git repo / has no commit. */
async function headSha(dir: string): Promise<string | null> {
  try {
    return await git.resolveRef({ fs: nodeFs, dir, ref: "HEAD" });
  } catch {
    return null;
  }
}

describe("0 init — converged onto the engine in-place writer (FR-025, AS-6)", () => {
  it("writes the FULL .ever/ skeleton + ever.yml (the same set as the engine initInPlace)", async () => {
    const cwd = await tmp();
    const { result, out } = await runInit(cwd);

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(out.inPlace).toBe(true);

    // Every skeleton file the engine writer produces exists on disk after the verb ran.
    for (const rel of EXPECTED_SKELETON) {
      await expect(fs.access(path.join(cwd, rel)), `missing ${rel}`).resolves.toBeUndefined();
    }
    await expect(fs.access(path.join(cwd, "ever.yml"))).resolves.toBeUndefined();

    // The reported created set (repo-relative, POSIX) is exactly the skeleton + ever.yml — this is the
    // convergence witness: the OLD `0 init` wrote only `.ever/instructions.md` + a minimal ever.yml.
    const created = (out.created ?? []).map((p) => p.replace(/\\/g, "/")).sort();
    expect(created).toEqual([...EXPECTED_SKELETON, "ever.yml"].sort());

    // state.json / evals/ / kit/ presence is the concrete "full skeleton, not thin" proof.
    const state = JSON.parse(await fs.readFile(path.join(cwd, ".ever", "state.json"), "utf8"));
    expect(state).toMatchObject({ version: expect.any(Number), site: expect.any(String) });
  });

  it("lands the init as ONE real git commit through the GitProvider seam", async () => {
    const cwd = await tmp();
    expect(await headSha(cwd)).toBeNull(); // no repo/commit before init.

    const { out } = await runInit(cwd);
    expect(out.committed).toBe(true);

    // A REAL commit exists at HEAD (40-char hex sha) — the engine committed, not just wrote files.
    const sha = await headSha(cwd);
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
  });

  it("surfaces the verbatim §71.2 in-place success lines (FR-016)", async () => {
    const cwd = await tmp();
    const { out } = await runInit(cwd);
    expect(out.report).toEqual([...IN_PLACE_SUCCESS_REPORT]);
    expect(out.report).toContain("✓ Ever Zero now renders alongside what you have");
  });

  it("leaves a pre-existing host app BYTE-FOR-BYTE untouched (NFR-004 non-destructiveness)", async () => {
    const cwd = await tmp();
    // A detected Next app already lives here (a real host-app file set).
    const hostFiles: Record<string, string> = {
      "next.config.mjs": "export default { reactStrictMode: true }\n",
      "package.json": JSON.stringify({ name: "host", dependencies: { next: "^15.0.0" } }, null, 2) + "\n",
      "app/page.tsx": "export default function Page() { return null }\n",
    };
    for (const [rel, contents] of Object.entries(hostFiles)) {
      await fs.mkdir(path.dirname(path.join(cwd, rel)), { recursive: true });
      await fs.writeFile(path.join(cwd, rel), contents, "utf8");
    }

    const { result } = await runInit(cwd);
    expect(result.ok).toBe(true);

    // Ever Zero rendered ALONGSIDE the app: every host file is byte-identical to what was written.
    for (const [rel, contents] of Object.entries(hostFiles)) {
      expect(await fs.readFile(path.join(cwd, rel), "utf8"), `host file ${rel} was mutated`).toBe(contents);
    }
    // ...and the .ever/ skeleton was still added beside it.
    await expect(fs.access(path.join(cwd, ".ever", "state.json"))).resolves.toBeUndefined();
  });

  it("produces the IDENTICAL created-file set as a direct engine initInPlace call (FR-025 identity)", async () => {
    // Left: the LIVE `0 init` verb. Right: a direct engine `initInPlace` call. The convergence claim is
    // that both write the exact same repo-relative file set.
    const viaVerb = await tmp("ever-init-verb-lhs-");
    const viaEngine = await tmp("ever-init-verb-rhs-");

    const { out } = await runInit(viaVerb);
    const engine = await initInPlace(viaEngine);

    const rel = (root: string, abs: string): string =>
      abs.replace(/\\/g, "/").replace(root.replace(/\\/g, "/") + "/", "");
    const verbSet = (out.created ?? []).map((p) => p.replace(/\\/g, "/")).sort();
    const engineSet = engine.createdPaths.map((p) => rel(viaEngine, p)).sort();
    expect(verbSet).toEqual(engineSet);
  });

  it("is idempotent — an already-initialized repo is left untouched (CL-2)", async () => {
    const cwd = await tmp();
    // First init makes it an Ever Zero repo (ever.yml + .ever/).
    await runInit(cwd);
    const shaAfterFirst = await headSha(cwd);

    // Second run: the real resolveRepoContext now reports isEverRepo → the verb no-ops.
    const { result, out } = await runInit(cwd);
    expect(result.ok).toBe(true);
    expect(out.already).toBe(true);
    // No new commit — the repo is untouched.
    expect(await headSha(cwd)).toBe(shaAfterFirst);
  });
});
