/**
 * 058 FR-004, 059 FR-001. A shared, host-owned action receipt file.
 * Mutations have no automatic takeover. Only invalidation is safe to repeat.
 */
import { failure, type ActionLedger, type ActionOperation, type ActionRecord } from "./ledger.js";

type Key = Pick<ActionOperation, "scope" | "fingerprint">;
type Result = Pick<ActionRecord, "status" | "body">;

export interface ActionReservation {
  readonly id: string;
  readonly startedAt: number;
}

export interface SqliteActionLedger extends ActionLedger {
  /** Trusted host only. Returns no message, request or response body. */
  inspect(key: Key): ActionReservation | undefined;
  /**
   * After stopping a stranded worker, record a verified backend result or mark it
   * indeterminate. The next matching authorized retry must still invalidate.
   */
  reconcile(key: Key, expected: ActionReservation, verified?: Result): boolean;
  /** Drain requests first. */
  close(): void;
}

export interface SqliteActionLedgerOptions {
  readonly filename: string;
  readonly maxEntries?: number;
  readonly retentionMs?: number;
  readonly invalidationLeaseMs?: number;
  /** UTC epoch milliseconds, synchronized across hosts. */
  readonly now?: () => number;
}

type Admission =
  | { kind: "reply"; record: ActionRecord }
  | { kind: "mutate"; token: string }
  | { kind: "invalidate"; token: string; record: ActionRecord };

function bounded({ status, body }: Result): Result {
  if (!Number.isInteger(status) || status < 200 || status > 599 || [204, 205, 304].includes(status) ||
      typeof body !== "string" || /[\0\ud800-\udfff]/u.test(body) || Buffer.byteLength(body) > 65_536) {
    throw new RangeError("Invalid action result");
  }
  return { status, body };
}

async function mutate(operation: ActionOperation): Promise<ActionRecord> {
  try {
    const { status, body, invalidate } = await operation.mutate();
    if (typeof invalidate === "boolean") return { ...bounded({ status, body }), invalidate };
  } catch {
    // The effect may have committed. Never record private exception text.
  }
  return { ...failure(500, "mutation-indeterminate"), invalidate: true };
}

