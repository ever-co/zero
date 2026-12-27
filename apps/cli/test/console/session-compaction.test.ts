/**
 * REAL behavior for the durable, resumable console session (§39, FR-015):
 *
 *  1. PROVENANCE-PRESERVING COMPACTION — compaction trims the older turns but the `/why` lineage and
 *     the `/diff` body survive in a leading summary entry, so `/why`·`/diff` still answer afterward.
 *     A second compaction pass folds that summary forward (provenance survives repeated compaction).
 *     An all-plain span still trims losslessly to the bare tail (no spurious summary).
 *
 *  2. CROSS-PROCESS RESUME — a session persisted by one SessionStore round-trips through disk and is
 *     reconstructed by a DIFFERENT store instance with a cold cache (the new-process path), including
 *     after compaction. `save` is atomic; `resume` reads straight from disk bypassing the cache.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  newSession,
  appendTranscript,
  SessionStore,
  DEFAULT_COMPACT_KEEP,
  COMPACTION_SUMMARY_MARKER,
  compactTranscript,
  summarizeForCompaction,
  isCompactionSummary,
  isProvenanceEntry,
} from "../../src/console/session.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";
import type { AgenticConsoleSession, TranscriptEntry } from "../../src/console/contracts.js";

const AT = "2026-01-01T00:00:00Z";

/** A `/why` lineage entry — the real shape the live console's provenance reader renders. */
function whyEntry(i: number): TranscriptEntry {
  return {
    turnId: `why${i}`,
    role: "system",
    content: `why /home — facts: brand=Acme · skills: copywrite · data: cms · data@v${i} model@m1 kit@k1`,
    at: AT,
  };
}

/** A `/diff` body entry — a reviewable RepoEdit unified diff (content target, never code). */
function diffEntry(i: number): TranscriptEntry {
  return {
    turnId: `diff${i}`,
    role: "system",
    content: `--- a/content/home.md\n+++ b/content/home.md\n@@ -1 +1 @@\n-old ${i}\n+new ${i}`,
    at: AT,
  };
}

/** A plain user/agent turn that carries no provenance. */
function plainEntry(i: number): TranscriptEntry {
  return { turnId: `t${i}`, role: i % 2 === 0 ? "user" : "agent", content: `chatter ${i}`, at: AT };
}

describe("provenance discriminator (isProvenanceEntry)", () => {
  it("flags /why lineage, /diff bodies, edit paths, and prior summaries — not plain chatter", () => {
    expect(isProvenanceEntry(whyEntry(1))).toBe(true);
    expect(isProvenanceEntry(diffEntry(1))).toBe(true);
    expect(
      isProvenanceEntry({ turnId: "e", role: "system", content: "edited .ever/instructions.md", at: AT }),
    ).toBe(true);
    expect(isProvenanceEntry(plainEntry(2))).toBe(false);
  });
});

describe("summarizeForCompaction — preserves /why·/diff, drops nothing load-bearing", () => {
  it("returns null for an all-plain span (lossless tail-trim, no spurious summary)", () => {
    const dropped = [plainEntry(0), plainEntry(1), plainEntry(2)];
    expect(summarizeForCompaction(dropped)).toBeNull();
  });

  it("folds plain turns but keeps every provenance line verbatim", () => {
    const dropped = [plainEntry(0), whyEntry(1), plainEntry(2), diffEntry(3)];
    const summary = summarizeForCompaction(dropped)!;
    expect(summary).not.toBeNull();
    expect(isCompactionSummary(summary)).toBe(true);
    expect(summary.content).toContain("folded 2 earlier turns");
    // The /why lineage triple survived.
    expect(summary.content).toContain("data@v1 model@m1 kit@k1");
    // The /diff hunk survived.
    expect(summary.content).toContain("+++ b/content/home.md");
    expect(summary.content).toContain("+new 3");
  });

  it("de-dupes an identical /why asked twice", () => {
    const summary = summarizeForCompaction([whyEntry(1), whyEntry(1)])!;
    const occurrences = summary.content.split("data@v1 model@m1 kit@k1").length - 1;
    expect(occurrences).toBe(1);
  });
});

