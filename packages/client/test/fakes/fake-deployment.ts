/**
 * @ever-zero/client · U2 (Phase A setup) — a deterministic, creds-free in-memory FAKE deployment + an
 * in-process ClientTransport built on it.
 *
 * Feature: 040-client-sdk (T006). This is TEST INFRASTRUCTURE, never shipped: it stands in for a
 * running Ever Zero deployment's STABLE bi-modal surfaces so every Phase B assertion is offline and
 * deterministic — NO network, NO model, NO secret (repo standard; P9 creds-free default).
 *
 * It models the parts of a deployment the SDK consumes:
 *   - a four-audience responder (html/markdown/json/mcp) where every audience is a PROJECTION of
 *     ONE fixed plan per intent (NFR-001 — never a fifth, SDK-only shape);
 *   - a fake session store (open / resume / close BY ID; resuming never forks the conversation);
 *   - a scripted incremental stream (one-or-more chunks then EXACTLY one terminal final);
 *   - scripted structured errors (unauthorized 401 / not-found 404 / audience-unsupported 406).
 *
 * The in-process transport (`createInProcessTransport`) satisfies the contract's `ClientTransport`
 * seam (P8) so a client can swap it in WITHOUT changing call sites. It is intentionally typed
 * against the public @ever-zero/client surface so the fake and the real package stay byte-aligned.
 */

import type {
  Audience,
  ClientTransport,
  TransportEvent,
  TransportRequest,
  TransportResponse,
} from "@ever-zero/client";

/** A request the fake deployment answers (the subset of the wire request it needs). */
export interface FakeRequest {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly audience: Audience;
  readonly query?: Readonly<Record<string, string | number | boolean>>;
  readonly body?: unknown;
}

/** A scripted wire response (mirrors the contract's TransportResponse shape). */
export interface FakeResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

/** A fake, runtime-owned session handle the SDK references by id. */
export interface FakeSession {
  readonly id: string;
}

/** Construction options for the fake deployment. */
export interface FakeDeploymentOptions {
  /** Which audiences this deployment projects. Defaults to all four. */
  readonly audiences?: readonly Audience[];
  /** Deterministic seed for ids/provenance. Defaults to a fixed value (offline determinism). */
  readonly seed?: number;
}

/** The deterministic in-memory fake deployment. */
export interface FakeDeployment {
  readonly baseUrl: string;
  readonly audiences: readonly Audience[];

  /** Stable plan key for an intent (a path), independent of audience (NFR-001). */
  planKeyFor(resource: { path: string }): string;
  /** Extract the plan key a scripted response was projected from (NFR-001 assertion hook). */
  planKeyOf(res: FakeResponse): string | undefined;

  /** Answer one request as the chosen audience projection of the underlying plan. */
  respond(req: FakeRequest): Promise<FakeResponse>;
  /** Stream one turn: one-or-more chunks then EXACTLY one terminal final. */
  streamTurn(req: FakeRequest): AsyncIterable<TransportEvent>;

  /** Open a new durable session with a stable id. */
  openSession(): FakeSession;
  /** Resume an existing conversation BY ID — never forks a new one. */
  resumeSession(id: string): FakeSession;
  /** Release a session handle (idempotent; does not throw for an unknown id). */
  closeSession(id: string): void;
}

/** A custom header the json projection carries provenance under (deterministic, inert). */
const PROVENANCE_HEADER = "x-ever-provenance";
/** A header carrying the plan key behind a projection (the NFR-001 assertion hook). */
const PLAN_HEADER = "x-ever-plan";

/** Paths the fake treats as guarded (scripted 401) — exercises the unauthorized error code. */
const GUARDED_PATHS = new Set<string>(["/secret"]);
/**
 * The conventional stable path a durable SESSION turn addresses (POST). Recognized as a real intent
 * so `session.send`/`session.stream` round-trip over the fake without a per-call ResourceRef.
 */
export const SESSION_TURN_PATH = "/api/session";
/** Paths the fake recognizes as real intents (anything else → scripted 404). */
const KNOWN_PATHS = new Set<string>(["/careers", "/secret", "/api/jobs", SESSION_TURN_PATH]);

const DEFAULT_AUDIENCES: readonly Audience[] = ["html", "markdown", "json", "mcp"];

/** A stable, deterministic plan key for an intent path (offline; no randomness). */
function planKey(path: string): string {
  return `plan:${path}`;
}

/**
 * Project ONE fixed plan (keyed by intent) into the requested audience. Every audience is a
 * projection of the SAME plan key — the SAME-plan-behind-all-audiences invariant (NFR-001).
 */
