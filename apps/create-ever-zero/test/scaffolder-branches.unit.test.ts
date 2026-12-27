/**
 * The remaining BRANCH gaps in src/scaffolder.ts (runScaffolder).
 *
 * The existing suites always pass name + nonInteractive + targetDir + git + log, so they only ever
 * take the "option provided" side of runScaffolder's conditional spreads and never the default-`log`
 * / `inputs`-provided / `author`-provided branches. These two cases take the untaken sides — driving
 * the REAL orchestrator (prompts → seed → scaffold → success line) over a fake, in-memory git so the
 * test is offline and deterministic (no real repo, no network).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runScaffolder } from "../src/scaffolder.js";
import type { CommitCapableGitProvider, CommitRequest } from "../src/git/provider.js";
import type { ScaffoldOnboardingInputs } from "../src/onramp/index.js";

/** An in-memory git provider — records commits, never touches a real repo or remote. */
function fakeGit(): CommitCapableGitProvider & { commits: CommitRequest[]; inits: string[] } {
  const commits: CommitRequest[] = [];
  const inits: string[] = [];
  return {
    commits,
    inits,
    async init(dir) {
      inits.push(dir);
    },
    async isRepo() {
      return false;
    },
    async commit(req) {
      commits.push(req);
      return "a".repeat(40);
    },
    async remotes() {
      return [];
    },
    async resolveRef() {
      return "a".repeat(40);
    },
  };
}

let workdir: string;

beforeEach(async () => {
  workdir = await mkdtemp(join(tmpdir(), "ever-scaffolder-"));
});

afterEach(async () => {
  await rm(workdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("runScaffolder — option-spread branches", () => {
  it("uses pre-collected `inputs` + provided `author` + the DEFAULT log (no log override)", async () => {
    // `inputs` provided ⇒ the `opts.inputs ??` left side (runOnboarding is NOT called).
    // `author` provided ⇒ the author-spread side. No `log` ⇒ the default console.log branch (line 32).
    const inputs: ScaffoldOnboardingInputs = {
      name: "viaeinputs",
      seed: { kind: "blank" },
      gitHost: "github",
      modelServing: "hosted",
    };
    const git = fakeGit();
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const result = await runScaffolder({
        inputs,
        targetDir: join(workdir, "viaeinputs"),
        git,
        author: { name: "Ada", email: "ada@example.com" },
      });
      expect(result.committed).toBe(true);
      // The default log sink (console.log) emitted the verbatim success line.
      expect(logSpy.mock.calls.some((c) => String(c[0]).includes("ever.yml + .ever/"))).toBe(true);
      // The provided author flowed into the (single) commit.
      expect(git.commits).toHaveLength(1);
      expect(git.commits[0]?.author).toEqual({ name: "Ada", email: "ada@example.com" });
    } finally {
      logSpy.mockRestore();
    }
  });

  it("with nonInteractive + no name/targetDir/git/author, takes the omitted-option branches", async () => {
    // nonInteractive (no name) ⇒ runOnboarding's CI defaults; no targetDir/git/author ⇒ the `{}`
    // sides of all three scaffold spreads. Run inside the temp dir so the default target lands there.
    const cwd = process.cwd();
    process.chdir(workdir);
    const lines: string[] = [];
    try {
      const result = await runScaffolder({
        nonInteractive: true,
        log: (l) => lines.push(l),
      });
      expect(result.committed).toBe(true);
      expect(lines[0]).toContain("ever.yml + .ever/");
    } finally {
      process.chdir(cwd);
    }
  });
});
