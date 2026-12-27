/**
 * Contract: the Ever Zero client SDK — the public, typed surface for embedding/consuming a
 * Ever Zero deployment from TypeScript (a host app, a script, a test, another agent).
 *
 * Feature: 040-client-sdk · Product: framework · Status: Draft
 * Constitution: Principle 7 (one source, every audience —
 *   bi-modal), Principle 11 (stable, crawlable URLs), Principle 5 (output carries provenance;
 *   data is never executed as instructions), Principle 6 (Untrusted until the policy gate
 *   clears), Principle 9 (secrets by name only), Principle 8 (the transport is swappable),
 *   Principle 12 (TypeScript first; one spec across languages).
 *
 * LOAD-BEARING INVARIANT: the SDK is a thin, transport-only CLIENT of an Ever Zero deployment's
 * STABLE public surfaces — it speaks the deployment's existing addressable URLs (HTML for
 * humans; Markdown/JSON/MCP for agents) and NEVER renders, grounds, or generates locally.
 * It carries no model, no kit, no kernel; it only addresses the deployment, requests a chosen
 * `audience` projection of a stable URL, and surfaces typed responses/streams + provenance.
 * A structured response stays branded `Untrusted<T>` until the consumer clears the policy gate
 * (Principle 6) — the SDK marks, it never silently trusts.
 *
 * Illustrative TypeScript, not an implementation. Shapes are the conceptual public surface;
 * the authoritative wire types (`Output`, `Delta`, `Untrusted<T>`) are owned by `@ever-zero/core`
 * and are referenced — not redefined — here.
 *
 * AUTHORITY: this docs/specs spec copy is authoritative for the public surface. The
 * implementing package (`packages/client`, @ever-zero/client) vendors this file and re-states the
 * SAME surface with real implementations; when this contract changes, the vendored copy and
 * `packages/client/src/*` move together. Do NOT import this file at runtime (it is vendored).
 *
 * RECONCILIATION (FR-014): this contract — `createEverClient(config)` returning a `EverClient`
 * with `fetch`/`stream`/`session`/`info`; `EverSession.send`/`stream`/`close`; `EverResponse<T>`
 * carrying branded-`Untrusted` `data` + `Provenance`; the locally-minted `ClientTransportRef`;
 * and credential-by-name via `authTokenRef` — SUPERSEDES the older, divergent vocabulary still
 * present in spec.md / plan.md / tasks.md (`createClient`, `session.turn()`, `TurnResult`,
 * `StreamEvent`, `EverErrorKind`, `AuthDescriptor`). Where those docs name the older form, map
 * it onto the contract names: `createClient`→`createEverClient`, `turn()`→`send()`,
 * `TurnResult`→`EverResponse`, `StreamEvent`→core `Delta`, `EverErrorKind`→`EverClientError.code`,
 * `AuthDescriptor`→`authTokenRef`. The plan.md file layout still applies; only the API names
 * follow this contract. These older names are superseded for the public surface.
 */

// ── Referenced from @ever-zero/core (owned there; NOT redefined by this feature) ──────────────
// Output      = Untrusted<{ plan: PlanNode; schema: StandardSchema<unknown> }>  (007/002)
// Delta       = { kind: "partial"; patch } | { kind: "tool-call"; name } | { kind: "final"; output }
// Untrusted<T> brand: a value that MUST clear the policy gate before it is executed/trusted (P6).
import type { Output, Delta, Untrusted } from "@ever-zero/core";

/* ───────────────────────────────────────────────────────── tokens (swappable transport, P8) */

/**
 * Phantom-typed seam token for the wire transport the SDK speaks over. The default is plain
 * HTTP(S) against the deployment's stable URLs; a host MAY swap it (e.g. an in-process handler
 * for tests, a relay) WITHOUT changing call sites — the transport is swappable (Principle 8).
 * Minted exactly like the core's `defineToken<T>(id)` precedent; the type is compile-time only.
 */
export interface ProviderRef<T> {
  readonly id: string;
  /** phantom — never present at runtime; carries the bound type only. */
  readonly __type?: T;
}
export declare function defineToken<T>(id: string): ProviderRef<T>;

