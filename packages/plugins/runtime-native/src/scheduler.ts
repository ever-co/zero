/**
 * Optional SQLite schedule provider (035 FR-007, 059 FR-004).
 * A short atomic claim precedes each dispatch. No transaction spans external work.
 */
import { createHash, randomUUID } from "node:crypto";
import { runtimeCapabilityProvided, type RuntimeProvider, type ScheduleFacet } from "@ever-zero/core";
import { dueTime, instant, normalizeCadence, type NativeCadence } from "./cadence.js";
import type { NativeSessionScope } from "./sessions.js";

export interface NativeSchedule {
  readonly id: string;
  /** Untrusted application data. A dispatcher must never execute it as a command. */
  readonly message: string;
  readonly when: NativeCadence;
}

type Source = "static" | "dynamic";
export interface ScheduleEntry extends NativeSchedule {
  readonly source: Source;
  readonly status: "active" | "paused" | "completed" | "cancelled";
  readonly dueAt: number | null;
}

export interface ScheduleDelivery {
  readonly scope: NativeSessionScope;
  readonly schedule: NativeSchedule;
  readonly source: Source;
  readonly occurrenceId: string;
  readonly dueAt: number;
  readonly attempt: number;
  /** Renew while processing. False means this worker must stop making effects. */
  renew(): boolean;
}

export interface TickResult {
  readonly occurrenceId: string;
  readonly status: "delivered" | "denied" | "retry" | "lease-lost";
}

export interface NativeScheduleFacet extends ScheduleFacet {
  /** The portable list reports active cron descriptors. entries includes every timing kind. */
  entries(): readonly ScheduleEntry[];
  create(schedule: NativeSchedule): boolean;
  cancel(id: string): boolean;
}

export interface ManagedScheduleFacet extends NativeScheduleFacet {
  pause(id: string): boolean;
  resume(id: string): boolean;
}

export interface ManagedScheduler extends NativeScheduler {
  forCaller(resolve: () => NativeSessionScope): ManagedScheduleFacet;
}

export interface ScheduleAuthority {
  readonly scope: Readonly<NativeSessionScope>;
  readonly source: Source;
  readonly id: string;
  readonly occurrenceId: string;
}

export interface NativeScheduler {
  readonly namedTimezones?: boolean;
  readonly durable: boolean;
  declare(scope: NativeSessionScope, schedule: NativeSchedule): boolean;
  retire(scope: NativeSessionScope, id: string): boolean;
  forCaller(resolve: () => NativeSessionScope): NativeScheduleFacet;
  tick(limit?: number): Promise<readonly TickResult[]>;
  close(): void;
}

export interface SchedulerOptions {
  readonly filename: string;
  readonly application: string;
  /** Authoritative UTC epoch milliseconds shared by workers. */
  readonly now: () => number;
  /** False skips this occurrence. Throw on a transient identity outage to retain it for retry. */
  readonly authorize?: (authority: ScheduleAuthority) => Promise<boolean>;
  readonly dispatch: (delivery: ScheduleDelivery) => Promise<void>;
  readonly leaseMs?: number;
  readonly retryMs?: number;
}

function identifier(value: string): string {
  if (typeof value !== "string" || !value.trim() || /[\x00-\x1f\ud800-\udfff]/u.test(value) ||
      Buffer.byteLength(value) > 256) throw new Error("Invalid schedule identity");
  return value;
}

function duration(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > 86_400_000) throw new Error("Invalid schedule duration");
  return value;
}

