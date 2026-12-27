/**
 * journal — the ordered, append-only teaching journal under `.ever/journal/` (§38.1; FR-016).
 *
 * Every teaching verb appends EXACTLY ONE ordered entry AFTER its diff lands. The journal is
 * "facts about how the site was taught … not code" (§38.1 line 2987) — reviewable repo data,
 * versioned like everything else. `0 replay` re-runs the entries in order over a new model/kit.
 *
 * INVARIANTS:
 *  - Append-only: entries are added at the tail; never reordered, edited, or deleted.
 *  - Written through the GitProvider data-plane (isomorphic-git default), never a shelled-out git.
 *    The committed artifact is `.ever/journal/<ordinal>-<slug>.json`.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { JournalEntry } from "./contracts.js";
import type { TeachingGitProvider } from "./git-bridge.js";

/** Pad an ordinal to the zero-padded filename prefix (the canonical replay order, D1). */
function pad(n: number): string {
  return String(n).padStart(4, "0");
}

/** Slugify an intent for the filename tail (human-readable; never load-bearing for order). */
function slug(intent: string): string {
  return (
    intent
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "entry"
  );
}

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

/**
 * The journal store. In the shipped flow the entry write routes through the resolved GitProvider so
 * each append is ITS OWN reviewable commit (FR-004 / D2): `git log --oneline .ever/journal/` shows one
 * commit per teaching, and the `.ever/journal/<ordinal>-<slug>.json` artifact never lands dirty in the
 * working tree. When no committer is supplied (a bare-store caller / a test) the entry is persisted to
 * disk and the commit step is skipped — the on-disk artifact is already the committed shape (additive).
 */
export class TeachingJournalStore {
  readonly dir: string;
  private readonly repoRoot: string;

  constructor(repoRoot: string) {
    this.repoRoot = repoRoot;
    this.dir = path.join(repoRoot, ".ever", "journal");
  }

  /** The repo-relative POSIX path of the entry file for `index`/`intent` (the committed artifact). */
  relPath(index: number, intent: string): string {
    return `.ever/journal/${pad(index)}-${slug(intent)}.json`;
  }

  /** Read every entry in strict ordinal order (the replay order). */
  async list(): Promise<JournalEntry[]> {
    let files: string[] = [];
    try {
      files = (await fs.readdir(this.dir)).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    const entries: JournalEntry[] = [];
    for (const f of files.sort()) {
      try {
        const raw = await fs.readFile(path.join(this.dir, f), "utf8");
        entries.push(JSON.parse(raw) as JournalEntry);
      } catch {
        /* skip an unreadable entry rather than corrupt the ordered read. */
      }
    }
    return entries.sort((a, b) => a.index - b.index);
  }

  /** The next ordinal = current tail + 1 (append-only). */
  async nextIndex(): Promise<number> {
    const entries = await this.list();
    return entries.length === 0 ? 0 : entries[entries.length - 1]!.index + 1;
  }

  /**
   * Append exactly one ordered entry. The `index` is assigned here (append-only tail); callers
   * pass everything else. Returns the persisted entry (with its assigned index).
   *
   * When `committer` is supplied (the shipped teaching path — the resolved `ctx.git`), the entry file
   * is written AND committed as ITS OWN reviewable Git artifact through the facts-only data-plane, so
   * `git log --oneline .ever/journal/` shows one commit per teaching (FR-004 / D2) and the file never
   * lands dirty in the working tree. The returned entry carries the REAL 40-char commit sha in
   * `journalCommit`. Without a committer (a bare-store caller / a test) it persists to disk only —
   * the on-disk artifact is already the committed shape (additive, no behavior change for that caller).
   */
  async append(
    entry: Omit<JournalEntry, "index">,
    committer?: TeachingGitProvider,
  ): Promise<JournalEntry> {
    const index = await this.nextIndex();
    const full: JournalEntry = { index, ...entry };
    const relPath = this.relPath(index, entry.intent);
    const body = JSON.stringify(full, null, 2) + "\n";

    if (committer !== undefined) {
      // Commit the entry as its OWN reviewable artifact through the facts-only data-plane (a
      // `.ever/journal/*.json` path is a FACT, never code). The data-plane writes the file as part of
      // the commit, so no separate fs.writeFile is needed — the working tree stays clean (FR-004).
      const { commit } = await committer.commitProjection(
        [{ path: relPath, text: body, append: false }],
        `journal: ${entry.verb} #${index}`,
        { name: entry.author ?? "ever", email: `${entry.author ?? "ever"}@ever-zero.local` },
      );
      return { ...full, journalCommit: commit };
    }

    // No committer ⇒ persist the committed shape to disk and leave the commit step to the caller.
    await ensureDir(this.dir);
    await fs.writeFile(path.join(this.repoRoot, relPath), body, "utf8");
    return full;
  }
}
