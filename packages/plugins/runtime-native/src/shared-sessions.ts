/** 062 FR-020..024. Same journal as ever_zero_agent::SqliteStore::open_shared. */
import { isAbsolute } from "node:path";
import { maxBytes, readShared, sharedFingerprints, sharedLimits, writeShared } from "./shared-codec.js";
import { snapshotWriter, type SqliteSessionStore } from "./session-store.js";

function key(address: string) {
  // The runtime has already bound the session ID into this scoped address.
  if (!/^[a-f0-9]{64}$/.test(address)) throw new Error("Invalid session address");
  return Buffer.from(address, "hex");
}

/** Supply a host-owned absolute path on a filesystem with working SQLite locks. */
export async function sharedSqliteSessionStore(filename: string): Promise<SqliteSessionStore> {
  if (!isAbsolute(filename) || filename.includes("\0")) throw new Error("Expected an absolute session path");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(filename);
  try {
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS ever_zero_agent_sessions_v1 (
        key BLOB PRIMARY KEY, revision INTEGER NOT NULL, record BLOB NOT NULL
      ) STRICT, WITHOUT ROWID`);
    const get = db.prepare(`SELECT revision, CASE WHEN length(record) <= ? THEN record END AS record
      FROM ever_zero_agent_sessions_v1 WHERE key = ?`);
    const insert = db.prepare(`INSERT INTO ever_zero_agent_sessions_v1 (key,revision,record)
      VALUES (?,?,?) ON CONFLICT(key) DO NOTHING`);
    const update = db.prepare(`UPDATE ever_zero_agent_sessions_v1 SET revision=?,record=?
      WHERE key=? AND revision=?`);
    return {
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
        const result = expected === 0
          ? insert.run(key(address), next.version, data)
          : update.run(next.version, data, key(address), expected);
        return result.changes === 1;
      },
      close() { if (db.isOpen) db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
