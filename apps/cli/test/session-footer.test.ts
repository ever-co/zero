/**
 * Console session helpers + footer state + the tool-host gate (§39, FR-003/-013/-014, NFR-006).
 *
 * Sessions are immutable-update values holding the CONVERSATION, not facts. The footer reflects
 * the routed model (never a hard-wired vendor). The tool host enforces the permission gate so a
 * contributed write tool can NOT bypass the mode.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { newSession, appendTranscript, setMode, SessionStore } from "../src/console/session.js";
import { initialFooter, withPreviewUrl } from "../src/console/footer-state.js";
import { ToolHost } from "../src/console/tool-host.js";
import type { ConsoleTool, ToolContext, TranscriptEntry } from "../src/console/contracts.js";
import { makeTmpDir, rmTmpDir } from "./fakes.js";

describe("session value helpers (immutable updates)", () => {
  it("newSession starts in prompt mode with an empty transcript and no goal", () => {
    const s = newSession("/repo", "feature-x");
    expect(s.mode).toBe("prompt");
    expect(s.transcript).toEqual([]);
    expect(s.goal).toBeNull();
    expect(s.repo).toEqual({ root: "/repo", branch: "feature-x" });
  });

  it("defaults the branch to main", () => {
    expect(newSession("/repo").repo.branch).toBe("main");
  });

  it("appendTranscript returns a NEW session and does not mutate the original", () => {
    const s0 = newSession("/repo");
    const entry: TranscriptEntry = { turnId: "t1", role: "user", content: "hi", at: "2026-01-01T00:00:00Z" };
    const s1 = appendTranscript(s0, entry);
    expect(s0.transcript).toHaveLength(0);
    expect(s1.transcript).toEqual([entry]);
    expect(s1).not.toBe(s0);
  });

  it("setMode flips the permission mode without mutating the original", () => {
    const s0 = newSession("/repo");
    const s1 = setMode(s0, "accept-edits");
    expect(s0.mode).toBe("prompt");
    expect(s1.mode).toBe("accept-edits");
  });
});

describe("SessionStore — resume + compaction (FR-015)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("returns null for an unknown session id", async () => {
    const store = new SessionStore(dir);
    await expect(store.load("nope")).resolves.toBeNull();
  });

  it("saves and reloads a session (round-trip through the on-disk layout)", async () => {
    const store = new SessionStore(dir);
    const s = newSession(dir, "main");
    await store.save(s);
    // a fresh store (cold cache) must read it back from disk.
    const cold = new SessionStore(dir);
    const loaded = await cold.load(s.id);
    expect(loaded?.id).toBe(s.id);
  });

  it("compact trims the transcript to the last 50 entries, preserving order", async () => {
    const store = new SessionStore(dir);
    let s = newSession(dir, "main");
    for (let i = 0; i < 60; i++) {
      s = appendTranscript(s, { turnId: `t${i}`, role: "user", content: `m${i}`, at: "2026-01-01T00:00:00Z" });
    }
    await store.save(s);
    await store.compact(s.id);
    const after = await store.load(s.id);
    expect(after!.transcript).toHaveLength(50);
    expect(after!.transcript[0]!.content).toBe("m10");
    expect(after!.transcript.at(-1)!.content).toBe("m59");
  });
});

describe("footer state (FR-013/-014, NFR-007)", () => {
  it("initialFooter starts with a resolving model and null URLs", () => {
    const f = initialFooter("main", "prompt");
    expect(f.model).toBe("resolving…");
    expect(f.previewUrl).toBeNull();
    expect(f.deployedUrl).toBeNull();
    expect(f.tokens).toBe(0);
    expect(f.costUsd).toBe(0);
  });

  it("withPreviewUrl sets the preview URL immutably", () => {
    const f0 = initialFooter("main", "prompt");
    const f1 = withPreviewUrl(f0, "http://localhost:3000");
    expect(f0.previewUrl).toBeNull();
    expect(f1.previewUrl).toBe("http://localhost:3000");
  });
});

describe("ToolHost.guard — a contributed tool cannot bypass the mode (NFR-006)", () => {
  function tool(kind: ConsoleTool["kind"]): ConsoleTool {
    return {
      name: `t-${kind}`,
      source: "plugin",
      kind,
      capabilities: [],
      inputSchema: {},
      async invoke() {
        return {};
      },
    };
  }

  it("mount + toolset round-trip", () => {
    const host = new ToolHost();
    host.mount(tool("read"));
    expect(host.toolset().map((t) => t.name)).toEqual(["t-read"]);
  });

  it("DENIES an edit tool in read-only mode", async () => {
    const host = new ToolHost();
    const ctx: ToolContext = { sessionId: "s", mode: "read-only", repoRoot: "/r" };
    const result = await host.guard(tool("edit"), ctx)({});
    expect(result).toEqual({ ok: false, reason: "denied" });
  });

  it("ALLOWS an edit tool in accept-edits mode", async () => {
    const host = new ToolHost();
    const ctx: ToolContext = { sessionId: "s", mode: "accept-edits", repoRoot: "/r" };
    const result = await host.guard(tool("edit"), ctx)({});
    expect(result.ok).toBe(true);
  });

  it("ALWAYS allows a read tool, even in read-only mode", async () => {
    const host = new ToolHost();
    const ctx: ToolContext = { sessionId: "s", mode: "read-only", repoRoot: "/r" };
    const result = await host.guard(tool("read"), ctx)({});
    expect(result.ok).toBe(true);
  });
});
