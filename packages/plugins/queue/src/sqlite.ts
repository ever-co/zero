/** 061 FR-003–005 · Host-owned SQLite storage. No transaction spans asynchronous work. */
import { randomUUID } from "node:crypto";
import type { DatabaseSync as Database } from "node:sqlite";
import {
  createQueue, QueueError, type DeliveryJournal, type ScopedJobQueue, type QueueGrant, type QueueTransport,
} from "./index.js";

const LEASE_MS = 300_000;

function autocommit(db: Database) {
  if (db.isTransaction) throw new QueueError("configuration");
}

/** The host can share this journal across polling workers on one persistent machine. */
export function sqliteJournal(db: Database): DeliveryJournal {
  autocommit(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS zero_queue_receipts (
      partition TEXT NOT NULL, operation TEXT NOT NULL, attempt INTEGER NOT NULL,
      token TEXT NOT NULL, expires INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT,
      PRIMARY KEY (partition, operation)
    ) STRICT
  `);
  const acquire = db.prepare(`
    INSERT INTO zero_queue_receipts (partition, operation, attempt, token, expires, status)
    VALUES (?, ?, ?, ?, ?, 'pending')
    ON CONFLICT(partition, operation) DO UPDATE SET
      token = excluded.token, attempt = excluded.attempt, expires = excluded.expires
    WHERE status = 'pending' AND expires <= ?
    RETURNING token
  `);
  const read = db.prepare(`
    SELECT status FROM zero_queue_receipts WHERE partition = ? AND operation = ?
  `);
  const settle = db.prepare(`
    UPDATE zero_queue_receipts SET status = ?, reason = ?, expires = 0
    WHERE partition = ? AND operation = ? AND token = ? AND status = 'pending' AND expires > ?
  `);
  return {
    async once({ partition, operationId, attempt }, apply) {
      autocommit(db);
      const now = Date.now();
      const token = randomUUID();
      const claim = acquire.get(partition, operationId, attempt, token, now + LEASE_MS, now);
      if (!claim) {
        const status = read.get(partition, operationId)?.status;
        if (status === "pending") return "retry";
        if (status === "ack" || status === "quarantined") return "duplicate";
        throw new QueueError("lease");
      }
      const result = await apply();
      autocommit(db);
      const status = result.status === "retry" ? "pending" : result.status;
      const reason = result.status === "quarantined" ? result.reason : null;
      if (settle.run(status, reason, partition, operationId, token, Date.now()).changes !== 1) {
        throw new QueueError("lease");
      }
      return result.status;
    },
  };
}

function sqliteTransport(db: Database): QueueTransport {
  autocommit(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS zero_queue_jobs (
      partition TEXT NOT NULL, operation TEXT NOT NULL, body TEXT NOT NULL,
      available INTEGER NOT NULL, attempt INTEGER NOT NULL DEFAULT 0,
      token TEXT, settled INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (partition, operation)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS zero_queue_ready
      ON zero_queue_jobs (partition, settled, available)
  `);
  const insert = db.prepare(`
    INSERT INTO zero_queue_jobs (partition, operation, body, available) VALUES (?, ?, ?, ?)
    ON CONFLICT(partition, operation) DO NOTHING
  `);
  const claim = db.prepare(`
    UPDATE zero_queue_jobs SET token = ?, available = ?, attempt = attempt + 1
    WHERE rowid = (
      SELECT rowid FROM zero_queue_jobs
      WHERE partition = ? AND settled = 0 AND available <= ?
      ORDER BY available, rowid LIMIT 1
    ) RETURNING operation, CASE WHEN length(CAST(body AS BLOB)) <= 4096 THEN body ELSE '' END AS body, attempt
  `);
  const settle = db.prepare(`
    UPDATE zero_queue_jobs SET settled = ?, available = ?, token = NULL
    WHERE partition = ? AND operation = ? AND token = ? AND available > ?
  `);
  return {
    async send(partition, operationId, body) {
      autocommit(db);
      insert.run(partition, operationId, body, Date.now());
    },
    async receive(partition, retrySeconds, deliver) {
      const token = randomUUID();
      autocommit(db);
      const now = Date.now();
      const row = claim.get(token, now + LEASE_MS, partition, now);
      if (!row) return "idle";
      const operation = String(row.operation);
      const status = await deliver(String(row.body), operation, Number(row.attempt), operation);
      autocommit(db);
      const finished = Date.now();
      const retry = status === "retry";
      if (settle.run(retry ? 0 : 1, finished + retrySeconds * 1000, partition, operation, token, finished)
        .changes !== 1) throw new QueueError("lease");
      return status;
    },
  };
}

/** Keep the connection open until all polls finish. The host chooses the database path. */
export function sqliteQueue(db: Database, grant: QueueGrant): ScopedJobQueue {
  // Defer all SQL, including schema initialization, until the corresponding grant passes.
  let transport: QueueTransport | undefined;
  let journal: DeliveryJournal | undefined;
  return createQueue(grant, {
    send: (...args) => (transport ??= sqliteTransport(db)).send(...args),
    receive: (...args) => (transport ??= sqliteTransport(db)).receive(...args),
  }, {
    once: (...args) => (journal ??= sqliteJournal(db)).once(...args),
  });
}
