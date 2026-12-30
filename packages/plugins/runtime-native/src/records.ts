/** 073. Optional private record interface. The host owns the database connection. */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export interface RecordEntry {
  readonly value: string;
  readonly version: string;
}
export interface ConditionalWrite {
  readonly key: string;
  readonly expectedVersion: string | null;
  readonly value: string;
}
export type WriteResult = { readonly ok: true; readonly version: string } | { readonly ok: false };
export interface SessionRecords {
  get(key: string): Promise<RecordEntry | undefined>;
  cas(key: string, expectedVersion: string | null, value: string): Promise<WriteResult>;
  casMany?(operations: readonly ConditionalWrite[]): Promise<readonly WriteResult[]>;
  list(prefix: string): Promise<readonly string[]>;
  delete(key: string): Promise<void>;
  deletePrefix?(prefix: string): Promise<void>;
}

export class RecordFailure extends Error {
  constructor(readonly code: "invalid" | "limit" | "unavailable") {
    super("Session storage " + code);
  }
}

function checked(value: string, max: number, empty = false) {
  if (typeof value !== "string" || (!empty && !value.length) || /[\u0000\ud800-\udfff]/u.test(value))
    throw new RecordFailure("invalid");
  const size = Buffer.byteLength(value);
  if (size > max) throw new RecordFailure("limit");
  return size;
}

function keyBytes(key: string, allowEmpty = false) {
  checked(key, 2048, allowEmpty);
  return Buffer.from(key);
}

// UTF-8 bytes never end with 0xff. The exclusive upper bound need not be decodable text.
function range(prefix: string, allowEmpty = false) {
  const lower = keyBytes(prefix, allowEmpty);
  const upper = lower.length ? Buffer.from(lower) : Buffer.of(255);
  if (lower.length) upper[upper.length - 1] = upper[upper.length - 1]! + 1;
  return [lower, upper] as const;
}

function protect<T>(fn: () => T): T {
  try { return fn(); }
  catch (error) {
    if (error instanceof RecordFailure) throw error;
    throw new RecordFailure("unavailable");
  }
}

export function sqliteRecords(db: DatabaseSync, scope: string): Required<SessionRecords> {
  if (typeof scope !== "string" || !/^[a-zA-Z0-9._-]{1,128}$/.test(scope)) throw new RecordFailure("invalid");
  return protect(() => {
    db.exec("CREATE TABLE IF NOT EXISTS zero_record_v1 (scope TEXT NOT NULL, key BLOB NOT NULL, " +
      "value TEXT NOT NULL, version TEXT NOT NULL, PRIMARY KEY(scope,key)) STRICT, WITHOUT ROWID");
    const find = db.prepare("SELECT value,version FROM zero_record_v1 WHERE scope=? AND key=?");
    const insert = db.prepare("INSERT INTO zero_record_v1(scope,key,value,version) VALUES(?,?,?,?) " +
      "ON CONFLICT(scope,key) DO NOTHING");
    const replace = db.prepare("UPDATE zero_record_v1 SET value=?,version=? WHERE scope=? AND key=? AND version=?");
    const list = db.prepare("SELECT key FROM zero_record_v1 WHERE scope=? AND key>=? AND key<? ORDER BY key LIMIT 10001");
    const remove = db.prepare("DELETE FROM zero_record_v1 WHERE scope=? AND key=?");
    const removePrefix = db.prepare("DELETE FROM zero_record_v1 WHERE scope=? AND key>=? AND key<?");

    async function batch(ops: readonly ConditionalWrite[]): Promise<readonly WriteResult[]> {
      if (!Array.isArray(ops)) throw new RecordFailure("invalid");
      if (ops.length > 1024) throw new RecordFailure("limit");
      if (!ops.length) return [];
      let size = 0;
      const writes = Array.from(ops, op => {
        if (!op) throw new RecordFailure("invalid");
        const { key, expectedVersion, value } = op;
        size += checked(value, 8 * 1024 * 1024, true);
        if (size > 16 * 1024 * 1024) throw new RecordFailure("limit");
        if (expectedVersion !== null) checked(expectedVersion, 512, true);
        return { key: keyBytes(key), expectedVersion, value };
      });
      return protect(() => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const results = writes.map(({ key, expectedVersion, value }): WriteResult => {
            const version = randomUUID();
            const { changes } = expectedVersion === null ? insert.run(scope, key, value, version) :
              replace.run(value, version, scope, key, expectedVersion);
            return Number(changes) === 1 ? { ok: true, version } : { ok: false };
          });
          db.exec("COMMIT");
          return results;
        } catch (error) {
          try { db.exec("ROLLBACK"); } catch { /* The host owns recovery of a failed database. */ }
          throw error;
        }
      });
    }
    const records: Required<SessionRecords> = {
      async get(key) {
        return protect(() => {
          const row = find.get(scope, keyBytes(key));
          if (!row) return;
          if (typeof row.value !== "string" || typeof row.version !== "string" || !row.version)
            throw new RecordFailure("unavailable");
          return { value: row.value, version: row.version };
        });
      },
      async cas(key, expectedVersion, value) { return (await batch([{ key, expectedVersion, value }]))[0]!; },
      casMany: batch,
      async list(prefix) {
        return protect(() => {
          const rows = list.all(scope, ...range(prefix, true));
          if (rows.length > 10_000) throw new RecordFailure("limit");
          return rows.map(({ key }) => {
            if (!(key instanceof Uint8Array)) throw new RecordFailure("unavailable");
            const text = Buffer.from(key).toString("utf8");
            if (!keyBytes(text).equals(key)) throw new RecordFailure("unavailable");
            return text;
          });
        });
      },
      async delete(key) { protect(() => remove.run(scope, keyBytes(key))); },
      async deletePrefix(prefix) { protect(() => removePrefix.run(scope, ...range(prefix))); },
    };
    return Object.freeze(records);
  });
}
