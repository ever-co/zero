/**
 * @ever-zero/client · branch closure.
 *
 * Drives the last uncovered REAL branches across the client surface with the in-process fake
 * deployment (no network, no model, no secret — repo creds-free standard, P9). Each assertion
 * exercises genuine observable behavior:
 *   - stream.ts: seed/startIndex query forwarding, request body, a SECOND terminal final (malformed
 *     guard, P5), a wire `error` event re-thrown, and abort DURING iteration (no fabricated final);
 *   - turn.ts:   non-object error body fallback, malformed/absent provenance header, abort-before-
 *     dispatch, and the structured-error code/message lift;
 *   - session.ts: the no-`crypto` fresh-id fallback, and send/stream audience+seed+signal+startIndex
 *     plumbing through a durable session;
 *   - validate.ts: the looks-like-a-secret-VALUE rejections (dash/dot/slash/space and >64 length);
 *   - client.ts:  the DEFAULT transport construction path (no injected transport) + headers merge;
 *   - errors.ts:  clientError WITH an explicit status; codeForStatus wire-code fallthroughs;
 *   - auth.ts:    the optional-chain short-circuit when the host has no `process.env`.
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  createEverClient,
  type ClientTransport,
  type EverClientError,
  type ResourceRef,
  type TransportEvent,
  type TransportRequest,
  type TransportResponse,
} from "@ever-zero/client";
import { isFinal } from "@ever-zero/core";
import { makeCredentialResolver } from "../src/auth.js";
import { assertCredentialName } from "../src/validate.js";
import { clientError, codeForStatus } from "../src/errors.js";
import { raiseForStatus } from "../src/turn.js";
import {
  createFakeDeployment,
  createInProcessTransport,
} from "./fakes/fake-deployment.js";

const CAREERS: ResourceRef = { path: "/careers" };

function fakeClient() {
  return createEverClient({
    baseUrl: "http://localhost:3000",
    transport: createInProcessTransport(createFakeDeployment()),
  });
}

/** A transport whose `open` is fully scripted, so we can drive stream.ts's lowering branches. */
function scriptedTransport(events: TransportEvent[]): ClientTransport {
  return {
    request(): Promise<TransportResponse> {
      return Promise.resolve({ status: 200, headers: {}, body: { ok: true } });
    },
    async *open(): AsyncIterable<TransportEvent> {
      for (const ev of events) yield ev;
    },
  };
}

/** Capture the exact request the transport receives (asserts query/body plumbing). */
function recordingTransport(): {
  transport: ClientTransport;
  last: () => TransportRequest | undefined;
} {
  let last: TransportRequest | undefined;
  const transport: ClientTransport = {
    request(req): Promise<TransportResponse> {
      last = req;
      return Promise.resolve({ status: 200, headers: {}, body: { ok: true } });
    },
    async *open(req): AsyncIterable<TransportEvent> {
      last = req;
      yield { kind: "chunk", value: { step: 1 } };
      yield {
        kind: "final",
        value: {
          plan: { type: "page", props: {}, children: [] },
          schema: { "~standard": { version: 1, vendor: "t", validate: () => ({ value: null }) } },
        },
      };
    },
  };
  return { transport, last: () => last };
}

