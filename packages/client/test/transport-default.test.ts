/**
 * @ever-zero/client · src/transport.ts — the DEFAULT platform-`fetch` transport (P8/P9/P11).
 *
 * Feature: 040-client-sdk. The existing suites inject the in-process fake transport, so the REAL
 * default `createDefaultTransport` (the wire seam every higher method delegates to when the host does
 * NOT swap it — see `client.ts` line ~58) was unexercised. This suite drives that real seam directly
 * over a STUBBED global `fetch` (no network, fully deterministic, creds-free), asserting:
 *  - URL construction: baseUrl + path + the `?audience=` projection selector + extra query (P11);
 *  - by-name credential attachment as `authorization: Bearer …`, and OMISSION when undefined (P9);
 *  - the one-shot `request()` happy path, body JSON-encoding, header lower-casing, and the
 *    non-JSON-body → `body: undefined` fallback;
 *  - typed failure mapping (transport vs aborted) and pre-dispatch abort (P5: never swallowed);
 *  - the streaming `open()` newline-delimited JSON framing, the no-body and aborted-stream paths.
 *
 * These are the production code paths `createEverClient` runs against a live deployment; the stub only
 * replaces the OS network boundary, so the assertions are about REAL transport behavior.
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import {
  createDefaultTransport,
  ClientTransportRef,
  type DefaultTransportOptions,
} from "../src/transport.js";
import type { TransportEvent, TransportRequest } from "../src/index.js";
import type { EverClientError } from "../src/errors.js";

const BASE = "https://deploy.example.test";

/** Build options with a (possibly undefined) credential and optional static headers. */
function opts(
  over: Partial<DefaultTransportOptions> = {},
): DefaultTransportOptions {
  return {
    baseUrl: BASE,
    resolveCredential: () => undefined,
    ...over,
  };
}

/** A minimal JSON `Response` stand-in (the parts the transport reads). */
function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string>; nonJson?: boolean } = {},
): Response {
  const headers = new Headers(init.headers ?? { "content-type": "application/json" });
  return {
    status: init.status ?? 200,
    headers,
    json: async () => {
      if (init.nonJson) throw new Error("not json");
      return body;
    },
  } as unknown as Response;
}

/** A streaming `Response` whose body yields the given UTF-8 chunks once, then closes. */
function streamResponse(chunks: string[], init: { noBody?: boolean } = {}): Response {
  const enc = new TextEncoder();
  let i = 0;
  const reader = {
    read: async () => {
      if (i < chunks.length) return { done: false, value: enc.encode(chunks[i++]) };
      return { done: true, value: undefined };
    },
  };
  return {
    status: 200,
    headers: new Headers(),
    body: init.noBody ? null : { getReader: () => reader },
  } as unknown as Response;
}

async function drain(it: AsyncIterable<TransportEvent>): Promise<TransportEvent[]> {
  const out: TransportEvent[] = [];
  for await (const ev of it) out.push(ev);
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ClientTransportRef — the locally-minted swappable seam token (P8)", () => {
  it("is a real defineToken ref with the dotted-lowercase contract id", () => {
    // The token is CLIENT-INTERNAL (minted via @ever-zero/plugin defineToken), not kernel-resolved.
    expect(ClientTransportRef).toBeTruthy();
    const id = (ClientTransportRef as unknown as { id?: string }).id;
    expect(id).toBe("ever.client.transport");
  });
});

describe("createDefaultTransport.request — stable URL + creds + typed result (P8/P9/P11)", () => {
  it("builds baseUrl + path + ?audience= + query and returns status/headers/body", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ ok: 1 }, { status: 201, headers: { "x-trace": "abc" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const t = createDefaultTransport(opts());
    const req: TransportRequest = {
      method: "GET",
      path: "/careers",
      audience: "json",
      query: { page: 2, draft: true },
    };
    const res = await t.request(req);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = new URL(fetchMock.mock.calls[0][0] as string);
    expect(calledUrl.origin + calledUrl.pathname).toBe(`${BASE}/careers`);
    expect(calledUrl.searchParams.get("audience")).toBe("json");
    expect(calledUrl.searchParams.get("page")).toBe("2");
    expect(calledUrl.searchParams.get("draft")).toBe("true");

    expect(res.status).toBe(201);
    expect(res.headers["x-trace"]).toBe("abc");
    expect(res.body).toEqual({ ok: 1 });
  });

  it("attaches the by-name credential as `authorization: Bearer …` only when present (P9)", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);

    // No credential → no authorization header.
    await createDefaultTransport(opts()).request({ method: "GET", path: "/", audience: "html" });
    let init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();

    // Resolved credential → Bearer header (secret read lazily from the resolver, never stored).
    fetchMock.mockClear();
    await createDefaultTransport(opts({ resolveCredential: () => "s3cr3t" })).request({
      method: "GET",
      path: "/",
      audience: "html",
    });
    init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer s3cr3t");
  });

  it("merges static + per-request headers and JSON-encodes a POST body", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);

    const t = createDefaultTransport(opts({ headers: { "x-static": "1", "x-both": "static" } }));
    await t.request({
      method: "POST",
      path: "/api/jobs",
      audience: "json",
      headers: { "x-req": "2", "x-both": "req" },
      body: { title: "eng" },
    });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(init.method).toBe("POST");
    expect(headers["x-static"]).toBe("1");
    expect(headers["x-req"]).toBe("2");
    // per-request overrides static on conflict (spread order).
    expect(headers["x-both"]).toBe("req");
    expect(init.body).toBe(JSON.stringify({ title: "eng" }));
  });

  it("returns body:undefined when the response is not JSON (no throw, P5)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(undefined, { nonJson: true })));
    const res = await createDefaultTransport(opts()).request({
      method: "GET",
      path: "/",
      audience: "html",
    });
    expect(res.body).toBeUndefined();
    expect(res.status).toBe(200);
  });

  it("throws a typed `aborted` error when the signal is already aborted before dispatch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(
      createDefaultTransport(opts()).request({
        method: "GET",
        path: "/",
        audience: "html",
        signal: ctrl.signal,
      }),
    ).rejects.toMatchObject({ code: "aborted" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps a fetch rejection to a typed `transport` error (never opaque, P5)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }));
    await expect(
      createDefaultTransport(opts()).request({ method: "GET", path: "/", audience: "html" }),
    ).rejects.toMatchObject({ code: "transport", message: expect.stringContaining("ECONNREFUSED") });
  });

  it("maps a fetch rejection during an in-flight abort to a typed `aborted` error", async () => {
    const ctrl = new AbortController();
    vi.stubGlobal("fetch", vi.fn(async () => {
      ctrl.abort();
      throw new Error("aborted by signal");
    }));
    await expect(
      createDefaultTransport(opts()).request({
        method: "GET",
        path: "/",
        audience: "html",
        signal: ctrl.signal,
      }),
    ).rejects.toMatchObject({ code: "aborted" });
  });
});

