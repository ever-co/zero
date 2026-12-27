/**
 * @ever-zero/plugin-runtime-eve · test/eve-client-adapter.test.ts — U4 (service): the ADAPTER half of
 * `loadEveClient` (the `adaptClient` + `methodOf` internals), which `test/eve-client.test.ts` cannot
 * reach because the OPTIONAL `eve` peer is NOT installed in this worktree (so the real dynamic import
 * always fails there). Here we MOCK only the optional `eve/client` module with a FAKE that mirrors
 * Eve's documented public surface (a `Client` constructor exposing `createSession`/`session`,
 * per-session `stream`, and `health`/`info`), then drive the REAL exported `loadEveClient` so the
 * adapter code under test runs end-to-end against the shadow {@link EveClientApi}.
 *
 * What this pins (FR-002/FR-003/NFR-005/NFR-006):
 *   - the success path of `loadEveClient` (Client constructed with baseUrl + by-name headers);
 *   - `adaptClient.createSession` reads the session id off the raw session, falls back to the passed
 *     id (then to the literal default) when absent, and prefers `createSession` but falls back to
 *     `session`;
 *   - the adapted session `stream(opts)` forwards to the raw session's `stream` and yields its events;
 *   - `adaptClient.health` maps `{ok:false}`/`{ok:true}`/`undefined` result + swallows a throwing
 *     probe to `{ok:false}` (honest-seams), and falls back from `health` to `info`;
 *   - the typed `EveClientUnavailableError` (NFR-006) fires when the module exposes no `Client`, when
 *     the Client exposes neither `createSession` nor `session`, and when a session exposes no `stream`.
 *
 * Creds-free + offline: no real `eve`, no network, no model — the FAKE module IS the boundary.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { loadEveClient, EveClientUnavailableError } from "../src/index.js";
import type { EveEvent } from "../src/service/eve-client.js";

// Per-test knobs the hoisted factory reads. `vi.mock` is hoisted above imports, so the factory must
// pull its behavior from a hoisted holder we mutate per test (vi.hoisted keeps it above the imports).
const knobs = vi.hoisted(() => ({
  /** Which session-open method the Client exposes. */
  sessionMethod: "createSession" as "createSession" | "session" | "none",
  /** Whether the opened session exposes a `stream`. */
  sessionHasStream: true,
  /** When true, createSession resolves a NON-object (null) session (drives methodOf's null/non-object arm). */
  sessionIsNonObject: false,
  /** The `id` the raw session reports (null → omit the property entirely). */
  rawSessionId: "srv-123" as string | null,
  /** The health/info method the Client exposes. */
  healthMethod: "health" as "health" | "info" | "none",
  /** What the health/info probe resolves to (or "throw" to reject). */
  healthResult: { ok: true } as Record<string, unknown> | undefined | "throw",
  /** Captured constructor options for assertions. */
  ctorOptions: undefined as { baseUrl: string; headers?: Record<string, string> } | undefined,
  /** Captured stream() options for assertions. */
  streamOptions: undefined as unknown,
  /** Scripted events the session stream yields. */
  events: [] as EveEvent[],
}));

vi.mock("eve/client", () => {
  function buildSession(passedId?: string): Record<string, unknown> {
    const session: Record<string, unknown> = {};
    if (knobs.rawSessionId !== null) session["id"] = knobs.rawSessionId;
    if (knobs.sessionHasStream) {
      session["stream"] = (opts: unknown): AsyncIterable<EveEvent> => {
        knobs.streamOptions = opts;
        const events = knobs.events;
        return {
          async *[Symbol.asyncIterator]() {
            for (const e of events) yield e;
          },
        };
      };
    }
    // keep passedId referenced so id-fallback semantics are exercised honestly
    void passedId;
    return session;
  }

  // A FAITHFUL structural fake: only the methods the knobs say the Client exposes are PRESENT
  // (the product `methodOf` reads them by `typeof === "function"`, so an absent method must be a
  // missing property, not a function that returns undefined). The constructor builds the instance
  // shape per-knob, mirroring how different eve versions expose `createSession` vs `session`, etc.
  function Client(this: Record<string, unknown>, options: {
    baseUrl: string;
    headers?: Record<string, string>;
  }): void {
    knobs.ctorOptions = options;
    if (knobs.sessionMethod === "createSession") {
      this["createSession"] = (id?: string): Promise<Record<string, unknown> | null> =>
        Promise.resolve(knobs.sessionIsNonObject ? null : buildSession(id));
    } else if (knobs.sessionMethod === "session") {
      this["session"] = (id?: string): Promise<Record<string, unknown> | null> =>
        Promise.resolve(knobs.sessionIsNonObject ? null : buildSession(id));
    }
    const probe = (): Promise<Record<string, unknown> | undefined> =>
      knobs.healthResult === "throw"
        ? Promise.reject(new Error("probe boom"))
        : Promise.resolve(knobs.healthResult);
    if (knobs.healthMethod === "health") this["health"] = probe;
    else if (knobs.healthMethod === "info") this["info"] = probe;
  }

  return { Client: Client as unknown as new (o: { baseUrl: string }) => unknown };
});

function resetKnobs(): void {
  knobs.clientExport = "ctor";
  knobs.sessionMethod = "createSession";
  knobs.sessionHasStream = true;
  knobs.sessionIsNonObject = false;
  knobs.rawSessionId = "srv-123";
  knobs.healthMethod = "health";
  knobs.healthResult = { ok: true };
  knobs.ctorOptions = undefined;
  knobs.streamOptions = undefined;
  knobs.events = [];
}

afterEach(() => {
  resetKnobs();
});

