/**
 * the EverCommand base `run()` oclif entry + `emit` + the `--profile` argv lift,
 * and the TeachingEverCommand `none`-destination / no-journal branches (src/base-command.ts). The
 * teaching `teach` happy path is covered in teaching-command.test.ts; this closes the oclif `run()`
 * seam (which assembles the REAL CommandContext over process.cwd() and maps the result to an exit
 * code) plus the two teaching branches no prior suite reached. Drives a REAL command class over a REAL
 * temp `.ever/` repo. No network, no real model.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { EverCommand, TeachingEverCommand } from "../src/base-command.js";
import Check from "../src/commands/check.js";
import { TeachingJournalStore } from "../src/journal.js";
import { LocalGitProvider } from "../src/git-bridge.js";
import type { CommandContext } from "../src/kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../src/contracts.js";
import { makeFakeAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";

let cwdSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;
let logged: string[];

beforeEach(() => {
  logged = [];
  logSpy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(" ")));
});
afterEach(() => {
  cwdSpy?.mockRestore();
  logSpy.mockRestore();
});

/** Drive the REAL oclif `run()` of a command class with the given argv over a cwd. */
async function runVerb(Cmd: typeof Check, dir: string, argv: string[] = []): Promise<{ exit: number | null }> {
  cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(dir);
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): EverCommand & { run(): Promise<void>; exit(c?: number): void } })(argv, {});
  // The base calls `this.log(JSON.stringify(result))` (emit) and `this.exit(code)` on failure. Capture
  // both so we assert the REAL machine output + the REAL exit-code mapping without oclif's process.exit.
  let exit: number | null = null;
  (inst as unknown as { log: (m: string) => void }).log = (m: string) => void logged.push(m);
  (inst as unknown as { exit: (c?: number) => void }).exit = (c?: number) => {
    exit = c ?? 0;
    throw new Error("__exit__"); // oclif's real exit throws an ExitError; emulate so run() unwinds.
  };
  try {
    await inst.run();
  } catch (e) {
    if ((e as Error).message !== "__exit__") throw e;
  }
  return { exit };
}

describe("EverCommand.run — oclif entry over the REAL assembled context", () => {
  it("read-only verb (`0 check`, requiresBoot=false): emits machine JSON + exits 0 (no exit() call)", async () => {
    const dir = await makeTmpDir();
    try {
      await makeEverRepo(dir);
      const { exit } = await runVerb(Check, dir);
      // success → run() does NOT invoke this.exit (exit stays null).
      expect(exit).toBeNull();
      // emit printed exactly one machine-readable JSON line carrying the ok result.
      const out = JSON.parse(logged.at(-1)!) as VerbResult;
      expect(out.ok).toBe(true);
      expect(out.exitCode).toBe(0);
      expect((out.output as { coreVerbs: string[] }).coreVerbs).toContain("check");
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("a failing oneShot result maps to a non-zero process exit (status-code exit, FR-002)", async () => {
    const dir = await makeTmpDir();
    try {
      await makeEverRepo(dir);
      // A probe verb that returns a typed failure (exit 2). The base must call this.exit(2).
      class FailVerb extends EverCommand {
        protected requiresBoot = false;
        protected async oneShot(): Promise<VerbResult> {
          return this.fail({ error: "boom" }, 2);
        }
      }
      const { exit } = await runVerb(FailVerb as unknown as typeof Check, dir);
      expect(exit).toBe(2);
      const out = JSON.parse(logged.at(-1)!) as VerbResult;
      expect(out.ok).toBe(false);
      expect(out.exitCode).toBe(2);
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("a failing result whose exitCode is 0 still maps to a non-zero exit (never a silent success)", async () => {
    const dir = await makeTmpDir();
    try {
      await makeEverRepo(dir);
      // ok=false but exitCode=0 (a hand-built degenerate result) → the base coerces to exit 1.
      class WeirdFail extends EverCommand {
        protected requiresBoot = false;
        protected async oneShot(): Promise<VerbResult> {
          return { ok: false, exitCode: 0, output: { error: "degenerate" } };
        }
      }
      const { exit } = await runVerb(WeirdFail as unknown as typeof Check, dir);
      expect(exit).toBe(1);
    } finally {
      await rmTmpDir(dir);
    }
  });

  it("honors a `--profile <name>` flag lifted from argv (overlay applied via makeContext)", async () => {
    const dir = await makeTmpDir();
    try {
      await makeEverRepo(dir, "agent: ever-provider-hosted\n");
      await fs.mkdir(path.join(dir, ".ever", "profiles"), { recursive: true });
      await fs.writeFile(path.join(dir, ".ever", "profiles", "staging.yml"), "agent: ever-provider-local\n", "utf8");
      // The `--profile staging` token is lifted from argv by the base and threaded into makeContext;
      // `0 check` still succeeds against the overlaid context (the overlay does not change the gate).
      const { exit } = await runVerb(Check, dir, ["--profile", "staging"]);
      expect(exit).toBeNull();
      expect(JSON.parse(logged.at(-1)!).ok).toBe(true);
    } finally {
      await rmTmpDir(dir);
    }
  });
});

/** A teaching verb exposing `teach` + tunable destination/journal so we can drive the rare branches. */
class TeachProbe extends TeachingEverCommand {
  protected readonly declaredDestination: TeachingDestination;
  protected readonly verbName: string;
  constructor(verbName: string, destination: TeachingDestination, appendsJournal: boolean) {
    super([], {} as never);
    this.verbName = verbName;
    this.declaredDestination = destination;
    this.appendsJournal = appendsJournal;
  }
  protected async oneShot(): Promise<VerbResult> {
    throw new Error("not used");
  }
  public call(intent: string, ctx: CommandContext): Promise<VerbResult> {
    return this.teach(intent, ctx);
  }
}

function teachCtx(dir: string): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: { cwd: dir, isEverRepo: true, dirState: "ever-repo", detectedApp: null, everYmlPath: `${dir}/ever.yml`, everDir: `${dir}/.ever` },
    agent: makeFakeAgent(),
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(dir),
    git: new LocalGitProvider(dir),
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

describe("TeachingEverCommand.teach — the `none`-destination + no-journal branches", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("a `none` destination (read-only verb) projects nothing → no commit, no files, empty diff", async () => {
    // `why` declares destination `none`; projectTeaching returns [] so submitIntent makes no commit.
    const res = await new TeachProbe("why", "none", false).call("explain provenance", teachCtx(dir));
    expect(res.ok).toBe(true);
    expect(res.commit).toBe("");
    const out = res.output as { diff: string; files: string[]; journal: unknown };
    expect(out.diff).toBe("");
    expect(out.files).toEqual([]);
    // appendsJournal=false → the result's journal field is null (the 208 ternary's false arm).
    expect(out.journal).toBeNull();
  });

  it("a content verb with appendsJournal=false commits the diff but appends NO journal entry", async () => {
    const res = await new TeachProbe("fact", "content", false).call("a durable fact", teachCtx(dir));
    expect(res.ok).toBe(true);
    // The projection committed (a real sha) but no journal entry was appended.
    expect(res.commit).toMatch(/^[0-9a-f]{40}$/);
    expect((res.output as { journal: unknown }).journal).toBeNull();
  });
});