describe("stream.ts — query/body forwarding + terminal/error/abort branches", () => {
  it("forwards seed and startIndex into the wire query, and the body when present", async () => {
    const rec = recordingTransport();
    const client = createEverClient({ baseUrl: "http://x", transport: rec.transport });
    const session = await client.session({ resume: "sess_fixed" });
    for await (const _ of session.stream("hi", { audience: "json", seed: 7, startIndex: 3 })) {
      // drain
    }
    const req = rec.last()!;
    expect(req.query).toMatchObject({ session: "sess_fixed", seed: 7, startIndex: 3 });
    expect(req.body).toMatchObject({ input: "hi", session: "sess_fixed" });
    expect(req.method).toBe("POST");
  });

  it("re-throws a wire `error` event as the typed error it carries", async () => {
    const boom: EverClientError = { code: "transport", message: "kaboom", status: 502 };
    const client = createEverClient({
      baseUrl: "http://x",
      transport: scriptedTransport([{ kind: "error", error: boom }]),
    });
    let caught: EverClientError | undefined;
    try {
      for await (const _ of client.stream(CAREERS)) {
        // drain
      }
    } catch (err) {
      caught = err as EverClientError;
    }
    expect(caught).toEqual(boom);
  });

  it("throws 'malformed' when the stream emits a SECOND terminal final (P5)", async () => {
    const finalValue = {
      plan: { type: "page", props: {}, children: [] },
      schema: { "~standard": { version: 1, vendor: "t", validate: () => ({ value: null }) } },
    };
    const client = createEverClient({
      baseUrl: "http://x",
      transport: scriptedTransport([
        { kind: "final", value: finalValue },
        { kind: "final", value: finalValue },
      ]),
    });
    let caught: EverClientError | undefined;
    let finals = 0;
    try {
      for await (const d of client.stream(CAREERS)) {
        if (isFinal(d)) finals++;
      }
    } catch (err) {
      caught = err as EverClientError;
    }
    expect(finals).toBe(1); // the first final WAS yielded before the guard fired
    expect(caught?.code).toBe("malformed");
    expect(caught?.message).toMatch(/more than one terminal final/);
  });

  it("aborts DURING iteration: terminates 'aborted' before any final, never fabricates one", async () => {
    const controller = new AbortController();
    const finalValue = {
      plan: { type: "page", props: {}, children: [] },
      schema: { "~standard": { version: 1, vendor: "t", validate: () => ({ value: null }) } },
    };
    // First a chunk (so the loop body runs once), then the abort fires before the would-be final.
    const transport: ClientTransport = {
      request: () => Promise.resolve({ status: 200, headers: {}, body: {} }),
      async *open(): AsyncIterable<TransportEvent> {
        yield { kind: "chunk", value: { step: 1 } };
        controller.abort();
        yield { kind: "final", value: finalValue };
      },
    };
    const client = createEverClient({ baseUrl: "http://x", transport });
    let sawFinal = false;
    let caught: EverClientError | undefined;
    try {
      for await (const d of client.stream(CAREERS, { signal: controller.signal })) {
        if (isFinal(d)) sawFinal = true;
      }
    } catch (err) {
      caught = err as EverClientError;
    }
    expect(sawFinal).toBe(false);
    expect(caught?.code).toBe("aborted");
  });
});

describe("turn.ts — error-body fallback, provenance, abort, status raise", () => {
  it("falls back to a generic message when the error body is NOT a structured object", async () => {
    const transport: ClientTransport = {
      request: () => Promise.resolve({ status: 500, headers: {}, body: "plain string body" }),
      open: async function* () {},
    };
    const client = createEverClient({ baseUrl: "http://x", transport });
    let caught: EverClientError | undefined;
    try {
      await client.fetch(CAREERS);
    } catch (err) {
      caught = err as EverClientError;
    }
    expect(caught?.status).toBe(500);
    expect(caught?.message).toMatch(/request failed with status 500/);
  });

  it("lifts a valid provenance header, tolerates a malformed one, and tolerates none", async () => {
    const withProv: ClientTransport = {
      request: () =>
        Promise.resolve({
          status: 200,
          headers: { "x-ever-provenance": JSON.stringify({ dataVersion: "v9" }) },
          body: { ok: 1 },
        }),
      open: async function* () {},
    };
    const r1 = await createEverClient({ baseUrl: "http://x", transport: withProv }).fetch(CAREERS);
    expect(r1.provenance).toMatchObject({ dataVersion: "v9" });

    const badProv: ClientTransport = {
      request: () =>
        Promise.resolve({ status: 200, headers: { "x-ever-provenance": "{not json" }, body: {} }),
      open: async function* () {},
    };
    const r2 = await createEverClient({ baseUrl: "http://x", transport: badProv }).fetch(CAREERS);
    expect(r2.provenance).toEqual({});

    const noProv: ClientTransport = {
      request: () => Promise.resolve({ status: 200, headers: {}, body: {} }),
      open: async function* () {},
    };
    const r3 = await createEverClient({ baseUrl: "http://x", transport: noProv }).fetch(CAREERS);
    expect(r3.provenance).toEqual({});
  });

  it("rejects an already-aborted fetch before dispatch", async () => {
    const controller = new AbortController();
    controller.abort();
    const client = fakeClient();
    let caught: EverClientError | undefined;
    try {
      await client.fetch(CAREERS, { signal: controller.signal });
    } catch (err) {
      caught = err as EverClientError;
    }
    expect(caught?.code).toBe("aborted");
    expect(caught?.message).toMatch(/before dispatch/);
  });

  it("raiseForStatus surfaces the deployment's structured code + message", () => {
    expect(() =>
      raiseForStatus({ status: 404, headers: {}, body: { code: "not-found", message: "gone" } }),
    ).toThrow(/gone/);
  });
});

