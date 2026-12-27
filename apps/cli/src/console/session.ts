/**
 * console/session — the durable, resumable console session + its store (§39, FR-015).
 *
 * The session holds the CONVERSATION (turns, mode, goal, allow-rules) — NOT facts. Teaching itself
 * is already in the repo (`.ever/journal/`, content, instructions) per Principle 1. The store
 * persists over unstorage in the shipped flow; here it is an in-memory + JSON-on-disk fallback so
 * resume/compaction have a concrete shape.
 *
 * `unstorage` is NOT a dependency of this package (verify: it is absent from node_modules), so the
 * Nitro/unstorage driver leg is honestly NOT wired here — the persistence is the Node-`fs`/JSON
 * driver the shipped flow's memory/FS unstorage driver mirrors. `save` writes atomically (temp +
 * rename) and `resume` reads straight from disk (bypassing the in-process cache) so a session ACTUALLY
 * round-trips across processes, not just within one.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type {
  AgenticConsoleSession,
  TranscriptEntry,
  PermissionMode,
  AllowRule,
} from "./contracts.js";

/** The default number of transcript entries {@link SessionStore.compact} keeps (the tail). */
export const DEFAULT_COMPACT_KEEP = 50;

/**
 * The marker that prefixes a compaction summary's `content`. {@link isCompactionSummary} detects it
 * so a second compaction folds an existing summary forward (never dropping it) and so `/why`·`/diff`
 * readers can recognise the preserved-provenance digest.
 */
export const COMPACTION_SUMMARY_MARKER = "[compacted]";

/** Create a fresh session for a repo root. */
export function newSession(repoRoot: string, branch = "main"): AgenticConsoleSession {
  return {
    id: `sess-${Date.now()}`,
    repo: { root: repoRoot, branch },
    mode: "prompt",
    transcript: [],
    goal: null,
    allowRules: [],
  };
}

/** Append a transcript entry (append-only, FR-003). Returns a new session value. */
export function appendTranscript(
  session: AgenticConsoleSession,
  entry: TranscriptEntry,
): AgenticConsoleSession {
  return { ...session, transcript: [...session.transcript, entry] };
}

/** Set the permission mode (the /mode operate command). Returns a new session value. */
export function setMode(session: AgenticConsoleSession, mode: PermissionMode): AgenticConsoleSession {
  return { ...session, mode };
}

/** Set (or clear, with `null`) the session goal (the /goal direct command). Immutable update. */
export function setGoal(
  session: AgenticConsoleSession,
  goal: string | null,
): AgenticConsoleSession {
  return { ...session, goal };
}

/**
 * Grant a standing allow-rule for this session's repo (FR-008). De-dupes by `(pattern, repoRoot)`
 * so granting the same rule twice does not grow the list. Returns a new session value.
 */
export function addAllowRule(
  session: AgenticConsoleSession,
  rule: AllowRule,
): AgenticConsoleSession {
  const already = session.allowRules.some(
    (r) => r.pattern === rule.pattern && r.repoRoot === rule.repoRoot,
  );
  if (already) return session;
  return { ...session, allowRules: [...session.allowRules, rule] };
}

// ─────────────────────────────────────────────────────────────────────────────
// Provenance-preserving compaction (§39, FR-015)
// ─────────────────────────────────────────────────────────────────────────────

/** Whether a transcript entry is a compaction summary this module produced. */
export function isCompactionSummary(entry: TranscriptEntry): boolean {
  return entry.role === "system" && entry.content.startsWith(COMPACTION_SUMMARY_MARKER);
}

/**
 * Whether a transcript entry carries the `/why`·`/diff` PROVENANCE a resume must keep answerable:
 *  - a `/why` lineage line (`why <url> — facts: … · skills: … · data: …`, the data@/model@/kit@ triple),
 *  - a `/diff` body (a unified-diff `--- a` / `+++ b` / `@@` hunk, or a reviewable RepoEdit path), or
 *  - an already-compacted summary (so a second compaction folds it forward, never drops it).
 *
 * This is the discriminator the naive last-N truncation lacked: it lets compaction salvage the
 * provenance out of the entries it is about to drop instead of erasing it.
 */