export async function createSqliteActionLedger({
  filename, maxEntries = 256, retentionMs = 900_000, invalidationLeaseMs = 60_000, now = Date.now,
}: SqliteActionLedgerOptions): Promise<SqliteActionLedger> {
  if (!filename.trim() || filename === ":memory:" || /^file:/i.test(filename) || filename.includes("\0")) {
    throw new TypeError("Expected a private SQLite file path");
  }
  if (![maxEntries, retentionMs, invalidationLeaseMs].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2_147_483_647)) {
    throw new RangeError("Action receipt limits must be positive 32-bit integers");
  }

  function clock(): number {
    const time = now();
    if (!Number.isSafeInteger(time) || time < 0 || !Number.isSafeInteger(time + Math.max(retentionMs, invalidationLeaseMs))) {
      throw new RangeError("Invalid ledger clock");
    }
    return time;
  }

  const { createHash, randomUUID } = await import("node:crypto");
  const { DatabaseSync } = await import("node:sqlite");
  function digest(value: string): string {
    if (typeof value !== "string" || !value || /[\ud800-\udfff]/u.test(value)) throw new TypeError("Invalid action key");
    return createHash("sha256").update(value).digest("hex");
  }

  const db = new DatabaseSync(filename);
  try {
    // stamp is admission time, lease deadline or retention deadline according to phase.
    db.exec(`PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS ever_zero_action_receipts (
        scope TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, token TEXT, stamp INTEGER NOT NULL,
        phase TEXT NOT NULL CHECK (phase IN ('mutating', 'invalidating', 'settled')),
        status INTEGER, body TEXT
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS ever_zero_action_expiry ON ever_zero_action_receipts(phase, stamp);`);
    const purge = db.prepare("DELETE FROM ever_zero_action_receipts WHERE phase = 'settled' AND stamp <= ?");
    const count = db.prepare("SELECT count(*) AS total FROM ever_zero_action_receipts");
    const find = db.prepare("SELECT * FROM ever_zero_action_receipts WHERE scope = ?");
    const insert = db.prepare(`INSERT INTO ever_zero_action_receipts (scope, fingerprint, token, stamp, phase)
      VALUES (?, ?, ?, ?, 'mutating')`);
    const save = db.prepare(`UPDATE ever_zero_action_receipts SET phase = ?, token = ?, stamp = ?, status = ?, body = ?
      WHERE scope = ? AND phase = 'mutating' AND token = ?`);
    const inspect = db.prepare(`SELECT token, stamp FROM ever_zero_action_receipts
      WHERE scope = ? AND fingerprint = ? AND phase = 'mutating'`);
    const reconcile = db.prepare(`UPDATE ever_zero_action_receipts
      SET phase = 'invalidating', token = NULL, stamp = 0, status = ?, body = ?
      WHERE scope = ? AND fingerprint = ? AND phase = 'mutating' AND token = ? AND stamp = ?`);
    const lease = db.prepare(`UPDATE ever_zero_action_receipts SET token = ?, stamp = ?
      WHERE scope = ? AND phase = 'invalidating' AND stamp <= ?`);
    const release = db.prepare(`UPDATE ever_zero_action_receipts SET token = NULL, stamp = 0
      WHERE scope = ? AND phase = 'invalidating' AND token = ?`);
    const settle = db.prepare(`UPDATE ever_zero_action_receipts SET phase = 'settled', token = NULL, stamp = ?
      WHERE scope = ? AND phase = 'invalidating' AND token = ? AND stamp > ?`);

    function reserve(scope: string, fingerprint: string): Admission {
      const time = clock();
      purge.run(time);
      const row = find.get(scope);
      if (!row) {
        if (Number(count.get()?.total) >= maxEntries) return { kind: "reply", record: failure(503, "receipt-capacity") };
        const token = randomUUID();
        insert.run(scope, fingerprint, token, time);
        return { kind: "mutate", token };
      }
      if (row.fingerprint !== fingerprint) return { kind: "reply", record: failure(409, "idempotency-conflict") };
      if (row.phase === "mutating") return { kind: "reply", record: failure(503, "mutation-pending") };
      if (typeof row.status !== "number" || typeof row.body !== "string") throw new Error("Invalid action receipt");
      const record = { ...bounded({ status: row.status, body: row.body }), invalidate: false };
      if (row.phase === "settled") return { kind: "reply", record };
      const token = randomUUID();
      if (lease.run(token, time + invalidationLeaseMs, scope, time).changes !== 1) {
        return { kind: "reply", record: failure(503, "invalidation-pending") };
      }
      return { kind: "invalidate", token, record };
    }

    function admit(scope: string, fingerprint: string): Admission {
      // Serialize capacity checks with inserts across independent processes.
      db.exec("BEGIN IMMEDIATE");
      try {
        const admission = reserve(scope, fingerprint);
        db.exec("COMMIT");
        return admission;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    }

    return {
      async run(operation) {
        const scope = digest(operation.scope);
        const admission = admit(scope, digest(operation.fingerprint));
        if (admission.kind === "reply") return admission.record;
        const { token } = admission;
        let record: ActionRecord;
        if (admission.kind === "mutate") {
          record = await mutate(operation);
          const phase = record.invalidate ? "invalidating" : "settled";
          const deadline = clock() + (record.invalidate ? invalidationLeaseMs : retentionMs);
          // A recovery decision supersedes any late result from the original owner.
          if (save.run(phase, record.invalidate ? token : null, deadline, record.status, record.body, scope, token).changes !== 1) {
            return failure(503, "reservation-lost");
          }
          if (!record.invalidate) return record;
        } else {
          record = admission.record;
        }
        try {
          await operation.invalidate();
        } catch {
          release.run(scope, token);
          return failure(503, "invalidation-pending");
        }
        const time = clock();
        if (settle.run(time + retentionMs, scope, token, time).changes !== 1) {
          return failure(503, "invalidation-pending");
        }
        return { ...record, invalidate: false };
      },
      inspect(key) {
        const row = inspect.get(digest(key.scope), digest(key.fingerprint));
        return row ? { id: String(row.token), startedAt: Number(row.stamp) } : undefined;
      },
      reconcile(key, expected, verified = failure(500, "mutation-indeterminate")) {
        const { status, body } = bounded(verified);
        return reconcile.run(
          status, body, digest(key.scope), digest(key.fingerprint), expected.id, expected.startedAt,
        ).changes === 1;
      },
      close() { if (db.isOpen) db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