describe("session.ts — fresh-id fallback + send/stream plumbing", () => {
  it("send() defaults to the session's audience and POSTs the input + session id", async () => {
    const rec = recordingTransport();
    const client = createEverClient({
      baseUrl: "http://x",
      defaultAudience: "markdown",
      transport: rec.transport,
    });
    const session = await client.session(); // no audience override → inherits markdown
    await session.send("ping");
    const req = rec.last()!;
    expect(req.audience).toBe("markdown");
    expect(req.body).toMatchObject({ input: "ping", session: session.id });
  });

  it("close() resolves and does not throw (handle-only release)", async () => {
    const session = await fakeClient().session();
    await expect(session.close()).resolves.toBeUndefined();
  });

  it("mints a fresh id even when the host has no crypto.randomUUID (fallback path)", async () => {
    const g = globalThis as { crypto?: unknown };
    const savedCrypto = g.crypto;
    // Remove the platform crypto so freshSessionId takes the Date.now()+Math.random() branch.
    delete g.crypto;
    try {
      const a = await fakeClient().session();
      const b = await fakeClient().session();
      expect(a.id).toMatch(/^sess_/);
      expect(b.id).toMatch(/^sess_/);
      expect(a.id).not.toBe(b.id);
    } finally {
      if (savedCrypto !== undefined) g.crypto = savedCrypto;
    }
  });
});

describe("validate.ts — credential NAME hygiene rejects literal secret VALUES (P9)", () => {
  it("rejects names containing dash / dot / slash / space", () => {
    for (const bad of ["sk-live-abc", "my.token", "a/b", "has space"]) {
      expect(() => assertCredentialName(bad)).toThrow(/credential NAME/);
    }
  });

  it("rejects an over-long (>64 char) opaque token", () => {
    const longToken = "A".repeat(65);
    expect(() => assertCredentialName(longToken)).toThrow(/credential NAME/);
  });

  it("accepts a real env-var-style credential name", () => {
    expect(() => assertCredentialName("EVER_API_TOKEN")).not.toThrow();
  });
});

describe("client.ts — DEFAULT transport path (no injected transport)", () => {
  it("constructs with the built-in fetch transport + merged headers, and info() probes honestly", async () => {
    // No `transport` in config → exercises createDefaultTransport(...) with the headers merge.
    const client = createEverClient({
      baseUrl: "http://localhost:65535",
      headers: { "x-test": "1" },
    });
    const info = await client.info();
    expect(info.baseUrl).toBe("http://localhost:65535");
    // HONEST liveness (P5, FR-012): the default fetch transport tries to REACH the deployment. Port
    // 65535 has no listener → the probe fails → `healthy` is FALSE, never a fabricated `true`.
    expect(info.healthy).toBe(false);
    // Capabilities are NOT fabricated (no probe endpoint pinned): audiences omitted, mcp "unknown".
    expect(info.audiences).toBeUndefined();
    expect(info.mcp).toBe("unknown");
    // session() still works against the default transport (no network is touched for handle mint).
    const session = await client.session();
    expect(session.id).toMatch(/^sess_/);
  });
});

describe("errors.ts — status-bearing constructor + wire-code fallthrough", () => {
  it("clientError carries an explicit status when provided", () => {
    expect(clientError("not-found", "missing", 404)).toEqual({
      code: "not-found",
      message: "missing",
      status: 404,
    });
    expect(clientError("aborted", "stop")).toEqual({ code: "aborted", message: "stop" });
  });

  it("codeForStatus honors an UNDERSTOOD wire code on an unmapped status, else 'transport'", () => {
    expect(codeForStatus(599, "audience-unsupported")).toBe("audience-unsupported");
    expect(codeForStatus(599, "malformed")).toBe("malformed");
    expect(codeForStatus(599, "totally-unknown")).toBe("transport");
    expect(codeForStatus(599, undefined)).toBe("transport");
    expect(codeForStatus(403, undefined)).toBe("unauthorized");
    expect(codeForStatus(406, undefined)).toBe("audience-unsupported");
  });
});