describe("createDefaultTransport.open — newline-delimited JSON stream framing (P5/P8)", () => {
  it("yields each NDJSON line as a parsed TransportEvent across chunk boundaries", async () => {
    // Two events split across three chunks (a line straddles a chunk boundary).
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        streamResponse([
          '{"kind":"chunk","value":"a"}\n{"kind":"ch',
          'unk","value":"b"}\n',
          '{"kind":"final","value":"done"}\n',
        ]),
      ),
    );
    const events = await drain(
      createDefaultTransport(opts()).open({ method: "GET", path: "/s", audience: "json" }),
    );
    expect(events).toEqual([
      { kind: "chunk", value: "a" },
      { kind: "chunk", value: "b" },
      { kind: "final", value: "done" },
    ]);
  });

  it("ignores blank lines between events", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => streamResponse(['{"kind":"chunk","value":1}\n\n  \n{"kind":"final","value":2}\n'])),
    );
    const events = await drain(
      createDefaultTransport(opts()).open({ method: "GET", path: "/s", audience: "json" }),
    );
    expect(events.map((e) => (e as { value: unknown }).value)).toEqual([1, 2]);
  });

  it("yields a single typed `aborted` error event when aborted before dispatch (no final)", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const ctrl = new AbortController();
    ctrl.abort();
    const events = await drain(
      createDefaultTransport(opts()).open({
        method: "GET",
        path: "/s",
        audience: "json",
        signal: ctrl.signal,
      }),
    );
    expect(events).toHaveLength(1);
    expect((events[0] as { kind: string }).kind).toBe("error");
    expect(((events[0] as { error: EverClientError }).error).code).toBe("aborted");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("emits a typed `transport` error event when fetch rejects (not aborted)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("dns fail");
    }));
    const events = await drain(
      createDefaultTransport(opts()).open({ method: "GET", path: "/s", audience: "json" }),
    );
    expect(events).toHaveLength(1);
    expect(((events[0] as { error: EverClientError }).error).code).toBe("transport");
  });

  it("emits a typed `aborted` error event when fetch rejects during an in-flight abort", async () => {
    const ctrl = new AbortController();
    vi.stubGlobal("fetch", vi.fn(async () => {
      ctrl.abort();
      throw new Error("aborted");
    }));
    const events = await drain(
      createDefaultTransport(opts()).open({
        method: "GET",
        path: "/s",
        audience: "json",
        signal: ctrl.signal,
      }),
    );
    expect(((events[0] as { error: EverClientError }).error).code).toBe("aborted");
  });

  it("emits a typed `transport` error event when the response has no body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => streamResponse([], { noBody: true })));
    const events = await drain(
      createDefaultTransport(opts()).open({ method: "GET", path: "/s", audience: "json" }),
    );
    expect(events).toHaveLength(1);
    expect(((events[0] as { error: EverClientError }).error).code).toBe("transport");
    expect(((events[0] as { error: EverClientError }).error).message).toMatch(/no body/i);
  });

  it("emits a typed `aborted` error event when the reader.read() throws mid-stream", async () => {
    const enc = new TextEncoder();
    let first = true;
    const reader = {
      read: async () => {
        if (first) {
          first = false;
          return { done: false, value: enc.encode('{"kind":"chunk","value":1}\n') };
        }
        throw new Error("reader exploded");
      },
    };
    vi.stubGlobal("fetch", vi.fn(async () => ({
      status: 200,
      headers: new Headers(),
      body: { getReader: () => reader },
    } as unknown as Response)));

    const events = await drain(
      createDefaultTransport(opts()).open({ method: "GET", path: "/s", audience: "json" }),
    );
    // first line parsed, then a typed aborted error (read failure → aborted per the impl).
    expect((events[0] as { kind: string }).kind).toBe("chunk");
    expect(((events[1] as { error: EverClientError }).error).code).toBe("aborted");
  });

  it("attaches the credential + body on the streaming path too (P9)", async () => {
    const fetchMock = vi.fn(async () => streamResponse(['{"kind":"final","value":0}\n']));
    vi.stubGlobal("fetch", fetchMock);
    await drain(
      createDefaultTransport(opts({ resolveCredential: () => "tok" })).open({
        method: "POST",
        path: "/s",
        audience: "json",
        body: { q: 1 },
      }),
    );
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(init.body).toBe(JSON.stringify({ q: 1 }));
  });
});
