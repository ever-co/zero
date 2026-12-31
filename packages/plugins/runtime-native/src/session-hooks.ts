/** 059 FR-016. At-least-once delivery for one authorized subscriber on a committed session feed. */
import { createHash, randomUUID } from "node:crypto";
import type { SessionRecords } from "./records.js";
import type { NativeSessionScope } from "./sessions.js";
import { sessionAddress, sessionEventKinds, type SessionEvent, type SessionEventPage } from "./session-events.js";

export interface SessionHook {
  readonly scope: NativeSessionScope;
  readonly sessionId: string;
  /** A host-selected subscription name. Changing it starts an independent cursor. */
  readonly name: string;
  readonly records: Pick<SessionRecords, "get" | "cas">;
  readonly source: {
    readEvents(scope: NativeSessionScope, sessionId: string, after: number, limit: number):
      SessionEventPage | Promise<SessionEventPage>;
  };
  authorize(scope: NativeSessionScope, sessionId: string, name: string): boolean | Promise<boolean>;
  handle(event: SessionEvent, idempotencyKey: string): "ack" | "retry" | Promise<"ack" | "retry">;
}

export type HookResult = "idle" | "busy" | "ack" | "retry";
const lease = 30_000;

function fail(): never { throw new Error("Session hook unavailable"); }
function checkpoint(value: string) {
  const match = /^(0|[1-9]\d{0,15}):(0|[1-9]\d{0,15}):([a-f0-9]{32})$/.exec(value);
  if (!match || !Number.isSafeInteger(Number(match[1])) || !Number.isSafeInteger(Number(match[2]))) fail();
  return { cursor: Number(match[1]), until: Number(match[2]) };
}

function snapshot(page: SessionEventPage, cursor: number): SessionEvent | undefined {
  if (!Array.isArray(page.events) || !Number.isSafeInteger(page.tail) || page.tail < cursor ||
      page.events.length !== Math.min(page.tail - cursor, 1) || page.cursor !== cursor + page.events.length) fail();
  if (!page.events.length) return undefined;
  const { sequence, kind, revision, turn } = page.events[0]!;
  if (sequence !== cursor + 1 || !sessionEventKinds.includes(kind) || !Number.isSafeInteger(revision) || revision < 1) fail();
  const scoped = kind.startsWith("turn.") || kind.startsWith("input.");
  if (scoped ? !Number.isInteger(turn) || turn! < 1 || turn! > 100 : turn !== undefined) fail();
  return Object.freeze({ sequence, revision, kind, ...(scoped && { turn }) });
}

/** Poll one occurrence. Reuse an independent durable checkpoint store across workers. */
export function bindSessionHook(config: SessionHook): () => Promise<HookResult> {
  const { sessionId, name, records, source } = config;
  const { application, tenant, principal } = config.scope;
  const scope = Object.freeze({ application, tenant, principal });
  const address = sessionAddress(scope, sessionId);
  if (typeof name !== "string" || !/^[a-z][a-z0-9_.-]{0,63}$/.test(name)) fail();
  const digest = createHash("sha256").update("session-hook-v1\0").update(Buffer.from(address, "hex")).update(name).digest();
  const key = "session-hook:v1:" + digest.toString("hex");
  const authorize = config.authorize.bind(config), handle = config.handle.bind(config);
  async function check() { if (await authorize(scope, sessionId, name) !== true) fail(); }
  return async () => {
    try {
      await check();
      const prior = await records.get(key);
      await check();
      const { cursor, until } = prior ? checkpoint(prior.value) : { cursor: 0, until: 0 };
      if (until > Date.now()) return "busy";
      const read = async () => snapshot(await source.readEvents(scope, sessionId, cursor, 1), cursor);
      const event = await read();
      await check();
      if (!event) return "idle";
      const deadline = Date.now() + lease;
      const token = randomUUID().replaceAll("-", "");
      const claim = await records.cas(key, prior?.version ?? null, cursor + ":" + deadline + ":" + token);
      if (!claim.ok) { await check(); return "busy"; }
      const sequence = Buffer.alloc(8);
      sequence.writeBigUInt64BE(BigInt(event.sequence));
      const operation = createHash("sha256").update(digest).update(sequence).digest("hex");
      async function current() {
        await check();
        const latest = await read();
        if (!latest || latest.sequence !== event!.sequence || latest.revision !== event!.revision ||
            latest.kind !== event!.kind || latest.turn !== event!.turn) fail();
        await check();
        if (Date.now() >= deadline) fail();
      }
      await current();
      let result: "ack" | "retry" = "retry";
      try { if (await handle(event, operation) === "ack") result = "ack"; }
      catch { /* Retry without exposing callback diagnostics. */ }
      await current();
      const next = result === "ack" ? event.sequence : cursor;
      if (!(await records.cas(key, claim.version, next + ":0:" + token)).ok) fail();
      return result;
    } catch { return fail(); }
  };
}
