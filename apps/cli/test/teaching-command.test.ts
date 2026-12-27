/**
 * TeachingEverCommand — the teaching-verb base (base-command.ts; acceptance scenarios 4 & 5).
 *
 * Scenario 4: "any teaching verb … interprets the intent and proposes a reviewable change … and
 * never writes a hand-authored component." The ONLY mutation path is submitting the intent to the
 * resolved AgentProvider (NFR-002), whose resolved Output is then PROJECTED into the data repo and
 * committed as one reviewable diff (FR-010–FR-014, FR-019).
 * Scenario 5: "that intent is appended, in order, to the teaching journal under `.ever/journal/`."
 *
 * These tests assert REAL behavior, not a stub shape:
 *   - the projected Markdown file is ACTUALLY written to disk at its declared destination;
 *   - a REAL git commit (40-char sha, NOT the old "0000000" placeholder) is produced via the
 *     creds-free LOCAL `@ever-zero/git-generic` isomorphic-git data-plane (no network, no credential);
 *   - the commit is readable back through `isomorphic-git` and the working tree carries the file;
 *   - a journal entry is appended in order carrying that REAL commit sha.
 *
 * The agent is an in-test fake; the git provider is the REAL local floor against a tmp working dir.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import * as git from "isomorphic-git";
import * as nodeFs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TeachingEverCommand } from "../src/base-command.js";
import { TeachingJournalStore } from "../src/journal.js";
import { LocalGitProvider } from "../src/git-bridge.js";
import type { CommandContext } from "../src/kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../src/contracts.js";
import type { RepoContext } from "../src/repo-context.js";
import { makeFakeAgent, makeTmpDir, rmTmpDir } from "./fakes.js";
import type { AgentProvider } from "@ever-zero/core";

/**
 * A minimal concrete teaching verb that exposes the protected base methods so a test can drive
 * the real `teach` body (submit intent → project → commit → append journal) without oclif's runner.
 * The `declaredDestination` is overridable so one harness can exercise every destination.
 */
class TestVerb extends TeachingEverCommand {
  protected readonly declaredDestination: TeachingDestination;
  protected readonly verbName: string;

  constructor(verbName = "fact", destination: TeachingDestination = "content") {
    // oclif Command needs argv + config; the parts we exercise never touch them.
    super([], {} as never);
    this.verbName = verbName;
    this.declaredDestination = destination;
  }

  protected async oneShot(): Promise<VerbResult> {
    throw new Error("not used in this test");
  }

  /** Public seam onto the protected `teach` body. */
  runTeach(intent: string, ctx: CommandContext): Promise<VerbResult> {
    return this.teach(intent, ctx);
  }
}

