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

function prepare(ops: readonly ConditionalWrite[]) {
  if (!Array.isArray(ops)) throw new RecordFailure("invalid");
  if (ops.length > 1024) throw new RecordFailure("limit");
  let size = 0;
  return Array.from(ops, op => {
    if (!op) throw new RecordFailure("invalid");
    const { key, expectedVersion, value } = op;
    size += checked(value, 8 * 1024 * 1024, true);
    if (size > 16 * 1024 * 1024) throw new RecordFailure("limit");
    if (expectedVersion !== null) checked(expectedVersion, 512, true);
    return { key: keyBytes(key), expectedVersion, value };
  });
}

/** 073 FR-007. A private instance for one process lifetime. Never evicts a receipt. */
export function memoryRecords(
  { maxBytes = 64 * 1024 * 1024, maxRecords = 10_000 }: { maxBytes?: number; maxRecords?: number } = {},
): Required<SessionRecords> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 0x7fff_ffff ||
      !Number.isSafeInteger(maxRecords) || maxRecords < 1 || maxRecords > 10_000) {
    throw new RecordFailure("invalid");
  }
  const rows = new Map<string, RecordEntry>();
  let size = 0;
  async function batch(ops: readonly ConditionalWrite[]): Promise<readonly WriteResult[]> {
    const writes = prepare(ops);
    return protect(() => {
      // Stage only changed keys. Repeated operations observe earlier writes in this batch.
      const pending = new Map<string, RecordEntry>();
      let bytes = size;
      let count = rows.size;
      const results = writes.map(({ key, expectedVersion, value }): WriteResult => {
        const name = key.toString("utf8");
        const old = pending.get(name) ?? rows.get(name);
        if ((old?.version ?? null) !== expectedVersion) return { ok: false };
        if (old) bytes -= Buffer.byteLength(old.value);
        else { bytes += key.length; count++; }
        bytes += Buffer.byteLength(value);
        if (bytes > maxBytes || count > maxRecords) throw new RecordFailure("limit");
        const version = randomUUID();
        pending.set(name, { value, version });
        return { ok: true, version };
      });
      for (const [key, row] of pending) rows.set(key, row);
      size = bytes;
      return results;
    });
  }
  function remove(key: string) {
    const row = rows.get(key);
    if (!row) return;
    size -= Buffer.byteLength(key) + Buffer.byteLength(row.value);
    rows.delete(key);
  }
  const store: Required<SessionRecords> = {
    async get(key) {
      checked(key, 2048);
      const row = rows.get(key);
      return row && { ...row };
    },
    async cas(key, expectedVersion, value) { return (await batch([{ key, expectedVersion, value }]))[0]!; },
    casMany: batch,
    async list(prefix) {
      checked(prefix, 2048, true);
      const keys = [];
      for (const key of rows.keys()) if (key.startsWith(prefix)) keys.push(Buffer.from(key));
      return keys.sort(Buffer.compare).map(key => key.toString("utf8"));
    },
    async delete(key) { checked(key, 2048); remove(key); },
    async deletePrefix(prefix) {
      checked(prefix, 2048);
      for (const key of rows.keys()) if (key.startsWith(prefix)) remove(key);
    },
  };
  return Object.freeze(store);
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
      const writes = prepare(ops);
      if (!writes.length) return [];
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
