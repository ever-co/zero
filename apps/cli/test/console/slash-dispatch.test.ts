/**
 * Slash `run` handlers are WIRED to their real path (re-audit #3/#8): a built-in `run` no longer
 * returns a "pending wiring (TODO)" placeholder — it DISPATCHES to the live execution seam the
 * `ConsoleContext.dispatch` carries. teach/direct/operate slashes drive a REAL agent turn; inspect
 * slashes return a REAL read of the live session/provenance/usage state. `runSlash` parses a raw line
 * and dispatches it to the resolved command's `run` — the single path the live console uses so a
 * parsed slash ACTUALLY executes (it no longer only parses and drops the result).
 *
 * These tests assert REAL behavior with a creds-free in-test SlashDispatch (no agent, no network):
 *   - a teach/direct/operate slash drives `dispatch.runTurn` (the real agent-turn seam);
 *   - an inspect slash returns a real read (provenance / pending edits / usage) — not a TODO string;
 *   - `runSlash` rejects a malformed/unknown line with guidance (never a free-text fall-through).
 */

import { describe, expect, it } from "vitest";
import { createSlashRegistry, runSlash } from "../../src/console/slash-registry.js";
import type {
  ConsoleContext,
  SlashDispatch,
  Turn,
  UserInput,
  RepoEdit,
  TranscriptEntry,
} from "../../src/console/contracts.js";

/** A creds-free dispatch that RECORDS every real-path call so a test can assert the slash executed. */
function recordingDispatch(over: Partial<SlashDispatch> = {}): {
  dispatch: SlashDispatch;
  turns: UserInput[];
} {
  const turns: UserInput[] = [];
  const edits: RepoEdit[] = over.pendingEdits?.() ? [...over.pendingEdits()] : [];
  const dispatch: SlashDispatch = {
    async runTurn(input: UserInput): Promise<Turn> {
      turns.push(input);
      const now = new Date().toISOString();
      return {
        id: `turn-${turns.length}`,
        sessionId: "s1",
        prompt: input,
        edits: [],
        status: "applied",
        startedAt: now,
        endedAt: now,
      };
    },
    help: () => "teach:\n  /fact — x",
    transcript: (): readonly TranscriptEntry[] => [],
    pendingEdits: () => edits,
    ...over,
  };
  return { dispatch, turns };
}

function ctxWith(dispatch?: SlashDispatch): ConsoleContext {
  return { sessionId: "s1", mode: "prompt", repoRoot: "/r", ...(dispatch ? { dispatch } : {}) };
}

describe("built-in slash run — wired to the real agent-turn path (teach/direct/operate)", () => {
  it("a teach slash (/fact) run DRIVES a real turn through dispatch.runTurn", async () => {
    const reg = createSlashRegistry();
    const { dispatch, turns } = recordingDispatch();
    const res = await reg.resolve("fact")!.run("SF headcount is 200", ctxWith(dispatch));
    // The run drove the REAL turn seam (not an empty-edit placeholder Turn).
    expect(turns).toHaveLength(1);
    expect(turns[0]).toEqual({ kind: "slash", name: "fact", args: "SF headcount is 200" });
    expect("status" in res && res.status).toBe("applied");
  });

  it("an operate slash (/deploy) run DRIVES a real turn through dispatch.runTurn", async () => {
    const reg = createSlashRegistry();
    const { dispatch, turns } = recordingDispatch();
    await reg.resolve("deploy")!.run("--prod", ctxWith(dispatch));
    expect(turns).toEqual([{ kind: "slash", name: "deploy", args: "--prod" }]);
  });

  it("with NO dispatch wired a teach slash degrades to a side-effect-free Turn (no placeholder TODO)", async () => {
    const reg = createSlashRegistry();
    const res = await reg.resolve("fact")!.run("x", ctxWith());
    expect("status" in res).toBe(true);
    if ("status" in res) {
      expect(res.prompt).toEqual({ kind: "slash", name: "fact", args: "x" });
      expect(res.edits).toEqual([]);
    }
    // The honest fallback carries NO "pending wiring (TODO)" text anywhere.
    expect(JSON.stringify(res)).not.toMatch(/pending wiring|TODO/i);
  });
});