export function isProvenanceEntry(entry: TranscriptEntry): boolean {
  if (isCompactionSummary(entry)) return true;
  const c = entry.content;
  // `/why` provenance: the lineage line and/or the data/model/kit version triple.
  if (/\bwhy\b.*\bfacts:/i.test(c)) return true;
  if (/\bdata@.*\bmodel@.*\bkit@/i.test(c)) return true;
  // `/diff` provenance: a unified-diff body, a diff hunk header, or a reviewable edit path.
  if (/^---\s|\n---\s|^\+\+\+\s|\n\+\+\+\s|@@ /.test(c)) return true;
  if (/(?:^|[^\w/])(?:content\/|\.ever\/(?:instructions|journal))/.test(c)) return true;
  return false;
}

/**
 * Build the single `system` summary entry that PRESERVES the provenance of the entries compaction is
 * about to drop. The summary keeps every dropped provenance line verbatim (so `/why`·`/diff` still
 * answer) and notes the count of plain turns it folded.
 *
 * Returns `null` when the dropped span carries NO provenance — an all-plain span needs no preserved
 * digest, so compaction stays the historical lossless tail-trim (the tail is exactly `keep`). A
 * summary is added ONLY when there is real `/why`·`/diff` lineage that would otherwise be lost.
 *
 * Exported so a test (and the live console) can assert the summary's shape directly.
 */
export function summarizeForCompaction(dropped: ReadonlyArray<TranscriptEntry>): TranscriptEntry | null {
  if (dropped.length === 0) return null;
  const provenanceLines: string[] = [];
  let plainCount = 0;
  for (const entry of dropped) {
    if (isCompactionSummary(entry)) {
      // Fold a prior summary forward: re-emit its preserved lines (minus the marker header line) so
      // repeated compaction never loses earlier provenance.
      const body = entry.content.slice(COMPACTION_SUMMARY_MARKER.length).trimStart();
      for (const line of body.split("\n")) {
        if (line.length === 0) continue;
        if (line.startsWith("folded ")) continue; // the prior count line; re-derived below.
        provenanceLines.push(line);
      }
    } else if (isProvenanceEntry(entry)) {
      provenanceLines.push(`${entry.role}: ${entry.content}`);
    } else {
      plainCount += 1;
    }
  }
  // Stable de-dupe (an identical /why asked twice need only survive once).
  const seen = new Set<string>();
  const uniqueProvenance = provenanceLines.filter((l) => (seen.has(l) ? false : (seen.add(l), true)));
  // No provenance to keep ⇒ no summary: an all-plain span trims losslessly to the bare tail.
  if (uniqueProvenance.length === 0) return null;
  const at = dropped[dropped.length - 1]!.at;
  const turnId = dropped[0]!.turnId;
  const header =
    plainCount > 0
      ? `folded ${plainCount} earlier turn${plainCount === 1 ? "" : "s"}; provenance preserved:`
      : "provenance preserved:";
  const content = [COMPACTION_SUMMARY_MARKER + " " + header, ...uniqueProvenance].join("\n");
  return { turnId, role: "system", content, at };
}

/**
 * Compute the compacted transcript for a `keep`-sized tail WITHOUT touching disk — the pure core
 * {@link SessionStore.compact} persists. Older entries beyond the tail are summarized into ONE
 * leading `system` entry that preserves their `/why`·`/diff` provenance; the tail is kept verbatim.
 *
 * A non-positive/non-integer `keep` falls back to {@link DEFAULT_COMPACT_KEEP} so a misconfiguration
 * can never erase the whole transcript. When nothing is dropped, the transcript is returned as-is.
 */
export function compactTranscript(
  transcript: ReadonlyArray<TranscriptEntry>,
  keep: number = DEFAULT_COMPACT_KEEP,
): ReadonlyArray<TranscriptEntry> {
  const tailSize = Number.isInteger(keep) && keep > 0 ? keep : DEFAULT_COMPACT_KEEP;
  if (transcript.length <= tailSize) return transcript;
  const cut = transcript.length - tailSize;
  const dropped = transcript.slice(0, cut);
  const tail = transcript.slice(cut);
  const summary = summarizeForCompaction(dropped);
  return summary === null ? tail : [summary, ...tail];
}

