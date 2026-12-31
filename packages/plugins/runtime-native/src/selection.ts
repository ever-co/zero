/** 063 FR-018–022. Private data for dynamic selection. Never cache authorization. */
import { createHash } from "node:crypto";
import type { CatalogEntry, TurnContext } from "./composition.js";
import type { SessionRecords } from "./records.js";

export interface SelectionKey {
  readonly name: string;
  readonly revision: string;
  readonly lifetime: "turn" | "session";
}

export interface SelectionRead {
  /** Stable across workers for one scope, definition and version. No authority. */
  readonly operation: string;
  readonly signal: AbortSignal;
}

type Context = Pick<TurnContext, "scope" | "sessionId" | "turnId" | "signal">;
type Load<T> = (read: SelectionRead) => T | Promise<T>;
type Kind = "data" | "catalog";
const maxPayload = 1_048_576;
const digest = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
function fail(): never { throw new Error("Selection input unavailable"); }

function field(value: string, limit = 256) {
  if (typeof value !== "string" || value.length > limit || !/[^\s\u0085]/u.test(value) ||
      /[\x00-\x1f\x7f\ud800-\udfff]/u.test(value) || Buffer.byteLength(value) > limit) fail();
  return value;
}

// Detach all input, ignoring neither hidden fields nor array holes. No toJSON or getter calls.
function copy(input: unknown, kind: Kind): unknown {
  let available = 16_384;
  let bytes = maxPayload;
  function text(value: string) {
    if (value.length > bytes || /[\ud800-\udfff]/u.test(value) || (bytes -= Buffer.byteLength(value)) < 0) fail();
    return value;
  }
  function visit(value: unknown, depth: number): unknown {
    if (--available < 0) fail();
    if (typeof value === "string") return text(value);
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isSafeInteger(value)) return value === 0 ? 0 : value;
    if (typeof value !== "object" || depth >= 32) fail();
    function child(key: string) {
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field?.enumerable || !("value" in field)) fail();
      return visit(field.value, depth + 1);
    }
    if (Array.isArray(value)) {
      if (value.length > available || Reflect.ownKeys(value).length !== value.length + 1) fail();
      return Array.from({ length: value.length }, (_, i) => child(String(i)));
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== null && proto !== Object.prototype) fail();
    const keys = Reflect.ownKeys(value);
    if (keys.length > available) fail();
    return Object.fromEntries(keys.map(key => {
      if (typeof key !== "string") fail();
      return [text(key), child(key)];
    }));
  }
  const result = visit(input, 0);
  if (Buffer.byteLength(JSON.stringify(result)) > maxPayload) fail();
  if (kind === "catalog" && (!Array.isArray(result) || result.length > 128 ||
      new Set(result).size !== result.length || result.some(v => typeof v !== "string" ||
        !/^[a-z][a-z0-9_-]{0,30}\.[a-z][a-z0-9_-]{0,30}$/.test(v)))) fail();
  return result;
}

/** Prefix for an authorized host's retention sweep. It grants no access. */
export function selectionPrefix(ctx: Pick<Context, "scope" | "sessionId">) {
  const { application, tenant, principal } = ctx.scope;
  const id = digest([field(application, 512), field(tenant, 512), field(principal, 512), field(ctx.sessionId)]);
  return "selection:v1:" + id + ":";
}

/** Keep one conditional record per named input. The loader must be a read-only operation. */
export function createSelectionCache(records: Pick<SessionRecords, "get" | "cas">, deployment: string) {
  field(deployment);
  async function read(ctx: Context, key: SelectionKey, kind: Kind, load: Load<unknown>): Promise<unknown> {
    const { signal } = ctx;
    try {
      signal.throwIfAborted();
      const { name, lifetime, revision } = key;
      if (!/^[a-z][a-z0-9_.-]{0,63}$/.test(field(name, 64)) || (lifetime !== "session" && lifetime !== "turn")) fail();
      const slot = selectionPrefix(ctx) + digest([kind, name]);
      const operation = digest([slot, deployment, field(revision), lifetime, lifetime === "turn" ? field(ctx.turnId) : ""]);
      function decode(raw: string) {
        if (typeof raw !== "string" || Buffer.byteLength(raw) > maxPayload + 70) fail();
        const pair: unknown = JSON.parse(raw);
        if (!Array.isArray(pair) || pair.length !== 2 ||
            typeof pair[0] !== "string" || !/^[a-f0-9]{64}$/.test(pair[0])) fail();
        return { operation: pair[0], data: copy(pair[1], kind) };
      }
      const entry = await records.get(slot);
      signal.throwIfAborted();
      if (entry) {
        const previous = decode(entry.value);
        if (previous.operation === operation) return previous.data;
      }
      const data = copy(await load({ operation, signal }), kind);
      signal.throwIfAborted();
      const written = await records.cas(slot, entry?.version ?? null, JSON.stringify([operation, data]));
      signal.throwIfAborted();
      if (written.ok === true) return data;
      if (written.ok !== false) fail();
      const winner = await records.get(slot);
      signal.throwIfAborted();
      if (!winner) fail();
      const committed = decode(winner.value);
      if (committed.operation !== operation) fail();
      return committed.data;
    } catch { return fail(); }
  }

  return {
    /** Check the application's expected data shape before use, even on hits. */
    read(ctx: Context, key: SelectionKey, load: Load<unknown>) {
      return read(ctx, key, "data", load);
    },
    /** Filter fresh entries. The native runtime checks discovery and execution independently. */
    async catalog(ctx: Context, key: SelectionKey, entries: readonly CatalogEntry[], load: Load<readonly string[]>) {
      const names = new Set(await read(ctx, key, "catalog", load) as string[]);
      return entries.filter(entry => names.has(entry.namespace + "." + entry.tool.name));
    },
  };
}