function project(audience: Audience, key: string, path: string): unknown {
  switch (audience) {
    case "html":
      return `<main data-plan="${key}"><h1>${path}</h1></main>`;
    case "markdown":
      return `# ${path}\n\n<!-- ${key} -->\n`;
    case "json":
      // Shaped like a branded core Output payload: { plan, schema }. Inert, never executed.
      return {
        plan: { type: "page", props: { path }, children: [] },
        schema: { "~standard": { version: 1, vendor: "fake", validate: () => ({ value: null }) } },
      };
    case "mcp":
      // The MCP projection — tools/resources/prompts, still inert.
      return { resources: [{ uri: `ever://${path}`, plan: key }], tools: [], prompts: [] };
  }
}

/**
 * Build the deterministic, creds-free fake deployment. All behavior is a pure function of the
 * request + options — no clock, no network, no randomness beyond a monotonic session counter.
 */
export function createFakeDeployment(options: FakeDeploymentOptions = {}): FakeDeployment {
  const audiences = options.audiences ?? DEFAULT_AUDIENCES;
  const seed = options.seed ?? 1;
  const baseUrl = "http://localhost:3000";

  // The fake session store: id → handle. Resuming an existing id returns the SAME handle.
  const sessions = new Map<string, FakeSession>();
  let sessionCounter = 0;

  function makeSessionId(): string {
    sessionCounter += 1;
    return `sess_${seed}_${sessionCounter}`;
  }

  function respondSync(req: FakeRequest): FakeResponse {
    // 404: an unknown intent path — never a fabricated response (P5).
    if (!KNOWN_PATHS.has(req.path)) {
      return {
        status: 404,
        headers: {},
        body: { code: "not-found", message: `no such resource: ${req.path}` },
      };
    }
    // 401: a guarded path with no resolved credential.
    if (GUARDED_PATHS.has(req.path)) {
      return {
        status: 401,
        headers: {},
        body: { code: "unauthorized", message: `auth required for ${req.path}` },
      };
    }
    // 406: the deployment does not project the requested audience.
    if (!audiences.includes(req.audience)) {
      return {
        status: 406,
        headers: {},
        body: {
          code: "audience-unsupported",
          message: `audience ${req.audience} not projected by this deployment`,
        },
      };
    }
    const key = planKey(req.path);
    return {
      status: 200,
      headers: {
        [PLAN_HEADER]: key,
        [PROVENANCE_HEADER]: JSON.stringify({ dataVersion: `v${seed}`, cacheHit: false }),
      },
      body: project(req.audience, key, req.path),
    };
  }

  return {
    baseUrl,
    audiences,

    planKeyFor(resource) {
      return planKey(resource.path);
    },
    planKeyOf(res) {
      return res.headers[PLAN_HEADER];
    },

    respond(req) {
      return Promise.resolve(respondSync(req));
    },

    async *streamTurn(req) {
      const res = respondSync(req);
      if (res.status !== 200) {
        const err = res.body as { code: string; message: string };
        const event: TransportEvent = {
          kind: "error",
          error: { code: err.code, message: err.message, status: res.status },
        };
        yield event;
        return;
      }
      // Scripted incremental chunks, then EXACTLY one terminal final.
      const key = planKey(req.path);
      const chunkA: TransportEvent = { kind: "chunk", value: { patch: { plan: key, step: 1 } } };
      const chunkB: TransportEvent = { kind: "chunk", value: { patch: { plan: key, step: 2 } } };
      yield chunkA;
      yield chunkB;
      const finalEvent: TransportEvent = {
        kind: "final",
        // The scripted final value is a branded-Output-shaped payload (lowers to a core Delta).
        value: {
          plan: { type: "page", props: { path: req.path }, children: [] },
          schema: { "~standard": { version: 1, vendor: "fake", validate: () => ({ value: null }) } },
        },
      };
      yield finalEvent;
    },

    openSession() {
      const id = makeSessionId();
      const handle: FakeSession = { id };
      sessions.set(id, handle);
      return handle;
    },
    resumeSession(id) {
      const existing = sessions.get(id);
      if (existing) return existing;
      // Resuming an id the store never minted still references THAT id (it does not fork a new one).
      const handle: FakeSession = { id };
      sessions.set(id, handle);
      return handle;
    },
    closeSession(id) {
      sessions.delete(id);
    },
  };
}

/**
 * Wrap a fake deployment as an in-process `ClientTransport` (P8). Substituting this for the default
 * HTTP transport leaves every call site unchanged — the load-bearing seam-swap property.
 */
export function createInProcessTransport(deployment: FakeDeployment): ClientTransport {
  return {
    async request(req: TransportRequest): Promise<TransportResponse> {
      const res = await deployment.respond({
        method: req.method,
        path: req.path,
        audience: req.audience,
        ...(req.query !== undefined ? { query: req.query } : {}),
        ...(req.body !== undefined ? { body: req.body } : {}),
      });
      return { status: res.status, headers: res.headers, body: res.body };
    },
    open(req: TransportRequest): AsyncIterable<TransportEvent> {
      return deployment.streamTurn({
        method: req.method,
        path: req.path,
        audience: req.audience,
        ...(req.query !== undefined ? { query: req.query } : {}),
        ...(req.body !== undefined ? { body: req.body } : {}),
      });
    },
  };
}