/**
 * The session store: resume + compaction over a durable backend (FR-015).
 *
 * Backend: the local Node-`fs`/JSON driver the shipped flow's unstorage memory/FS driver mirrors
 * (`unstorage` itself is not a dependency here — see the module header). `save` writes atomically so
 * a crashed write never leaves a half file; `resume` reads from disk bypassing the in-process cache
 * so a NEW process picks up a session another process persisted (real cross-process resume). The
 * on-disk JSON layout is `<repoRoot>/.ever/sessions/<id>.json`.
 */
export class SessionStore {
  private readonly dir: string;
  private readonly mem = new Map<string, AgenticConsoleSession>();

  constructor(repoRoot: string) {
    this.dir = path.join(repoRoot, ".ever", "sessions");
  }

  /** The on-disk path a session id persists to (one JSON file per session). */
  private fileFor(sessionId: string): string {
    return path.join(this.dir, `${sessionId}.json`);
  }

  /**
   * Load a session — the in-process cache first (fast path within one process), then disk. Returns
   * `null` when the session does not exist (no file, never persisted).
   */
  async load(sessionId: string): Promise<AgenticConsoleSession | null> {
    const cached = this.mem.get(sessionId);
    if (cached) return cached;
    return this.resume(sessionId);
  }

  /**
   * RESUME a session ACROSS processes: read straight from disk, bypassing the in-process cache, and
   * re-seed the cache from what was persisted. This is the cross-process path — a fresh process that
   * never saw the session in memory reconstructs it from the durable JSON another process wrote.
   * Returns `null` (not a throw) when there is no persisted session for `sessionId`.
   */
  async resume(sessionId: string): Promise<AgenticConsoleSession | null> {
    let raw: string;
    try {
      raw = await fs.readFile(this.fileFor(sessionId), "utf8");
    } catch {
      return null;
    }
    const session = JSON.parse(raw) as AgenticConsoleSession;
    this.mem.set(session.id, session);
    return session;
  }

  /**
   * Persist a session durably (cache + disk). The disk write is ATOMIC — written to a temp file then
   * renamed over the target — so a process that crashes mid-write never corrupts the persisted
   * session another process resumes from.
   */
  async save(session: AgenticConsoleSession): Promise<void> {
    this.mem.set(session.id, session);
    await fs.mkdir(this.dir, { recursive: true });
    const target = this.fileFor(session.id);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    const body = JSON.stringify(session, null, 2) + "\n";
    await fs.writeFile(tmp, body, "utf8");
    try {
      await fs.rename(tmp, target);
    } catch (err) {
      // Best-effort cleanup of the temp file if the atomic rename failed, then re-raise.
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }

  /**
   * Compact long context on resume; /why and /diff MUST still answer afterward. Keeps the last
   * `keep` transcript entries (default {@link DEFAULT_COMPACT_KEEP}) verbatim and SUMMARIZES the
   * older turns into ONE leading `system` entry that PRESERVES their `/why`·`/diff` provenance — so
   * compaction trims context WITHOUT dropping the lineage `/why` and `/diff` read (FR-015). A
   * non-positive `keep` is treated as the default so compaction can never erase the whole transcript.
   *
   * The append-only invariant holds: we replace the in-session transcript with a compacted view
   * (summary + tail), never editing prior committed teaching (that lives in the repo). Repeated
   * compaction folds an existing summary forward, so provenance survives any number of passes.
   */
  async compact(sessionId: string, keep: number = DEFAULT_COMPACT_KEEP): Promise<void> {
    const session = await this.load(sessionId);
    if (session === null) return;
    const compacted = compactTranscript(session.transcript, keep);
    if (compacted === session.transcript) return; // nothing dropped — no rewrite.
    await this.save({ ...session, transcript: compacted });
  }
}
