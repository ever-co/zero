/**
 * TeachingJournalStore — the ordered, append-only teaching journal (§38.1; FR-016; data-model §4).
 *
 * Acceptance scenario 5: "every teaching verb appends … in order, to the teaching journal under
 * `.ever/journal/`". Real FS in a tmp dir; the GitProvider commit step is out of scope here.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import * as nodeFs from "node:fs";
import * as git from "isomorphic-git";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TeachingJournalStore } from "../src/journal.js";
import { LocalGitProvider } from "../src/git-bridge.js";
import { makeTmpDir, rmTmpDir } from "./fakes.js";

describe("TeachingJournalStore — append-only, ordered (FR-016)", () => {
  let dir: string;
  let store: TeachingJournalStore;
  beforeEach(async () => {
    dir = await makeTmpDir();
    store = new TeachingJournalStore(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("targets `.ever/journal/` under the repo root", () => {
    expect(store.dir).toBe(path.join(dir, ".ever", "journal"));
  });

  it("returns [] and nextIndex 0 for an empty/absent journal", async () => {
    await expect(store.list()).resolves.toEqual([]);
    await expect(store.nextIndex()).resolves.toBe(0);
  });

  it("assigns 0-based, monotonically increasing indices on append", async () => {
    const a = await store.append({ verb: "fact", intent: "SF headcount is 200", at: "2026-01-01T00:00:00Z" });
    const b = await store.append({ verb: "correct", intent: "we no longer ship to CA", at: "2026-01-02T00:00:00Z" });
    expect(a.index).toBe(0);
    expect(b.index).toBe(1);
    await expect(store.nextIndex()).resolves.toBe(2);
  });

  it("persists one JSON artifact per entry, ordinal-prefixed and slugged", async () => {
    await store.append({ verb: "fact", intent: "Hello, World!", at: "2026-01-01T00:00:00Z" });
    const files = await fs.readdir(store.dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toBe("0000-hello-world.json");
  });

  it("lists entries in strict ordinal order (the replay order, FR-020)", async () => {
    for (let i = 0; i < 12; i++) {
      await store.append({ verb: "fact", intent: `fact number ${i}`, at: "2026-01-01T00:00:00Z" });
    }
    const entries = await store.list();
    expect(entries.map((e) => e.index)).toEqual([...Array(12).keys()]);
    // zero-padding keeps lexical sort == numeric sort even past index 9.
    const files = (await fs.readdir(store.dir)).sort();
    expect(files[10]).toMatch(/^0010-/);
  });

  it("round-trips the full entry payload (provenance fields preserved)", async () => {
    const written = await store.append({
      verb: "goal",
      intent: "improve the pricing page",
      at: "2026-01-01T00:00:00Z",
      commit: "deadbeef",
      author: "jane@example.com",
      sideEffecting: false,
    });
    const [read] = await store.list();
    expect(read).toEqual(written);
    expect(read!.commit).toBe("deadbeef");
    expect(read!.author).toBe("jane@example.com");
  });

  it("falls back to `entry` for an intent with no slug-able characters", async () => {
    await store.append({ verb: "fact", intent: "!!!", at: "2026-01-01T00:00:00Z" });
    const files = await fs.readdir(store.dir);
    expect(files[0]).toBe("0000-entry.json");
  });
});

/**
 * FR-004 / D2 — the journal ENTRY FILE is committed as its OWN reviewable Git artifact. THE GAP: the
 * entry file was written disk-only (fs.writeFile) and never committed, so `git log .ever/journal/`
 * showed nothing and the file sat dirty. These tests drive `append(entry, committer)` over the REAL
 * `LocalGitProvider` (isomorphic-git) and assert one journal commit per teaching + a clean tree.
 */
describe("journal entry is committed as its own Git artifact (FR-004 / D2)", () => {
  let dir: string;
  let store: TeachingJournalStore;
  beforeEach(async () => {
    dir = await makeTmpDir();
    store = new TeachingJournalStore(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  /** The commit shas on HEAD's history (the quickstart `git log .ever/journal/` walks these). */
  async function allCommits(): Promise<string[]> {
    const log = await git.log({ fs: nodeFs, dir });
    return log.map((c) => c.oid);
  }

  it("commits the entry file through the resolved GitProvider — one commit per teaching, clean tree", async () => {
    const committer = new LocalGitProvider(dir);
    const first = await store.append(
      { verb: "fact", intent: "SF headcount is 200", at: "2026-01-01T00:00:00Z", author: "jane" },
      committer,
    );
    // The returned entry carries the REAL 40-char commit sha of the entry file's OWN commit.
    expect(first.journalCommit).toMatch(/^[0-9a-f]{40}$/);

    const second = await store.append(
      { verb: "correct", intent: "we no longer ship to CA", at: "2026-01-02T00:00:00Z", author: "jane" },
      committer,
    );
    expect(second.journalCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(second.journalCommit).not.toBe(first.journalCommit);

    // Two teachings ⇒ two journal commits (one per teaching, FR-004).
    const shas = await allCommits();
    expect(shas).toContain(first.journalCommit);
    expect(shas).toContain(second.journalCommit);
    expect(shas).toHaveLength(2);

    // The entry FILE is committed, not dirty in the working tree: git status shows nothing under journal.
    const status = await git.statusMatrix({ fs: nodeFs, dir, filter: (f) => f.startsWith(".ever/journal/") });
    // Every journal file is HEAD=1, WORKDIR=1, STAGE=1 (committed + unmodified) — no dirty entry.
    for (const [, head, workdir, stage] of status) {
      expect([head, workdir, stage]).toEqual([1, 1, 1]);
    }
    expect(status.length).toBe(2); // exactly the two entry files, both clean.
  });

  it("without a committer the entry is disk-only (additive — unchanged for a bare-store caller)", async () => {
    const entry = await store.append({ verb: "fact", intent: "disk only", at: "2026-01-01T00:00:00Z" });
    expect(entry.journalCommit).toBeUndefined();
    const files = await fs.readdir(store.dir);
    expect(files).toHaveLength(1);
  });
});
