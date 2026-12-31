/** 062 FR-020..024. Same journal as ever_zero_agent::SqliteStore::open_shared. */
import { sessionJournal, type JournaledSessionStore } from "./session-events.js";
import { isAbsolute } from "node:path";
import { maxBytes, readShared, sharedFingerprints, sharedLimits, writeShared } from "./shared-codec.js";
import { snapshotWriter, type SqliteSessionStore } from "./session-store.js";

function key(address: string) {
  // The runtime has already bound the session ID into this scoped address.
  if (!/^[a-f0-9]{64}$/.test(address)) throw new Error("Invalid session address");
  return Buffer.from(address, "hex");
}

/** Supply a host-owned absolute path on a filesystem with working SQLite locks. */
export function sharedSqliteSessionStore(filename: string): Promise<SqliteSessionStore> {
  return openStore(filename, false);
}

/** Enrol only newly created sessions. All their writers must use this entry point. */
export function journaledSqliteSessionStore(filename: string): Promise<JournaledSessionStore> {
  return openStore(filename, true);
}

function openStore(filename: string, events: true): Promise<JournaledSessionStore>;
function openStore(filename: string, events: false): Promise<SqliteSessionStore>;
async function openStore(filename: string, events: boolean): Promise<SqliteSessionStore | JournaledSessionStore> {
  if (!isAbsolute(filename) || filename.includes("\0")) throw new Error("Expected an absolute session path");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(filename);
  try {
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS ever_zero_agent_sessions_v1 (
        key BLOB PRIMARY KEY, revision INTEGER NOT NULL, record BLOB NOT NULL
      ) STRICT, WITHOUT ROWID`);
    const journal = events ? sessionJournal(db) : undefined;
    const enrolled = journal
      ? " AND EXISTS (SELECT 1 FROM zero_session_heads_v1 h WHERE h.key=s.key AND h.revision=s.revision)"
      : "";
    const get = db.prepare(`SELECT revision, CASE WHEN length(record) <= ? THEN record END AS record
      FROM ever_zero_agent_sessions_v1 s WHERE key = ?` + enrolled);
    const insert = db.prepare(`INSERT INTO ever_zero_agent_sessions_v1 (key,revision,record)
      VALUES (?,?,?) ON CONFLICT(key) DO NOTHING`);
    const update = db.prepare(`UPDATE ever_zero_agent_sessions_v1 SET revision=?,record=?
      WHERE key=? AND revision=?`);
    return {
      ...(journal && { readEvents: journal.readEvents }),
      durable: true,
      fingerprints: sharedFingerprints,
      limits: sharedLimits,
      snapshot: snapshotWriter(db, "ever_zero_agent_sessions_v1", DatabaseSync),
      load(address) {
        const row = get.get(maxBytes, key(address));
        if (row) return readShared(row.record, row.revision);
      },
      compareAndSet(address, _id, expected, next) {
        if (!Number.isSafeInteger(expected) || expected < 0 || next.version !== expected + 1) {
          throw new Error("Invalid session revision");
        }
        const data = writeShared(next);
        if (next.expiresAt <= Date.now()) return false;
        const id = key(address);
        const write = () => (expected === 0
          ? insert.run(id, next.version, data)
          : update.run(next.version, data, id, expected)).changes === 1;
        return journal ? journal.commit(id, expected, next, write) : write();
      },
      close() { if (db.isOpen) db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