describe("more real-branch closure (ternary false-arms + post-loop abort)", () => {
  it("client.stream forwards an explicit seed into the wire query", async () => {
    const rec = recordingTransport();
    const client = createEverClient({ baseUrl: "http://x", transport: rec.transport });
    for await (const _ of client.stream(CAREERS, { audience: "json", seed: 42 })) {
      // drain
    }
    expect(rec.last()!.query).toMatchObject({ seed: 42 });
  });

  it("session.stream forwards an explicit signal (signal-present arm)", async () => {
    const rec = recordingTransport();
    const client = createEverClient({ baseUrl: "http://x", transport: rec.transport });
    const session = await client.session({ resume: "sess_sig" });
    const controller = new AbortController();
    for await (const _ of session.stream("hi", { audience: "json", signal: controller.signal })) {
      // drain (signal never fires)
    }
    expect(rec.last()!.signal).toBe(controller.signal);
  });

  it("reasonOf: object body with NON-string code/message falls back per-field", async () => {
    // code is a number (→ undefined), message is a number (→ fallback string).
    const transport: ClientTransport = {
      request: () =>
        Promise.resolve({ status: 503, headers: {}, body: { code: 123, message: 456 } }),
      open: async function* () {},
    };
    let caught: EverClientError | undefined;
    try {
      await createEverClient({ baseUrl: "http://x", transport }).fetch(CAREERS);
    } catch (err) {
      caught = err as EverClientError;
    }
    // numeric code is ignored; numeric message falls back to the generic status message.
    expect(caught?.code).toBe("transport");
    expect(caught?.message).toMatch(/request failed with status 503/);
  });

  it("reasonOf: a null body (object-ish falsy) takes the non-object return", async () => {
    const transport: ClientTransport = {
      request: () => Promise.resolve({ status: 500, headers: {}, body: null }),
      open: async function* () {},
    };
    let caught: EverClientError | undefined;
    try {
      await createEverClient({ baseUrl: "http://x", transport }).fetch(CAREERS);
    } catch (err) {
      caught = err as EverClientError;
    }
    expect(caught?.message).toMatch(/request failed with status 500/);
  });

  it("stream post-loop abort: signal trips AFTER the last event, no final → 'aborted'", async () => {
    const controller = new AbortController();
    // An iterable whose FINAL `next()` (the one returning done) aborts the signal — so the in-loop
    // guard never sees it, and the post-loop `signal?.aborted && !sawFinal` check fires (lines 89-91).
    const transport: ClientTransport = {
      request: () => Promise.resolve({ status: 200, headers: {}, body: {} }),
      open(): AsyncIterable<TransportEvent> {
        let stage = 0;
        return {
          [Symbol.asyncIterator]() {
            return {
              next(): Promise<IteratorResult<TransportEvent>> {
                stage += 1;
                if (stage === 1) {
                  return Promise.resolve({
                    value: { kind: "chunk", value: { step: 1 } },
                    done: false,
                  });
                }
                // The terminating pull aborts BEFORE signalling done (no in-loop detection).
                controller.abort();
                return Promise.resolve({ value: undefined as never, done: true });
              },
            };
          },
        };
      },
    };
    const client = createEverClient({ baseUrl: "http://x", transport });
    let sawFinal = false;
    let caught: EverClientError | undefined;
    try {
      for await (const d of client.stream(CAREERS, { signal: controller.signal })) {
        if (isFinal(d)) sawFinal = true;
      }
    } catch (err) {
      caught = err as EverClientError;
    }
    expect(sawFinal).toBe(false);
    expect(caught?.code).toBe("aborted");
  });

  it("validate: an env-var-style name >64 chars is still rejected as a likely VALUE", () => {
    // No dash/dot/slash/space so line-32 is false; the >64 length guard (line 34) rejects it.
    const longName = "A" + "_".repeat(64); // 65 chars, matches ^[A-Za-z_][A-Za-z0-9_]*$
    expect(longName.length).toBeGreaterThan(64);
    expect(() => assertCredentialName(longName)).toThrow(/credential NAME/);
  });
});

describe("auth.ts — optional-chain short-circuit when host has no process.env", () => {
  const g = globalThis as { process?: unknown };
  let saved: unknown;
  afterEach(() => {
    if (saved !== undefined) g.process = saved;
  });

  it("returns undefined when globalThis.process is absent (no env to read)", () => {
    saved = g.process;
    // Simulate a non-Node host (browser/edge) where `process` is undefined.
    delete g.process;
    const resolve = makeCredentialResolver("SOME_NAME");
    expect(resolve()).toBeUndefined();
  });

  it("returns undefined when process exists but has no env object", () => {
    saved = g.process;
    g.process = {}; // process present, env absent → env?.[name] short-circuits
    const resolve = makeCredentialResolver("SOME_NAME");
    expect(resolve()).toBeUndefined();
  });
});