describe("built-in inspect slash run — REAL reads (no TODO placeholder)", () => {
  it("/why <url> resolves REAL provenance through dispatch.provenance", async () => {
    const reg = createSlashRegistry();
    const calls: string[] = [];
    const { dispatch } = recordingDispatch({
      provenance: async (url: string) => {
        calls.push(url);
        return `why ${url} — facts: a, b · skills: (none)`;
      },
    });
    const res = await reg.resolve("why")!.run("https://x/pricing", ctxWith(dispatch));
    expect(calls).toEqual(["https://x/pricing"]);
    expect("kind" in res && res.kind).toBe("why");
    if ("kind" in res) expect(res.text).toMatch(/facts: a, b/);
  });

  it("/diff renders the session's REAL pending edits (read-only)", async () => {
    const reg = createSlashRegistry();
    const edit: RepoEdit = { path: "content/home.md", target: "content", diff: "+ warmer copy" };
    const { dispatch } = recordingDispatch({ pendingEdits: () => [edit] });
    const res = await reg.resolve("diff")!.run("", ctxWith(dispatch));
    expect("kind" in res && res.kind).toBe("diff");
    if ("kind" in res) {
      expect(res.text).toMatch(/content\/home\.md/);
      expect(res.text).toMatch(/\+ warmer copy/);
    }
  });

  it("/undo reports the edits it WOULD revert (real session state), not a TODO", async () => {
    const reg = createSlashRegistry();
    const edit: RepoEdit = { path: "content/about.md", target: "content", diff: "- stale" };
    const { dispatch } = recordingDispatch({ pendingEdits: () => [edit] });
    const res = await reg.resolve("undo")!.run("", ctxWith(dispatch));
    if ("kind" in res) {
      expect(res.text).toMatch(/would be reverted/);
      expect(res.text).toMatch(/content\/about\.md/);
      expect(res.text).not.toMatch(/pending wiring|TODO/i);
    }
  });

  it("/diff with no pending edits reports an HONEST empty (not a stub)", async () => {
    const reg = createSlashRegistry();
    const { dispatch } = recordingDispatch({ pendingEdits: () => [] });
    const res = await reg.resolve("diff")!.run("", ctxWith(dispatch));
    if ("kind" in res) {
      expect(res.text).toMatch(/no pending edits/);
      expect(res.text).not.toMatch(/pending wiring|TODO/i);
    }
  });

  it("/usage reports the running turn's REAL token/cost through dispatch.usage", async () => {
    const reg = createSlashRegistry();
    const { dispatch } = recordingDispatch({ usage: () => ({ tokens: 1234, costUsd: 0.0567 }) });
    const res = await reg.resolve("usage")!.run("", ctxWith(dispatch));
    expect("kind" in res && res.kind).toBe("cost");
    if ("kind" in res) {
      expect(res.text).toMatch(/1234 tokens/);
      expect(res.text).toMatch(/\$0\.0567/);
    }
  });

  it("NO inspect run returns the old 'pending wiring (TODO)' placeholder anymore", async () => {
    const reg = createSlashRegistry();
    for (const name of ["why", "sources", "diff", "undo", "review", "eval", "usage"]) {
      const res = await reg.resolve(name)!.run("", ctxWith());
      expect(JSON.stringify(res), `/${name} still emits a TODO placeholder`).not.toMatch(
        /pending wiring|TODO/i,
      );
    }
  });
});

describe("runSlash — parse + DISPATCH to the resolved command's run (single live-console path)", () => {
  it("dispatches a teach slash line to its run handler (it executes, not just parses)", async () => {
    const reg = createSlashRegistry();
    const { dispatch, turns } = recordingDispatch();
    const out = await runSlash(reg, "/fact SF headcount is 200", ctxWith(dispatch));
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.name).toBe("fact");
      expect("status" in out.result).toBe(true);
    }
    // The dispatch reached the real turn seam — the line did not merely parse.
    expect(turns).toHaveLength(1);
  });

  it("dispatches an inspect slash line to its run handler and returns the real read", async () => {
    const reg = createSlashRegistry();
    const { dispatch } = recordingDispatch({ usage: () => ({ tokens: 7, costUsd: 0.01 }) });
    const out = await runSlash(reg, "/usage", ctxWith(dispatch));
    expect(out.ok).toBe(true);
    if (out.ok && "kind" in out.result) {
      expect(out.result.kind).toBe("cost");
      expect(out.result.text).toMatch(/7 tokens/);
    }
  });

  it("a malformed line is rejected WITH GUIDANCE — never a free-text fall-through", async () => {
    const reg = createSlashRegistry();
    const out = await runSlash(reg, "just a sentence", ctxWith());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/must start with '\/'/);
  });

  it("an unknown command is rejected with a /help hint", async () => {
    const reg = createSlashRegistry();
    const out = await runSlash(reg, "/definitely-not-real do stuff", ctxWith());
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/unknown command \/definitely-not-real/);
  });
});