describe("service/eve-client — adaptClient via loadEveClient (mocked eve/client, FR-002/NFR-005)", () => {
  it("constructs the real Client with baseUrl + by-name auth headers and adapts to the narrow shape", async () => {
    resetKnobs();
    const client = await loadEveClient({
      baseUrl: "http://eve.local/eve/v1",
      authHeaders: { Authorization: "Bearer NAME" },
    });
    expect(typeof client.createSession).toBe("function");
    expect(typeof client.health).toBe("function");
    expect(knobs.ctorOptions).toEqual({
      baseUrl: "http://eve.local/eve/v1",
      headers: { Authorization: "Bearer NAME" },
    });
  });

  it("omits headers from the Client ctor when no authHeaders are given", async () => {
    resetKnobs();
    await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    expect(knobs.ctorOptions).toEqual({ baseUrl: "http://eve.local/eve/v1" });
    expect(knobs.ctorOptions && "headers" in knobs.ctorOptions).toBe(false);
  });

  it("createSession reads the id off the raw session and the stream yields its events", async () => {
    resetKnobs();
    knobs.rawSessionId = "srv-xyz";
    knobs.events = [
      { type: "delta", data: { text: "hi" } },
      { type: "result", data: { ok: true } },
    ];
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const session = await client.createSession("ignored-when-raw-has-id");
    expect(session.id).toBe("srv-xyz");

    const seen: EveEvent[] = [];
    for await (const ev of session.stream({ message: "render /jobs" })) seen.push(ev);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.type).toBe("delta");
    expect(knobs.streamOptions).toEqual({ message: "render /jobs" });
  });

  it("falls back to the passed id when the raw session omits an id", async () => {
    resetKnobs();
    knobs.rawSessionId = null;
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const session = await client.createSession("caller-id");
    expect(session.id).toBe("caller-id");
  });

  it("falls back to the literal default id when neither raw nor caller supply one", async () => {
    resetKnobs();
    knobs.rawSessionId = null;
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const session = await client.createSession();
    expect(session.id).toBe("eve-session");
  });

  it("prefers createSession() but adapts a Client that only exposes session()", async () => {
    resetKnobs();
    knobs.sessionMethod = "session";
    knobs.rawSessionId = "from-session-method";
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const session = await client.createSession();
    expect(session.id).toBe("from-session-method");
  });

  it("health maps an explicit ok:false result", async () => {
    resetKnobs();
    knobs.healthResult = { ok: false, info: "down" };
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const health = await client.health();
    expect(health.ok).toBe(false);
    expect(health.info).toEqual({ ok: false, info: "down" });
  });

  it("health maps an ok:true result and carries the info payload", async () => {
    resetKnobs();
    knobs.healthResult = { ok: true, version: "eve-9" };
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const health = await client.health();
    expect(health.ok).toBe(true);
    expect(health.info).toEqual({ ok: true, version: "eve-9" });
  });

  it("health treats an undefined probe result as ok:true with no info (lenient-ready)", async () => {
    resetKnobs();
    knobs.healthResult = undefined;
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const health = await client.health();
    expect(health.ok).toBe(true);
    expect(health.info).toBeUndefined();
  });

  it("health falls back from health() to info()", async () => {
    resetKnobs();
    knobs.healthMethod = "info";
    knobs.healthResult = { ok: true, via: "info" };
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const health = await client.health();
    expect(health.ok).toBe(true);
    expect(health.info).toEqual({ ok: true, via: "info" });
  });

  it("health swallows a throwing probe to ok:false (honest-seams, NFR-006)", async () => {
    resetKnobs();
    knobs.healthResult = "throw";
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const health = await client.health();
    expect(health.ok).toBe(false);
    expect(health.info).toBeUndefined();
  });

  it("health reports ok:false when the Client exposes neither health() nor info()", async () => {
    resetKnobs();
    knobs.healthMethod = "none";
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const health = await client.health();
    expect(health.ok).toBe(false);
  });
});

describe("service/eve-client — typed diagnostics on incompatible shapes (NFR-006)", () => {
  // NOTE: the "module exports no Client constructor" branch is pinned in eve-client-no-ctor.test.ts,
  // which mocks `eve/client` to a Client-less module for the WHOLE file (the vi.mock factory commits
  // to one module shape on first import, so that branch needs its own file).

  it("throws a typed diagnostic when the Client exposes neither createSession() nor session()", async () => {
    resetKnobs();
    knobs.sessionMethod = "none";
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    await expect(client.createSession()).rejects.toBeInstanceOf(EveClientUnavailableError);
    await expect(client.createSession()).rejects.toThrow(/createSession\(\)\/session\(\)/i);
  });

  it("throws a typed diagnostic when the opened session exposes no stream()", async () => {
    resetKnobs();
    knobs.sessionHasStream = false;
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const session = await client.createSession("s1");
    expect(() => session.stream({ message: "x" })).toThrow(EveClientUnavailableError);
    expect(() => session.stream({ message: "x" })).toThrow(/no stream\(\)/i);
  });

  it("handles a NON-OBJECT (null) raw session: id falls back + stream() fails typed (methodOf null arm)", async () => {
    // createSession resolves `null` (a non-object session) → the id-derivation falls back to the passed
    // id, and methodOf(null, "stream") returns undefined via its `obj === null` arm → the typed throw.
    resetKnobs();
    knobs.sessionIsNonObject = true;
    const client = await loadEveClient({ baseUrl: "http://eve.local/eve/v1" });
    const session = await client.createSession("fallback-id");
    // The id fell back to the passed id (no `id` could be read off a null raw session).
    expect(session.id).toBe("fallback-id");
    // stream() throws the typed incompatible-version error (methodOf returned undefined for null).
    expect(() => session.stream({ message: "x" })).toThrow(EveClientUnavailableError);
    expect(() => session.stream({ message: "x" })).toThrow(/no stream\(\)/i);
  });
});