function digest(parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

interface Row {
  key: string;
  tenant: string;
  principal: string;
  source: Source;
  definition: string;
  status: ScheduleEntry["status"];
  due: number | null;
  attempt: number;
}

export async function sqliteScheduleProvider(options: SchedulerOptions): Promise<ManagedScheduler> {
  const { application, filename, now, dispatch, authorize } = options;
  identifier(application);
  if (!filename.trim()) throw new Error("Expected a schedule database filename");
  // Legacy workers must never advance a local calendar as if it were UTC.
  const zonedApp = "\u001fzone/v1/" + application;
  const leaseMs = duration(options.leaseMs ?? 60_000);
  const retryMs = duration(options.retryMs ?? 30_000);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(filename);
  try {
    db.exec(`PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS ever_zero_schedules (
      key TEXT PRIMARY KEY, app TEXT NOT NULL, tenant TEXT NOT NULL, principal TEXT NOT NULL,
      source TEXT NOT NULL, definition TEXT NOT NULL, status TEXT NOT NULL,
      due INTEGER, ready INTEGER, lease TEXT, attempt INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS ever_zero_schedules_due ON ever_zero_schedules(app, status, ready);
    CREATE INDEX IF NOT EXISTS ever_zero_schedules_owner ON ever_zero_schedules(app, tenant, principal);`);
    const insert = db.prepare(`INSERT INTO ever_zero_schedules
      (key, app, tenant, principal, source, definition, status, due, ready)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?) ON CONFLICT(key) DO NOTHING`);
    const existing = db.prepare("SELECT definition FROM ever_zero_schedules WHERE key = ?");
    const list = db.prepare(`SELECT source, definition, status, due FROM ever_zero_schedules
      WHERE app IN (?, ?) AND tenant = ? AND principal = ? ORDER BY source, key`);
    const cancel = db.prepare(`UPDATE ever_zero_schedules SET status = 'cancelled', due = NULL, ready = NULL,
      lease = NULL WHERE key = ? AND status IN ('active', 'paused')`);
    const pause = db.prepare(`UPDATE ever_zero_schedules SET status = 'paused', ready = NULL, lease = NULL
      WHERE key = ? AND status = 'active'`);
    const resume = db.prepare(`UPDATE ever_zero_schedules SET status = 'active', ready = due
      WHERE key = ? AND status = 'paused'`);
    // ready is the next eligible claim time: due, retry time or current lease expiry.
    const claim = db.prepare(`UPDATE ever_zero_schedules SET lease = ?, ready = ?, attempt = attempt + 1
      WHERE key = (SELECT key FROM ever_zero_schedules
        WHERE app IN (?, ?) AND status = 'active' AND ready <= ? ORDER BY ready, key LIMIT 1)
      RETURNING key, tenant, principal, source, definition, due, attempt`);
    const fence = " WHERE key = ? AND lease = ? AND ready > ?";
    const renew = db.prepare("UPDATE ever_zero_schedules SET ready = ?" + fence);
    const retry = db.prepare("UPDATE ever_zero_schedules SET lease = NULL, ready = ?" + fence);
    const finish = db.prepare(`UPDATE ever_zero_schedules SET lease = NULL, attempt = 0, status = ?,
      due = ?, ready = ?` + fence);

    function owner(scope: NativeSessionScope): [string, string, string] {
      if (scope.application !== application) throw new Error("Schedule application mismatch");
      return [application, identifier(scope.tenant), identifier(scope.principal)];
    }

    function add(scope: NativeSessionScope, source: Source, schedule: NativeSchedule): boolean {
      const ids = owner(scope);
      const { id, message } = schedule;
      if (typeof message !== "string" || !message.trim() || /[\ud800-\udfff]/u.test(message) || Buffer.byteLength(message) > 8192) {
        throw new Error("Invalid schedule message");
      }
      const key = digest([...ids, source, identifier(id)]);
      const when = normalizeCadence(schedule.when);
      const definition = JSON.stringify({ id, message, when });
      const due = dueTime(when);
      const partition = when.kind === "cron" && when.timezone ? zonedApp : application;
      if (insert.run(key, partition, ids[1], ids[2], source, definition, due, due).changes === 1) return true;
      if (existing.get(key)?.definition !== definition) throw new Error("Schedule ID conflict");
      return false;
    }

    function stop(scope: NativeSessionScope, source: Source, id: string): boolean {
      return cancel.run(digest([...owner(scope), source, identifier(id)])).changes === 1;
    }

    function forCaller(resolve: () => NativeSessionScope): ManagedScheduleFacet {
      const key = (id: string) => digest([...owner(resolve()), "dynamic", identifier(id)]);
      const entries = (): ScheduleEntry[] => list.all(zonedApp, ...owner(resolve())).map(row => ({
        ...JSON.parse(String(row.definition)) as NativeSchedule,
        source: row.source as Source, status: row.status as ScheduleEntry["status"], dueAt: row.due as number | null,
      }));
      return {
        create: schedule => add(resolve(), "dynamic", schedule),
        cancel: id => stop(resolve(), "dynamic", id),
        pause: id => pause.run(key(id)).changes === 1,
        resume: id => resume.run(key(id)).changes === 1,
        entries,
        list: () => entries().flatMap(entry =>
          entry.status === "active" && entry.when.kind === "cron"
            ? [{ name: entry.source + "/" + entry.id, cron: entry.when.cron,
              ...(entry.when.timezone ? { timezone: entry.when.timezone } : {}) }] : []),
      };
    }

    async function tick(limit = 10): Promise<TickResult[]> {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid dispatch limit");
      const cutoff = instant(now());
      const results: TickResult[] = [];
      while (results.length < limit) {
        const token = randomUUID();
        const started = instant(now());
        const row = claim.get(token, instant(started + leaseMs), application, zonedApp, Math.min(started, cutoff)) as
          (Row & { due: number }) | undefined;
        if (!row) break;
        const occurrenceId = digest([row.key, row.due]);
        const schedule = JSON.parse(row.definition) as NativeSchedule;
        const cadence = { ...schedule.when };
        let outcome: TickResult["status"] = "retry";
        const scope = Object.freeze({ application, tenant: row.tenant, principal: row.principal });
        const extend = () => {
          const time = instant(now());
          return renew.run(instant(time + leaseMs), row.key, token, time).changes === 1;
        };
        try {
          if (authorize && await authorize(Object.freeze({ scope, source: row.source,
            id: schedule.id, occurrenceId })) !== true) {
            outcome = "denied";
          } else if (!authorize || extend()) {
            await dispatch({ scope, source: row.source, occurrenceId, dueAt: row.due, attempt: row.attempt,
              schedule, renew: extend });
            outcome = "delivered";
          }
        } catch {
          // Leave error reporting to the dispatcher. Persist no provider exception or secret.
        }
        const time = Math.max(started, instant(now()));
        const fenceArgs = [row.key, token, time] as const;
        let accepted: boolean;
        if (outcome !== "retry") {
          const next = dueTime(cadence, time);
          accepted = finish.run(next === null ? "completed" : "active", next, next, ...fenceArgs).changes === 1;
        } else {
          accepted = retry.run(instant(time + retryMs), ...fenceArgs).changes === 1;
        }
        results.push({ occurrenceId, status: accepted ? outcome : "lease-lost" });
      }
      return results;
    }

    return {
      durable: filename !== ":memory:", namedTimezones: true, tick, forCaller,
      declare: (scope, schedule) => add(scope, "static", schedule),
      retire: (scope, id) => stop(scope, "static", id),
      close() { if (db.isOpen) db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Attach only the caller's facet. The host retains privileged declaration and worker controls. */
export function withNativeSchedules<R extends RuntimeProvider>(
  runtime: R,
  scheduler: NativeScheduler,
  resolve: () => NativeSessionScope,
): R & { readonly schedules: NativeScheduleFacet } {
  if (runtime.schedules || runtime.capabilities.schedules.provided) throw new Error("Schedule provider already selected");
  return {
    ...runtime,
    capabilities: {
      ...runtime.capabilities,
      schedules: runtimeCapabilityProvided({ durable: scheduler.durable, firedBy: "host", timezone: "UTC", ...(scheduler.namedTimezones ? { namedTimezones: true } : {}) }),
    },
    schedules: scheduler.forCaller(resolve),
  };
}
