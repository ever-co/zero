/** 061 FR-007–008 · Host code joins 059 native scheduling to a portable queue. */
import sqlite from "node:sqlite";
import {
  sqliteScheduleProvider, type NativeCadence, type NativeSessionScope, type ScheduleDelivery,
} from "@ever-zero/runtime-native";
import { sqliteQueue } from "@ever-zero/queue/sqlite";
import type { Delivery } from "@ever-zero/queue";

// Node 26 exposes Database. The current declarations retain the earlier type name.
const { Database } = sqlite as typeof sqlite & { Database: typeof sqlite.DatabaseSync };
const scheduleId = "refresh-home";
const pageRef = "site:home";
const queueName = "scheduled-rebakes";
type Owner = NativeSessionScope;
type Render = (dueAt: number) => Promise<string>;

interface Options {
  readonly filename: string;
  readonly application: string;
  readonly authorize: (owner: Owner) => boolean;
  readonly now: () => number;
}

function identity({ application, tenant, principal }: Owner): string {
  return JSON.stringify([application, tenant, principal]);
}

/** A trusted worker owns these methods. Never expose the scheduler tick to site visitors. */
export async function openSite({ filename, application, authorize, now }: Options) {
  if (!filename.trim() || filename === ":memory:") throw new Error("Provide a persistent database file");
  const db = new Database(filename, { timeout: 5000 });

  function bind(input: Owner): Owner {
    const owner = Object.freeze({
      application: input.application, tenant: input.tenant, principal: input.principal,
    });
    if (owner.application !== application || authorize(owner) !== true) throw new Error("Access denied");
    return owner;
  }

  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS scheduled_pages (
        owner TEXT NOT NULL, occurrence TEXT NOT NULL, due INTEGER NOT NULL,
        operation TEXT UNIQUE, attempt INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'pending', body TEXT,
        PRIMARY KEY(owner, occurrence)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS current_page ON scheduled_pages(owner, state, due)
    `);
    const reserve = db.prepare(`INSERT INTO scheduled_pages (owner, occurrence, due)
      VALUES (?, ?, ?) ON CONFLICT(owner, occurrence) DO NOTHING`);
    const lookup = db.prepare(`SELECT due, operation, attempt, state FROM scheduled_pages
      WHERE owner = ? AND occurrence = ?`);
    const claim = db.prepare(`UPDATE scheduled_pages SET operation = ?, attempt = ?
      WHERE owner = ? AND occurrence = ? AND state = 'pending' AND attempt < ?
        AND (operation IS NULL OR operation = ?)`);
    const latest = db.prepare(`SELECT due, body FROM scheduled_pages WHERE owner = ?
      AND state = 'published' ORDER BY due DESC LIMIT 1`);
    const finish = db.prepare(`UPDATE scheduled_pages SET state = ?, body = ?
      WHERE owner = ? AND occurrence = ? AND operation = ? AND attempt = ? AND state = 'pending'`);

    async function dispatch(delivery: ScheduleDelivery) {
      const owner = bind(delivery.scope);
      if (delivery.source !== "static" || delivery.schedule.id !== scheduleId || !delivery.renew()) {
        throw new Error("Unexpected or expired schedule");
      }
      // A retry after either write reuses the same occurrence. Never forward the message body.
      reserve.run(identity(owner), delivery.occurrenceId, delivery.dueAt);
      const producer = sqliteQueue(db, {
        scope: { ...owner, queue: queueName },
        allow: (scope, action) => action === "publish" && identity(bind(scope)) === identity(owner)
          && delivery.renew(),
      });
      await producer.publish({ kind: "rebake", ref: pageRef, key: delivery.occurrenceId });
    }
    const scheduler = await sqliteScheduleProvider({ filename, application, dispatch, now });

    function forOwner(input: Owner) {
      const owner = bind(input);
      const key = identity(owner);
      const schedules = scheduler.forCaller(() => bind(owner));
      const worker = sqliteQueue(db, {
        scope: { ...owner, queue: queueName },
        allow: (scope, action) => action === "consume" && identity(bind(scope)) === key,
      });

      function readiness(due: number) {
        const entry = schedules.entries().find(s => s.id === scheduleId && s.source === "static");
        if (!entry || entry.status === "cancelled") return "retired";
        // Publish may have succeeded before the scheduler committed its handoff.
        if (entry.status === "active" && (entry.dueAt === null || entry.dueAt <= due)) return "pending";
        return "ready";
      }

      async function apply(
        { job, operationId, attempt }: Delivery, render: Render,
      ): Promise<"ack" | "retry" | "reject"> {
        if (job.kind !== "rebake" || job.ref !== pageRef) return "reject";
        const row = lookup.get(key, job.key);
        if (!row || (row.operation !== null && row.operation !== operationId)) return "reject";
        if (row.state !== "pending") return "ack"; // effect committed before a lost acknowledgement
        const due = Number(row.due);
        const initial = readiness(due);
        if (initial === "pending") return "retry";
        if (claim.run(operationId, attempt, key, job.key, attempt, operationId).changes !== 1) return "retry";

        // Rendering must be side-effect free. No write transaction spans an await.
        const body = initial === "ready" ? await render(due) : null;
        db.exec("BEGIN IMMEDIATE");
        try {
          const state = readiness(due); // also reauthorize under the write lock
          const current = latest.get(key);
          const outcome = state === "retired" ? "retired"
            : current && Number(current.due) >= due ? "superseded" : "published";
          const changed = state !== "pending" && finish.run(
            outcome, outcome === "published" ? body : null, key, job.key, operationId, attempt,
          ).changes === 1;
          db.exec("COMMIT");
          return changed ? "ack" : "retry";
        } catch (error) {
          if (db.isTransaction) db.exec("ROLLBACK");
          throw error;
        }
      }

      return {
        schedule(when: NativeCadence) {
          return scheduler.declare(bind(owner), { id: scheduleId, when, message: "Refresh home page" });
        },
        retire: () => scheduler.retire(bind(owner), scheduleId),
        poll: (render: Render) => worker.poll(delivery => apply(delivery, render)),
        page: () => latest.get(identity(bind(owner))),
        effects: () => db.prepare(`SELECT due, state, operation, attempt FROM scheduled_pages
          WHERE owner = ? ORDER BY due`).all(identity(bind(owner))),
      };
    }

    return {
      forOwner,
      tick: () => scheduler.tick(),
      close() { scheduler.close(); db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
