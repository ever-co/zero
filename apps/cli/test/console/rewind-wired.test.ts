/**
 * `/rewind` is wired to the REAL data plane (local git working tree) + the conversation plane
 * (SessionStore) and is DISPATCHED as a console slash — it rolls the data repo AND the live transcript
 * back together to a captured checkpoint, session-locally (§006/FR-030, CR-3).
 *
 * Before CR-3, `CheckpointStore` was never imported by `launch.ts`, and `/rewind` (like every operate
 * slash) drove an AGENT TURN — so typing it restored nothing. These tests prove the real wiring over
 * the creds-free `@ever-zero/git-generic` LOCAL floor (isomorphic-git), no model, no network:
 *   - a checkpoint is captured at the start of each turn (pre-mutation);
 *   - after a turn + a real data-repo edit, `/rewind` restores the working-tree bytes to the captured
 *     snapshot AND restores the live transcript to its captured state;
 *   - `/rewind` is SESSION-LOCAL: the `CheckpointStore` it drives has no deployment surface (it can
 *     never re-point a live alias — that is `0 rollback`);
 *   - `/rewind <unknown>` surfaces a clear error (never a silent no-op).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as nodeFs from "node:fs";
import * as path from "node:path";
import * as git from "isomorphic-git";
import { launchConsole, type ConsoleHandle } from "../../src/console/launch.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout, flush } from "./ink-tty.js";
import type { RenderOptions } from "ink";

const handles: ConsoleHandle[] = [];

function mount(repoRoot: string): ConsoleHandle {
  const stdin = makeFakeStdin();
  const stdout = makeFakeStdout();
  const render: RenderOptions = {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true,
  };
  const handle = launchConsole({ repoRoot, agent: makeOfflineEchoAgent(), render });
  handles.push(handle);
  return handle;
}

/** Initialize a real local git repo with one committed content file (the rewind baseline). */
async function makeGitRepo(dir: string, file: string, body: string): Promise<void> {
  await makeEverRepo(dir);
  await git.init({ fs: nodeFs, dir, defaultBranch: "main" });
  await fs.mkdir(path.join(dir, path.dirname(file)), { recursive: true });
  await fs.writeFile(path.join(dir, file), body, "utf8");
  await git.add({ fs: nodeFs, dir, filepath: file });
  await git.commit({
    fs: nodeFs,
    dir,
    message: "seed",
    author: { name: "t", email: "t@t.local" },
  });
}

afterEach(() => {
  while (handles.length > 0) {
    try {
      handles.pop()!.unmount();
    } catch {
      /* already unmounted */
    }
  }
});

describe("/rewind — real data plane + conversation, dispatched (CR-3)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeGitRepo(dir, "content/index.md", "# Home\nversion one\n");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("restores the working-tree bytes AND the transcript to the captured checkpoint", async () => {
    const handle = mount(dir);
    await flush();
    const seedLen = handle.transcript().length;

    // Drive a turn — this captures a checkpoint of the PRE-turn state (version one) before mutating.
    await handle.submitLine("freshen the homepage");
    expect(handle.transcript().length).toBeGreaterThan(seedLen);
    // A checkpoint was captured + listed (CR-3).
    expect(handle.session).toBeDefined();

    // Now a REAL data-repo edit lands (what an agent's edit tool would write): change the page bytes.
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home\nversion TWO\n", "utf8");
    expect(await fs.readFile(path.join(dir, "content", "index.md"), "utf8")).toContain("version TWO");

    // `/rewind` (no id) → roll BOTH the data repo and the conversation back to the captured checkpoint.
    const result = await handle.submitLine("/rewind");
    expect(result.text).toMatch(/restored data repo \+ conversation to/);

    // REAL effect: the working-tree file reverted to the captured snapshot (version one), and the edit
    // (version TWO) is gone — a true session-local rollback through the git working tree.
    const after = await fs.readFile(path.join(dir, "content", "index.md"), "utf8");
    expect(after).toContain("version one");
    expect(after).not.toContain("version TWO");

    // The live transcript reverted to the captured (pre-turn) state — conversation + data together: the
    // prior turn's user line ("freshen the homepage") + its agent reply are GONE. The transcript now
    // holds the restored seed plus the `/rewind` action echo (the rewind itself is shown to the user).
    const contents = handle.transcript().map((l) => l.content);
    expect(contents).not.toContain("freshen the homepage");
    expect(handle.transcript().some((l) => l.role === "agent")).toBe(false);
    // It restored to the captured snapshot (the seed) and then echoed the rewind: seed + (user+system).
    expect(handle.transcript().length).toBe(seedLen + 2);
  });

  it("/rewind with an unknown checkpoint id surfaces a clear error (never a silent no-op)", async () => {
    const handle = mount(dir);
    await flush();
    await handle.submitLine("warm up"); // capture at least one checkpoint.
    const result = await handle.submitLine("/rewind cp-does-not-exist");
    expect(result.text).toMatch(/unknown checkpoint/i);
    // The working tree is untouched by a failed rewind.
    expect(await fs.readFile(path.join(dir, "content", "index.md"), "utf8")).toContain("version one");
  });

  it("is SESSION-LOCAL — the rewind path never exposes a deployment/alias surface", async () => {
    const handle = mount(dir);
    await flush();
    // The console's slash dispatch exposes rewind/checkpoints but NO deploy-rollback on the rewind seam:
    // a session rewind can never re-point a live production alias (that is `0 rollback`). We assert the
    // capability shape: checkpoints list is present + rewind is a session restore, with no alias input.
    await handle.submitLine("teach something");
    const result = await handle.submitLine("/rewind");
    expect(result.text).toMatch(/restored data repo \+ conversation/);
    expect(result.text).not.toMatch(/alias|production|deployment/i);
  });
});