/** The transport seam. One implementation wins per client instance (Principle 8). */
export const ClientTransportRef: ProviderRef<ClientTransport> =
  defineToken<ClientTransport>("ever.client.transport");

/* ───────────────────────────────────────────────────────── audiences & the bi-modal surface */

/**
 * The audience a request asks the deployment to project for — the bi-modal contract made
 * explicit (Principle 7). Every audience addresses the SAME stable URL (Principle 11); the
 * deployment, not the SDK, renders the chosen projection.
 *   - "html"     — the human projection (inert HTML; the consumer must NOT embed it in an iframe, P6).
 *   - "markdown" — the agent-readable Markdown projection (the llms-txt / Markdown surface).
 *   - "json"     — the structured projection (the typed UI plan / data), branded `Untrusted<T>`.
 *   - "mcp"      — the Model Context Protocol projection (tools/resources/prompts), for agents.
 */
export type Audience = "html" | "markdown" | "json" | "mcp";

/** How the SDK addresses one stable URL of the deployment (Principle 11). */
export interface ResourceRef {
  /** A stable, crawlable path on the deployment, e.g. "/careers" or "/api/jobs" (Principle 11). */
  readonly path: string;
  /** Optional query the deployment's surface validates; non-conforming requests are REJECTED. */
  readonly query?: Readonly<Record<string, string | number | boolean>>;
}

/* ───────────────────────────────────────────────────────── client configuration (creds by name) */

/**
 * Client config. Declarative + transport-only. A credential is referenced BY NAME (resolved
 * from the host environment), never inlined as a value (Principle 9). The creds-free default
 * targets a local `0 dev` deployment so the SDK exercises end-to-end with no secret.
 */
export interface EverClientConfig {
  /** Base origin of the running Ever Zero deployment, e.g. "http://localhost:3000" (creds-free default). */
  readonly baseUrl: string;
  /**
   * NAME of the credential to send (resolved from the environment by the host) — e.g.
   * "EVER_API_TOKEN". A literal token VALUE here is a Principle-9 violation and is rejected.
   * Omit entirely for an open / creds-free deployment.
   */
  readonly authTokenRef?: string;
  /** Default audience when a call omits one. Defaults to "json" (the typed agent surface). */
  readonly defaultAudience?: Audience;
  /** Extra static headers (NON-secret) merged onto every request, e.g. a trace header. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Swap the wire transport (Principle 8). Omitted ⇒ the default HTTP transport. */
  readonly transport?: ClientTransport;
}

/* ───────────────────────────────────────────────────────── responses & provenance (P5) */

/** Provenance for a structured response — output is grounded + traceable, never ungrounded (P5). */
export interface Provenance {
  readonly model?: string;
  readonly dataVersion?: string;
  readonly seed?: number;
  readonly cacheHit?: boolean;
  /** Sources the response was grounded in (Principle 5). */
  readonly sources?: readonly string[];
}

/**
 * A non-streaming response. For `audience: "json"` the `data` is the branded core `Output`
 * (`Untrusted<...>`) — the consumer MUST clear the policy gate before trusting/executing it
 * (Principle 6). For `audience: "html" | "markdown"` the `data` is the raw projected text
 * (`Untrusted<string>` — inert, never auto-embedded). `provenance` accompanies every response.
 */
export interface EverResponse<T = Output> {
  readonly audience: Audience;
  readonly resource: ResourceRef;
  /** The projected payload — ALWAYS branded Untrusted until the consumer clears the gate (P6). */
  readonly data: T extends Output ? Output : Untrusted<T>;
  readonly provenance: Provenance;
  /** Raw HTTP-ish status the transport observed (e.g. 200). */
  readonly status: number;
}

/* ───────────────────────────────────────────────────────── sessions & turns (durable, agentic) */

/** Options for one turn (mirrors the agent-facing per-turn knobs, kept transport-side). */
export interface TurnOptions {
  /** The audience to project this turn's result as. Defaults to the session/client default. */
  readonly audience?: Audience;
  /** Deterministic reproduction knob, forwarded to the deployment (Principle 3). */
  readonly seed?: number;
  /** Cancel an in-flight turn/stream. */
  readonly signal?: AbortSignal;
  /** Resume a durable session's stream from a prior index (idempotent replay). */
  readonly startIndex?: number;
}