function makeCtx(
  over: Partial<CommandContext> & { cwd: string; agent: AgentProvider | null },
): CommandContext {
  const repo: RepoContext = {
    cwd: over.cwd,
    isEverRepo: over.isEverRepo ?? true,
    dirState: "ever-repo",
    detectedApp: null,
    everYmlPath: `${over.cwd}/ever.yml`,
    everDir: `${over.cwd}/.ever`,
  };
  return {
    cwd: over.cwd,
    isEverRepo: over.isEverRepo ?? true,
    repo,
    agent: over.agent,
    agentOffline: over.agentOffline ?? false,
    resolved: null,
    journal: over.journal ?? new TeachingJournalStore(over.cwd),
    // The REAL creds-free local git floor, bound to the tmp working dir (no network, no secret).
    git: over.git ?? new LocalGitProvider(over.cwd),
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

/** Read the message of the tip commit in `dir` via isomorphic-git (a real read-back). */
async function tipCommit(dir: string): Promise<{ oid: string; message: string }> {
  const log = await git.log({ fs: nodeFs, dir, depth: 1 });
  return { oid: log[0]!.oid, message: log[0]!.commit.message.trim() };
}

describe("TeachingEverCommand.teach — intent → model → REAL projected diff + commit + journal", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("submits the operator's intent to the AgentProvider (intent-not-CRUD, NFR-002)", async () => {
    const agent = makeFakeAgent();
    const cmd = new TestVerb();
    await cmd.runTeach("SF headcount is 200 now", makeCtx({ cwd: dir, agent }));

    expect(agent.generate).toHaveBeenCalledTimes(1);
    // the prompt is a StructuredPrompt carrying the resolved teaching intent, never a field write.
    const prompt = agent.generateCalls[0] as {
      intent: { verb: string; text: string; destination: string };
    };
    expect(prompt.intent).toEqual({
      verb: "fact",
      text: "SF headcount is 200 now",
      destination: "content",
    });
  });

  it("ACTUALLY writes the projected content file to disk at its declared destination (scenario 4)", async () => {
    // The fake agent's Output is a Text plan node carrying "the model said this"; projection lowers
    // it to a content Markdown file. We assert the FILE EXISTS ON DISK with the projected text.
    const agent = makeFakeAgent("the model said this");
    const cmd = new TestVerb("fact", "content");
    const result = await cmd.runTeach("we ship to 5 countries", makeCtx({ cwd: dir, agent }));

    const output = result.output as { verb: string; destination: string; files: string[] };
    expect(output.verb).toBe("fact");
    expect(output.destination).toBe("content");
    expect(output.files).toEqual(["content/we-ship-to-5-countries.md"]);

    // REAL file write: the projected file is present on disk and contains the model's text.
    const written = await fs.readFile(
      path.join(dir, "content", "we-ship-to-5-countries.md"),
      "utf8",
    );
    expect(written).toContain("the model said this");
    expect(written).toContain("## fact —"); // the section heading stamps the verb + time
  });

  it("produces a REAL non-zero git commit (40-char sha) readable back via isomorphic-git", async () => {
    const cmd = new TestVerb("fact", "content");
    const result = await cmd.runTeach(
      "pricing is per-seat",
      makeCtx({ cwd: dir, agent: makeFakeAgent() }),
    );

    // a REAL commit sha — NOT the old "0000000" placeholder.
    expect(result.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(result.commit).not.toBe("0000000");

    // read the history back from the real repo. `fact` is a replayable (non-side-effecting) verb, so
    // the teaching now lands TWO commits: the CONTENT diff, then the journal ENTRY FILE as its OWN
    // reviewable artifact on top (FR-004 / D2). The tip is therefore the journal commit; the content
    // commit we just made is HEAD~1.
    const log = await git.log({ fs: nodeFs, dir });
    const messages = log.map((c) => c.commit.message.trim());
    expect(messages).toContain("fact: pricing is per-seat"); // the content commit is in history.
    expect(log.map((c) => c.oid)).toContain(result.commit);
    // The tip is the journal-entry commit (one per teaching), not the content commit.
    const tip = await tipCommit(dir);
    expect(tip.message).toBe("journal: fact #0");
    expect(tip.oid).not.toBe(result.commit);

    // the committed CONTENT file is in the working tree of the real repo (git tracked it, clean).
    const status = await git.status({
      fs: nodeFs,
      dir,
      filepath: "content/pricing-is-per-seat.md",
    });
    // "unmodified" == committed and clean (it is in HEAD, no working-tree drift).
    expect(status).toBe("unmodified");

    // The journal ENTRY FILE is ALSO committed + clean — no dirty `.ever/journal/*.json` left behind.
    const journalStatus = await git.status({ fs: nodeFs, dir, filepath: ".ever/journal/0000-pricing-is-per-seat.json" });
    expect(journalStatus).toBe("unmodified");
  });

  it("returns a REAL unified file diff that shows the added lines (scenario 4)", async () => {
    const cmd = new TestVerb("fact", "content");
    const result = await cmd.runTeach(
      "support is 24/7",
      makeCtx({ cwd: dir, agent: makeFakeAgent("support runs around the clock") }),
    );

    const output = result.output as { diff: string };
    expect(typeof output.diff).toBe("string");
    // the diff is a real unified diff against /dev/null (new file) with the projected text added.
    expect(output.diff).toContain("+++ b/content/support-is-24-7.md");
    expect(output.diff).toContain("--- /dev/null");
    expect(output.diff).toContain("+support runs around the clock");
  });

  it("appends to the SAME content file on a second fact (real append, one commit each)", async () => {
    const cmd = new TestVerb("fact", "content");
    const ctx1 = makeCtx({ cwd: dir, agent: makeFakeAgent("first body") });
    const ctx2 = makeCtx({ cwd: dir, agent: makeFakeAgent("second body") });
    // identical intent → identical slug → same file; the second teach APPENDS, not clobbers.
    const r1 = await cmd.runTeach("growth metrics", ctx1);
    const r2 = await cmd.runTeach("growth metrics", ctx2);

    expect(r1.commit).not.toBe(r2.commit); // two distinct real commits
    const file = await fs.readFile(path.join(dir, "content", "growth-metrics.md"), "utf8");
    expect(file).toContain("first body");
    expect(file).toContain("second body"); // both sections present → real append
  });

  it("projects instructions verbs (prefer/always/never/tone) to .ever/instructions.md", async () => {
    const cmd = new TestVerb("always", "instructions");
    const result = await cmd.runTeach(
      "use British spelling",
      makeCtx({ cwd: dir, agent: makeFakeAgent("Use British spelling everywhere.") }),
    );

    const output = result.output as { files: string[] };
    expect(output.files).toEqual([".ever/instructions.md"]);
    const instructions = await fs.readFile(path.join(dir, ".ever", "instructions.md"), "utf8");
    expect(instructions).toContain("Use British spelling everywhere.");
    expect(result.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("projects learn → BOTH a content file AND a .ever/skills/<slug>/SKILL.md (content+skills)", async () => {
    const cmd = new TestVerb("learn", "content+skills");
    const result = await cmd.runTeach(
      "learn from ./brand.md",
      makeCtx({ cwd: dir, agent: makeFakeAgent("Brand voice is warm and concise.") }),
    );

    const output = result.output as { files: string[] };
    expect(output.files).toHaveLength(2);
    const skillPath = output.files.find((f) => f.endsWith("SKILL.md"))!;
    const contentPath = output.files.find((f) => f.startsWith("content/"))!;
    expect(skillPath).toMatch(/^\.ever\/skills\/.+\/SKILL\.md$/);

    // BOTH files actually exist on disk, committed in ONE real commit.
    const skill = await fs.readFile(path.join(dir, skillPath), "utf8");
    const content = await fs.readFile(path.join(dir, contentPath), "utf8");
    expect(skill).toContain("Brand voice is warm and concise.");
    expect(skill).toContain("name:"); // SKILL.md front-matter
    expect(content).toContain("Brand voice is warm and concise.");
    // one commit landed both files: the tip tree carries both paths.
    expect(result.commit).toMatch(/^[0-9a-f]{40}$/);
    const sk = await git.status({ fs: nodeFs, dir, filepath: skillPath });
    const ct = await git.status({ fs: nodeFs, dir, filepath: contentPath });
    expect(sk).toBe("unmodified");
    expect(ct).toBe("unmodified");
  });

  it("projects goal → .ever/goal.md (loop-goal) with a real commit", async () => {
    const cmd = new TestVerb("goal", "loop-goal");
    const result = await cmd.runTeach(
      "raise pricing-page conversion",
      makeCtx({ cwd: dir, agent: makeFakeAgent("Raise the pricing-page conversion rate.") }),
    );

    const output = result.output as { files: string[] };
    expect(output.files).toEqual([".ever/goal.md"]);
    const goal = await fs.readFile(path.join(dir, ".ever", "goal.md"), "utf8");
    expect(goal).toContain("Raise the pricing-page conversion rate.");
    expect(result.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("appends EXACTLY ONE ordered journal entry carrying the REAL commit sha (scenario 5, FR-016)", async () => {
    const journal = new TeachingJournalStore(dir);
    const cmd = new TestVerb("fact", "content");
    const r1 = await cmd.runTeach(
      "first fact",
      makeCtx({ cwd: dir, agent: makeFakeAgent(), journal }),
    );
    const r2 = await cmd.runTeach(
      "second fact",
      makeCtx({ cwd: dir, agent: makeFakeAgent(), journal }),
    );

    const entries = await journal.list();
    expect(entries.map((e) => ({ index: e.index, verb: e.verb, intent: e.intent }))).toEqual([
      { index: 0, verb: "fact", intent: "first fact" },
      { index: 1, verb: "fact", intent: "second fact" },
    ]);
    // each entry carries an ISO timestamp + the REAL commit sha it produced (provenance).
    expect(entries[0]!.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(entries[0]!.commit).toBe(r1.commit);
    expect(entries[1]!.commit).toBe(r2.commit);
    expect(entries[0]!.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(entries[1]!.commit).not.toBe(entries[0]!.commit);
  });

  it("REFUSES to teach outside an Ever Zero repo with a clear exit code (Clarification 1)", async () => {
    const agent = makeFakeAgent();
    const cmd = new TestVerb();
    const result = await cmd.runTeach("x", makeCtx({ cwd: dir, agent, isEverRepo: false }));

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as { error: string }).error).toBe("not-an-ever-repo");
    // no model call, no journal write, NO commit when the repo gate fails.
    expect(agent.generate).not.toHaveBeenCalled();
    await expect(new TeachingJournalStore(dir).list()).resolves.toEqual([]);
    // the working dir was never turned into a git repo (no projection happened).
    await expect(fs.access(path.join(dir, ".git"))).rejects.toBeTruthy();
  });

  it("errors clearly when no AgentProvider is resolved (Principle 8)", async () => {
    const cmd = new TestVerb();
    await expect(cmd.runTeach("x", makeCtx({ cwd: dir, agent: null }))).rejects.toThrow(
      /No AgentProvider resolved/i,
    );
  });
});