describe("compactTranscript — leading summary + verbatim tail", () => {
  it("keeps exactly `keep` plain entries with NO summary when nothing has provenance", () => {
    const transcript = Array.from({ length: 30 }, (_, i) => plainEntry(i));
    const out = compactTranscript(transcript, 10);
    expect(out).toHaveLength(10); // lossless tail-trim, no summary prepended.
    expect(out[0]!.content).toBe("chatter 20");
    expect(out.some(isCompactionSummary)).toBe(false);
  });

  it("preserves dropped /why·/diff provenance in a leading summary", () => {
    // Provenance lives in the OLD (dropped) span; recent tail is plain.
    const transcript: TranscriptEntry[] = [
      whyEntry(1),
      diffEntry(2),
      ...Array.from({ length: 12 }, (_, i) => plainEntry(i)),
    ];
    const out = compactTranscript(transcript, 5);
    expect(out).toHaveLength(6); // 1 summary + 5 tail.
    expect(isCompactionSummary(out[0]!)).toBe(true);
    expect(out[0]!.content).toContain("data@v1 model@m1 kit@k1"); // /why survived.
    expect(out[0]!.content).toContain("@@ -1 +1 @@"); // /diff survived.
    // The tail is the verbatim recent turns.
    expect(out[out.length - 1]!.content).toBe("chatter 11");
  });

  it("returns the transcript unchanged when nothing is dropped", () => {
    const transcript = [whyEntry(1), plainEntry(0)];
    expect(compactTranscript(transcript, 50)).toBe(transcript);
  });

  it("a second compaction folds the prior summary forward (provenance survives repeated passes)", () => {
    const transcript: TranscriptEntry[] = [
      whyEntry(1),
      ...Array.from({ length: 12 }, (_, i) => plainEntry(i)),
    ];
    const once = compactTranscript(transcript, 5);
    expect(once[0]!.content).toContain("data@v1 model@m1 kit@k1");
    // Append more plain turns, then compact again with a tighter keep so the summary is in the dropped span.
    const grown = [...once, ...Array.from({ length: 8 }, (_, i) => plainEntry(100 + i))];
    const twice = compactTranscript(grown, 5);
    expect(isCompactionSummary(twice[0]!)).toBe(true);
    expect(twice[0]!.content).toContain("data@v1 model@m1 kit@k1"); // still answerable after 2 passes.
  });
});

describe("SessionStore — provenance-preserving compaction over disk", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  async function seedWithProvenance(store: SessionStore): Promise<AgenticConsoleSession> {
    let s = newSession(dir, "main");
    s = appendTranscript(s, whyEntry(1)); // the /why a later resume must still answer.
    s = appendTranscript(s, diffEntry(2)); // the /diff a later resume must still show.
    for (let i = 0; i < 12; i++) s = appendTranscript(s, plainEntry(i));
    await store.save(s);
    return s;
  }

  it("compact() trims context but /why·/diff provenance still answers from disk", async () => {
    const store = new SessionStore(dir);
    const s = await seedWithProvenance(store);
    await store.compact(s.id, 5);
    const after = await store.load(s.id);
    expect(after!.transcript.length).toBe(6); // 1 summary + 5 tail (the two provenance entries folded).
    const summary = after!.transcript[0]!;
    expect(isCompactionSummary(summary)).toBe(true);
    expect(summary.content).toContain("data@v1 model@m1 kit@k1");
    expect(summary.content).toContain("content/home.md");
  });
});

describe("SessionStore — cross-process resume (round-trips through disk)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("a DIFFERENT store instance (cold cache) resumes a session another instance persisted", async () => {
    // "Process A": persist a session with provenance + goal + an allow-rule, then compact it.
    const storeA = new SessionStore(dir);
    let s = newSession(dir, "main");
    s = { ...s, goal: "freshen the homepage" };
    s = appendTranscript(s, whyEntry(7));
    for (let i = 0; i < 8; i++) s = appendTranscript(s, plainEntry(i));
    await storeA.save(s);
    await storeA.compact(s.id, 4);

    // "Process B": a fresh store with an empty in-memory cache — the real cross-process path.
    const storeB = new SessionStore(dir);
    const resumed = await storeB.resume(s.id);
    expect(resumed).not.toBeNull();
    expect(resumed!.id).toBe(s.id);
    expect(resumed!.goal).toBe("freshen the homepage"); // conversation state round-tripped.
    expect(resumed!.repo.branch).toBe("main");
    // The compacted transcript (summary + tail) is what landed on disk and is read back.
    expect(isCompactionSummary(resumed!.transcript[0]!)).toBe(true);
    expect(resumed!.transcript[0]!.content).toContain(COMPACTION_SUMMARY_MARKER);
    expect(resumed!.transcript[0]!.content).toContain("data@v7"); // /why survived the round-trip.
  });

  it("resume() returns null for a session that was never persisted", async () => {
    const store = new SessionStore(dir);
    expect(await store.resume("sess-does-not-exist")).toBeNull();
  });

  it("save() is atomic — no stray .tmp file is left behind, and the JSON is valid", async () => {
    const store = new SessionStore(dir);
    const s = newSession(dir, "main");
    await store.save(s);
    const sessionsDir = path.join(dir, ".ever", "sessions");
    const files = await fs.readdir(sessionsDir);
    expect(files).toContain(`${s.id}.json`);
    expect(files.some((f) => f.endsWith(".tmp"))).toBe(false);
    const raw = await fs.readFile(path.join(sessionsDir, `${s.id}.json`), "utf8");
    expect(() => JSON.parse(raw)).not.toThrow();
  });

  it("DEFAULT_COMPACT_KEEP remains 50 (the historical default is unchanged)", () => {
    expect(DEFAULT_COMPACT_KEEP).toBe(50);
  });
});
