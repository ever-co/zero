/**
 * Native session persistence (§16b, 035 FR-005, 059 FR-001).
 * A conditional write reserves one delivery before inference. A crash leaves that
 * reservation visible to the next host, which must never silently repeat the call.
 */

import { openSync, closeSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { ConversationFile, ConversationFileInfo, InteractionAnswer } from "@ever-zero/core";
import type { StoredInteraction } from "./interactions.js";

export interface NativeTurn {
  readonly receipt: string;
  readonly status: "running" | "awaiting-input" | "completed" | "cancelled" | "failed";
  readonly message: string;
  readonly text?: string;
}

export interface StoredTurn extends NativeTurn {
  /** Replaceable display data, only on the active generation. */
  readonly progress?: { readonly preview?: string; readonly toolCalls: number };
  readonly keyHash?: string;
  /** Present only on repeatable, private text turns. */
  readonly steering?: import("./steering.js").SteeringRecord;
  readonly files?: readonly ConversationFileInfo[];
  readonly fileHash?: string;
  /** Present only while awaiting an interaction. Omitted from history. */
  readonly inputFiles?: readonly string[];
  readonly forgotten?: boolean;
  readonly pending?: StoredInteraction;
  readonly answerHash?: string;
}

export interface SessionRecord {
  /** Storage encoding, independent of the optimistic concurrency counter. */
  readonly format?: 1;
  readonly version: number;
  readonly expiresAt: number;
  readonly ended: boolean;
  readonly turns: readonly StoredTurn[];
}

/** Optional on-disk binding rules for a journal shared with another host. */
export interface SessionFingerprints {
  address(scope: import("./sessions.js").NativeSessionScope, id: string): string;
  evidence(files: readonly ConversationFile[]): string;
  answer(answer: InteractionAnswer): string;
  progress(address: string, receipt: string): string;
  unkeyed(): string;
}

/** compareAndSet must insert only on version 0 and otherwise match the exact prior version. */
export interface NativeSessionStore {
  readonly durable: boolean;
  readonly fingerprints?: SessionFingerprints;
  /** Validate any narrower encoding limits before the runtime admits a turn. */
  readonly limits?: Readonly<{ maxTurns: number; maxMessageBytes: number; maxReplyBytes: number }>;
  load(scope: string, id: string): SessionRecord | undefined;
  compareAndSet(scope: string, id: string, expected: number, next: SessionRecord): boolean;
  close(): void;
}

export function memorySessionStore(): NativeSessionStore {
  const rows = new Map<string, SessionRecord>();
  let closed = false;
  function key(scope: string, id: string): string {
    if (closed) throw new Error("Session store is closed");
    return JSON.stringify([scope, id]);
  }
  return {
    durable: false,
    load(scope, id) { return structuredClone(rows.get(key(scope, id))); },
    compareAndSet(scope, id, expected, next) {
      const row = key(scope, id);
      if ((rows.get(row)?.version ?? 0) !== expected) return false;
      rows.set(row, structuredClone(next));
      return true;
    },
    close() {
      closed = true;
      rows.clear();
    },
  };
}

export interface SqliteSessionStore extends NativeSessionStore {
  /** Copy the entire database to a new private file after draining all writers. */
  snapshot(destination: string): void;
}

export function snapshotWriter(
  db: import("node:sqlite").DatabaseSync, table: string, DatabaseSync: typeof import("node:sqlite").DatabaseSync,
) {
  return (destination: string): void => {
    if (!db.isOpen || !isAbsolute(destination) || destination.includes("\0")) {
      throw new Error("Expected an absolute snapshot path and open database");
    }
    // Reserve a new owner-only file. The parent must be controlled by the host.
    closeSync(openSync(destination, "wx", 0o600));
    db.prepare("VACUUM INTO ?").run(destination);
    const copy = new DatabaseSync(destination, { readOnly: true });
    try {
      if (copy.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" ||
          !copy.prepare("SELECT 1 FROM sqlite_schema WHERE name=?").get(table)) {
        throw new Error("Session snapshot is incomplete");
      }
    } finally { copy.close(); }
  };
}

/** A trusted host opens the database outside the facts tree and owns its lifetime. */
export async function sqliteSessionStore(filename: string): Promise<SqliteSessionStore> {
  if (!filename.trim()) throw new Error("Expected a SQLite filename");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(filename);
  try {
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS ever_zero_sessions (
      scope TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL,
      PRIMARY KEY (scope, id)
    ) STRICT, WITHOUT ROWID`);
    const get = db.prepare("SELECT version, record FROM ever_zero_sessions WHERE scope = ? AND id = ?");
    const insert = db.prepare(`INSERT INTO ever_zero_sessions (scope, id, version, record)
      VALUES (?, ?, ?, ?) ON CONFLICT(scope, id) DO NOTHING`);
    const replace = db.prepare(`UPDATE ever_zero_sessions SET version = ?, record = ?
      WHERE scope = ? AND id = ? AND version = ?`);
    return {
      durable: filename !== ":memory:",
      snapshot: snapshotWriter(db, "ever_zero_sessions", DatabaseSync),
      load(scope, id) {
        const row = get.get(scope, id);
        if (!row) return undefined;
        const data = JSON.parse(String(row.record)) as SessionRecord;
        if (!data || (data.format !== undefined && data.format !== 1) ||
            row.version !== data.version || !Number.isSafeInteger(data.expiresAt) ||
            typeof data.ended !== "boolean" || !Array.isArray(data.turns)) {
          throw new Error("Invalid session record");
        }
        return data;
      },
      compareAndSet(scope, id, expected, next) {
        if (next.format !== undefined && next.format !== 1) throw new Error("Unsupported session format");
        // Preserve the original revision on read. Upgrade untagged rows only on an authorized write.
        const serialized = JSON.stringify({ ...next, format: 1 });
        const result = expected === 0
          ? insert.run(scope, id, next.version, serialized)
          : replace.run(next.version, serialized, scope, id, expected);
        return result.changes === 1;
      },
      close() { if (db.isOpen) db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