/**
 * A durable conversation against the deployment. A session is a runtime-owned handle the SDK
 * REFERENCES by id (the SDK holds no session state of its own beyond the id) — it survives
 * across calls and can be resumed. The SDK does not orchestrate the turn; the deployment does.
 */
export interface EverSession {
  readonly id: string;
  /** Send one user message; resolve with the typed, provenance-carrying response. */
  send(input: string, opts?: TurnOptions): Promise<EverResponse>;
  /** Stream one turn as incremental `Delta`s (parse-and-heal on the consumer side). */
  stream(input: string, opts?: TurnOptions): AsyncIterable<Delta>;
  /** Release any client-side resources for this session handle (does not delete server state). */
  close(): Promise<void>;
}

/* ───────────────────────────────────────────────────────── the client (the public entry point) */

/**
 * The public client. Construct it once against a deployment; reuse it. Every method addresses a
 * STABLE URL and asks for a chosen `audience` projection — the SDK renders/grounds NOTHING
 * locally (the LOAD-BEARING INVARIANT). Exactly one transport backs it (Principle 8).
 */
export interface EverClient {
  /** Fetch one stable resource as a chosen audience projection (one-shot; no session). */
  fetch<T = Output>(resource: ResourceRef, opts?: { audience?: Audience; signal?: AbortSignal }): Promise<EverResponse<T>>;

  /** Stream one stable resource's structured projection as incremental `Delta`s. */
  stream(resource: ResourceRef, opts?: { audience?: Audience; seed?: number; signal?: AbortSignal }): AsyncIterable<Delta>;

  /** Open (or resume, given an id) a durable session for multi-turn interaction. */
  session(opts?: { resume?: string; audience?: Audience }): Promise<EverSession>;

  /** Liveness/identity probe of the deployment (the deployment's health/info surface). */
  info(): Promise<DeploymentInfo>;
}

/** What the deployment advertises about itself — capability discovery, never a fabricated claim (P5). */
export interface DeploymentInfo {
  readonly baseUrl: string;
  /** Audiences the deployment actually projects (so a consumer never requests an absent surface). */
  readonly audiences: readonly Audience[];
  /** True iff the deployment exposes the MCP surface (009). */
  readonly mcp: boolean;
  readonly healthy: boolean;
}

/** Factory — the one named entry point (Principle 12: one typed surface). */
export declare function createEverClient(config: EverClientConfig): EverClient;

/* ───────────────────────────────────────────────────────── the swappable transport contract */

/**
 * The low-level wire seam every higher method delegates to (Principle 8). The default HTTP
 * implementation maps `(resource, audience)` to the deployment's stable URL + an audience
 * selector (e.g. an `Accept`-style negotiation or a `?audience=` projection) and attaches the
 * by-name credential resolved from the environment (Principle 9). A host MAY substitute an
 * in-process transport (tests) or a relay transport without touching call sites.
 */
export interface ClientTransport {
  request(req: TransportRequest): Promise<TransportResponse>;
  open(req: TransportRequest): AsyncIterable<TransportEvent>;
}

export interface TransportRequest {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly audience: Audience;
  readonly query?: Readonly<Record<string, string | number | boolean>>;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

export interface TransportResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  /** Untyped wire payload; the client brands it `Untrusted` before returning it (P6). */
  readonly body: unknown;
}

/** A single streamed wire event the transport yields; the client lowers it to a core `Delta`. */
export type TransportEvent =
  | { readonly kind: "chunk"; readonly value: unknown }
  | { readonly kind: "final"; readonly value: unknown }
  | { readonly kind: "error"; readonly error: EverClientError };

/* ───────────────────────────────────────────────────────── errors (typed, never swallowed) */

/**
 * A typed client error. The SDK never fabricates a response on failure (Principle 5) — a
 * transport/validation failure surfaces here, never as a silent empty/placeholder result.
 */
export interface EverClientError {
  /** "transport" | "unauthorized" | "not-found" | "audience-unsupported" | "aborted" | "malformed". */
  readonly code: string;
  readonly message: string;
  readonly status?: number;
}
