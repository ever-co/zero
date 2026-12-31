/** 059 FR-014–015. A bounded private stream of committed, content-free transitions. */
import type { DatabaseSync } from "node:sqlite";
import type { NativeSessionScope } from "./sessions.js";
import type { SessionRecord, SqliteSessionStore } from "./session-store.js";
import { sharedFingerprints } from "./shared-codec.js";
import { sessionEventSchema } from "./event-schema.js";

export const sessionEventKinds = Object.freeze([
  "session.opened", "turn.accepted", "input.requested", "input.closed", "turn.steered",
  "turn.completed", "turn.cancelled", "turn.failed", "history.pruned", "session.closed",
] as const);
export type SessionEventKind = (typeof sessionEventKinds)[number];

export interface SessionEvent {
  readonly sequence: number;
  readonly revision: number;
  readonly kind: SessionEventKind;
  readonly turn?: number;
}

export interface SessionEventPage {
  readonly events: readonly SessionEvent[];
  /** Last sequence returned, or the requested cursor for an empty page. */
  readonly cursor: number;
  readonly tail: number;
}

export interface SessionEventSource {
  /** The trusted host authenticates the caller and authorizes private journal access. */
  readEvents(scope: NativeSessionScope, sessionId: string, after?: number, limit?: number): SessionEventPage;
}

export type JournaledSessionStore = SqliteSessionStore & SessionEventSource;

function fail(): never { throw new Error("Session journal unavailable"); }

export function sessionAddress(scope: NativeSessionScope, id: string) {
  const { application, tenant, principal } = scope;
  for (const [i, field] of [application, tenant, principal, id].entries()) {
    if (typeof field !== "string" || /^[\s\u0085]*$/u.test(field) || /[\ud800-\udfff]/u.test(field) ||
        Buffer.byteLength(field) > (i === 3 ? 256 : 512)) fail();
  }
  return sharedFingerprints.address({ application, tenant, principal }, id);
}

function integer(value: unknown, min = 1, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) fail();
  return value;
}

/** Never hold a SQLite transaction across a model, authorization or application callback. */
export function sessionJournal(db: DatabaseSync) {
  db.exec(sessionEventSchema);
  const open = db.prepare(`INSERT INTO zero_session_heads_v1
    (key,revision,expires,turns,phase,edits,pruned) VALUES (?,?,?,?,?,?,?) ON CONFLICT(key) DO NOTHING`);
  const update = db.prepare(`UPDATE zero_session_heads_v1 SET revision=?,expires=?,turns=?,phase=?,edits=?,pruned=?
    WHERE key=? AND revision=?`);
  const page = db.prepare(`SELECT h.tail,h.expires,h.revision AS current,e.seq,e.revision,e.kind,e.turn
    FROM zero_session_heads_v1 h JOIN ever_zero_agent_sessions_v1 s ON h.key=s.key AND h.revision=s.revision
    LEFT JOIN zero_session_events_v1 e ON h.key=e.key AND e.seq>?
    WHERE h.key=? ORDER BY e.seq LIMIT ?`);

  return {
    commit(key: Buffer, expected: number, row: SessionRecord, write: () => boolean): boolean {
      const turn = row.turns.at(-1);
      const phase = row.ended ? "closed" : !turn ? "empty" : turn.forgotten ? "forgotten"
        : turn.status === "awaiting-input" ? "waiting" : turn.status;
      const metadata = [row.version, row.expiresAt, row.turns.length, phase,
        turn?.steering?.edits.length ?? 0, row.turns.filter(t => t.forgotten).length];
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = expected === 0 ? open.run(key, ...metadata) : update.run(...metadata, key, expected);
        if (result.changes !== 1 || row.expiresAt <= Date.now() || !write()) {
          db.exec("ROLLBACK");
          return false;
        }
        db.exec("COMMIT");
        return true;
      } catch {
        if (db.isTransaction) db.exec("ROLLBACK");
        return fail();
      }
    },
    readEvents(scope: NativeSessionScope, sessionId: string, after = 0, limit = 50): SessionEventPage {
      const key = Buffer.from(sessionAddress(scope, sessionId), "hex");
      integer(after, 0);
      integer(limit, 1, 100);
      try {
        const rows = page.all(after, key, limit);
        const first = rows[0];
        if (!first || integer(first.expires) <= Date.now()) fail();
        const tail = integer(first.tail);
        const current = integer(first.current);
        if (tail < after) fail();
        const events: SessionEvent[] = [];
        for (const row of rows) {
          if (row.seq === null) break;
          const sequence = integer(row.seq);
          const revision = integer(row.revision, events.at(-1)?.revision ?? 1, current);
          const kind = row.kind as SessionEventKind;
          if (!sessionEventKinds.includes(kind) || sequence !== after + events.length + 1) fail();
          const scoped = kind.startsWith("turn.") || kind.startsWith("input.");
          if (!scoped && row.turn !== null) fail();
          events.push(Object.freeze({ sequence, revision, kind, ...(scoped && { turn: integer(row.turn, 1, 100) }) }));
        }
        if (events.length !== Math.min(tail - after, limit)) fail();
        return Object.freeze({ events: Object.freeze(events), cursor: after + events.length, tail });
      } catch { return fail(); }
    },
  };
}
