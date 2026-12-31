/** 059 FR-019–021. Private application data, isolated from model history and control events. */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { CallbackGate } from "./maintenance.js";
import type { SessionRecords } from "./records.js";
import { sessionAddress } from "./session-events.js";
import type { NativeSessionScope } from "./sessions.js";

import {
  applicationDataName as token, applicationValue as copy, ApplicationDataError as SessionDataError,
  type ApplicationDataReader, type ApplicationDataPolicy, type ApplicationValue as SessionValue,
} from "@ever-zero/core";
export { SessionDataError };
export type { ApplicationDataAccess as DataAccess, ApplicationValue as SessionValue } from "@ever-zero/core";

export interface DataTarget {
  readonly scope: NativeSessionScope;
  readonly sessionId: string;
  /** Check live ownership, expiry and retention, or use conversation.data() for a native binding. */
  available(turnId?: string): boolean;
}

export interface SessionDataOptions extends ApplicationDataPolicy {
  readonly records: Pick<SessionRecords, "get" | "cas">;
}

export interface DataWrite {
  readonly key: string;
  readonly id?: string;
  readonly expected?: number;
  readonly value: SessionValue;
}

export interface DataItem {
  readonly sequence: number;
  readonly id?: string;
  readonly value: SessionValue;
}

export interface SessionData extends ApplicationDataReader {
  emit(request: DataWrite): Promise<{ sequence: number; replayed: boolean }>;
  read(after?: number, limit?: number): Promise<{ events: readonly DataItem[]; cursor: number; tail: number }>;
  items(): Promise<readonly DataItem[]>;
  latest(id?: string): Promise<DataItem | undefined>;
}

type Row = [string, string | null, number | null, SessionValue];
const maxRows = 128;

function fail(code: SessionDataError["code"] = "unavailable"): never { throw new SessionDataError(code); }
function text(value: unknown, limit: number): value is string {
  return typeof value === "string" && !/^[\s\u0085]*$/u.test(value) &&
    !/[\ud800-\udfff]/u.test(value) && Buffer.byteLength(value) <= limit;
}
function sequence(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= maxRows;
}

function position(rows: readonly Row[], id: string) {
  return rows.findLastIndex(row => row[1] === id) + 1;
}
function item(row: Row, index: number): DataItem {
  return { sequence: index + 1, ...(row[1] !== null && { id: row[1] }), value: row[3] };
}

function decode(raw: string, digest: string, validate: SessionDataOptions["validate"]): Row[] {
  try {
    if (typeof raw !== "string" || Buffer.byteLength(raw) > 8 * 1024 * 1024) fail();
    const pair = JSON.parse(raw);
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] !== digest ||
        !Array.isArray(pair[1]) || pair[1].length > maxRows || pair[1].length === 0) fail();
    const rows: Row[] = [];
    const seen = new Set<string>();
    for (const row of pair[1]) {
      if (!Array.isArray(row) || row.length !== 4) fail();
      const [op, id, expected, value] = row;
      if (typeof op !== "string" || !/^[a-f0-9]{64}$/.test(op) || seen.has(op) ||
          (id !== null && !token(id)) ||
          (expected !== null && (id === null || expected !== position(rows, id)))) fail();
      seen.add(op);
      const safe = copy(value);
      if (validate(structuredClone(safe)) !== true) fail();
      rows.push([op, id, expected, safe]);
    }
    return rows;
  } catch { return fail(); }
}

/** Bind a trusted live session source. Applications can also use native conversation.data(options). */
export function bindSessionData(
  target: DataTarget, options: SessionDataOptions, gate?: CallbackGate,
): SessionData {
  const { application, tenant, principal } = target.scope;
  const scope = Object.freeze({ application, tenant, principal });
  const sessionId = target.sessionId;
  const { kind, turnId, records } = options;
  if (!token(kind) || (turnId !== undefined && !text(turnId, 512))) fail("invalid");
  const authorize = options.authorize.bind(options);
  const validate = options.validate.bind(options);
  const available = target.available.bind(target);
  const address = sessionAddress(scope, sessionId);
  const digest = createHash("sha256").update("session-data-v1\0").update(Buffer.from(address, "hex"))
    .update(kind).update("\0").update(turnId ?? "").digest();
  const hex = digest.toString("hex");
  const key = "session-data:v1:" + hex;

  function check(action: "read" | "write") {
    try {
      if (authorize({ scope, sessionId, kind, turnId, action }) === true && available(turnId) === true) return;
    } catch { /* Do not forward policy diagnostics. */ }
    fail();
  }
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try { return await (gate ? gate.run(operation) : operation()); }
    catch (error) {
      if (error instanceof SessionDataError) throw error;
      return fail();
    }
  }
  async function load(action: "read" | "write") {
    check(action);
    const existing = await records.get(key);
    check(action);
    const rows = existing ? decode(existing.value, hex, validate) : [];
    check(action);
    return { rows, version: existing?.version ?? null };
  }

  return {
    emit(request) {
      return run(async () => {
        check("write");
        const { key: operation, id, expected } = request;
        if (!text(operation, 256) || (id !== undefined && !token(id)) ||
            (expected !== undefined && (id === undefined || !sequence(expected)))) fail("invalid");
        const op = createHash("sha256").update("session-data-op-v1\0").update(digest).update(operation).digest("hex");
        const value = copy(request.value);
        if (validate(structuredClone(value)) !== true) fail("invalid");
        const row: Row = [op, id ?? null, expected === undefined ? null : expected || 0, value];
        for (let attempt = 0; attempt < 8; attempt++) {
          const { rows, version } = await load("write");
          check("write");
          const prior = rows.findIndex(r => r[0] === op);
          if (prior >= 0) {
            if (!isDeepStrictEqual(row, rows[prior])) fail("conflict");
            return { sequence: prior + 1, replayed: true };
          }
          if (expected !== undefined && position(rows, id!) !== expected) fail("conflict");
          if (rows.length >= maxRows) fail("limit");
          rows.push(row);
          const written = await records.cas(key, version, JSON.stringify([hex, rows]));
          check("write");
          if (written.ok) return { sequence: rows.length, replayed: false };
        }
        return fail("conflict");
      });
    },
    read(after = 0, limit = 50) {
      return run(async () => {
        if (!sequence(after) || !Number.isInteger(limit) || limit < 1 || limit > 100) fail("invalid");
        const { rows } = await load("read");
        check("read");
        if (after > rows.length) fail("invalid");
        const events = rows.slice(after, after + limit).map((r, i) => item(r, i + after));
        return { events, cursor: after + events.length, tail: rows.length };
      });
    },
    items() {
      return run(async () => {
        const { rows } = await load("read");
        check("read");
        return rows.map(item).filter(i => i.id === undefined || position(rows, i.id) === i.sequence);
      });
    },
    latest(id) {
      return run(async () => {
        if (id !== undefined && !token(id)) fail("invalid");
        const { rows } = await load("read");
        check("read");
        const last = id === undefined ? rows.length : position(rows, id);
        return last ? item(rows[last - 1]!, last - 1) : undefined;
      });
    },
  };
}
