/**
 * @ever-zero/client — the public, typed CLIENT surface for consuming a running Ever Zero deployment.
 *
 * Feature: 040-client-sdk · Product: framework (native-generic; NO external product names).
 * Role: a thin, transport-only TypeScript client of an Ever Zero deployment's STABLE bi-modal surfaces
 *   (html for humans; markdown/json/mcp for agents). It imports @ever-zero/core as TYPES ONLY
 *   (Output/Delta/Untrusted), speaks the served HTTP surfaces over stable URLs, and surfaces typed
 *   responses/streams + provenance behind a swappable ClientTransport seam. It renders, grounds and
 *   generates NOTHING locally (the LOAD-BEARING INVARIANT).
 *
 * Constitution: P5 (output carries provenance; data never executed as instructions),
 *   P6 (Untrusted until the policy gate clears), P7 (one source, every audience — bi-modal),
 *   P8 (the transport is swappable), P9 (secrets by name only), P11 (stable, crawlable URLs),
 *   P12 (TypeScript first). Requirements: FR-001..FR-014, CON-001, NFR-001..NFR-005.
 *
 * VENDORED CONTRACT: the authoritative public surface is `docs/specs/040-client-sdk/contracts/
 *   client-sdk.ts` — that docs/specs copy is AUTHORITATIVE; this barrel vendors + re-states the
 *   SAME surface with real implementations. When the contract changes, the two move together.
 *   Do NOT import the docs/specs file at runtime (it is illustrative TS, not an implementation).
 *
 * RECONCILIATION (FR-014): this contract surface — `createEverClient(config)` returning a
 *   `EverClient` with `fetch`/`stream`/`session`/`info`; `EverSession.send`/`stream`/`close`;
 *   `EverResponse<T>` carrying branded-`Untrusted` `data` + `Provenance`; the locally-minted
 *   `ClientTransportRef`; credential-by-name via `authTokenRef` — SUPERSEDES the older, divergent
 *   vocabulary still present in spec.md / plan.md / tasks.md (`createClient`, `session.turn()`,
 *   `TurnResult`, `StreamEvent`, `EverErrorKind`, `AuthDescriptor`). Mapping: `createClient`→
 *   `createEverClient`, `turn()`→`send()`, `TurnResult`→`EverResponse`, `StreamEvent`→core `Delta`,
 *   `EverErrorKind`→`EverClientError.code`, `AuthDescriptor`→`authTokenRef`. The plan.md file layout
 *   still applies; only the API names follow this contract.
 *
 * U2 (Phase A setup): this barrel scaffolds the SOLE public surface — the contract TYPES plus the
 *   locally-minted `ClientTransportRef` token. The real `createEverClient` request/stream/session
 *   logic lands in later units; here it is a minimal, additive placeholder.
 */

import type { Output, Delta, Untrusted } from "@ever-zero/core";
// Local type imports so the in-file declarations below (EverClientConfig, EverResponse, …) can refer
// to the contract types now defined in the plan.md layout modules (U4). These are re-exported below.
import type { Audience, ResourceRef } from "./audience.js";
import type { EverResponse, Provenance } from "./result.js";
import type { EverClientError } from "./errors.js";

/* ───────────────────────────────────────────────────────── audiences & the bi-modal surface */

/**
 * The bi-modal audience union + resource addressing. Defined in `./audience.ts` (the plan.md file
 * layout, U4); re-exported here so the barrel re-states EXACTLY the contract surface (FR-014). Every
 * audience is a PROJECTION of the SAME plan at the SAME stable URL (P7/P11/NFR-001).
 */
export type { Audience, ResourceRef };

/* ───────────────────────────────────────────────────────── client configuration (creds by name) */

/**
 * Client config. Declarative + transport-only. A credential is referenced BY NAME (resolved from
 * the host environment), never inlined as a value (P9, FR-005). The creds-free default targets a
 * local dev deployment so the SDK exercises end-to-end with no secret (FR-008).
 */
export interface EverClientConfig {
  /** Base origin of the running Ever Zero deployment, e.g. "http://localhost:3000" (creds-free default). */
  readonly baseUrl: string;
  /**
   * NAME of the credential to send (resolved from the environment by the host) — e.g.
   * "EVER_API_TOKEN". A literal token VALUE here is a P9 violation and is rejected (FR-005).
   * Omit entirely for an open / creds-free deployment.
   */
  readonly authTokenRef?: string;
  /** Default audience when a call omits one. Defaults to "json" (the typed agent surface). */
  readonly defaultAudience?: Audience;
  /** Extra static headers (NON-secret) merged onto every request, e.g. a trace header. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Swap the wire transport (P8). Omitted ⇒ the default HTTP transport. */
  readonly transport?: ClientTransport;
}

/* ───────────────────────────────────────────────────────── responses & provenance (P5) */

/**
 * The non-streaming response envelope + provenance. Defined in `./result.ts` (the plan.md file
 * layout, U4); re-exported here so the barrel re-states EXACTLY the contract surface (FR-014). `data`
 * is ALWAYS branded `Untrusted` until the consumer clears the policy gate (P6); `provenance`
 * accompanies every response (P5).
 */
export type { Provenance, EverResponse };

/* ───────────────────────────────────────────────────────── sessions & turns (durable, agentic) */

/** Options for one turn (mirrors the agent-facing per-turn knobs, kept transport-side). */
export interface TurnOptions {
  /** The audience to project this turn's result as. Defaults to the session/client default. */
  readonly audience?: Audience;
  /** Deterministic reproduction knob, forwarded to the deployment (P3). */
  readonly seed?: number;
  /** Cancel an in-flight turn/stream. */
  readonly signal?: AbortSignal;
  /** Resume a durable session's stream from a prior index (idempotent replay). */
  readonly startIndex?: number;
}

/**
 * A durable conversation against the deployment. A session is a runtime-owned handle the SDK
 * REFERENCES by id (the SDK holds no session state of its own beyond the id) — it survives across
 * calls and can be resumed. The SDK does not orchestrate the turn; the deployment does.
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
 * STABLE URL and asks for a chosen `audience` projection — the SDK renders/grounds NOTHING locally
 * (the LOAD-BEARING INVARIANT). Exactly one transport backs it (P8).
 */
export interface EverClient {
  /** Fetch one stable resource as a chosen audience projection (one-shot; no session). */
  fetch<T = Output>(
    resource: ResourceRef,
    opts?: { audience?: Audience; signal?: AbortSignal },
  ): Promise<EverResponse<T>>;

  /** Stream one stable resource's structured projection as incremental `Delta`s. */
  stream(
    resource: ResourceRef,
    opts?: { audience?: Audience; seed?: number; signal?: AbortSignal },
  ): AsyncIterable<Delta>;

  /** Open (or resume, given an id) a durable session for multi-turn interaction. */
  session(opts?: { resume?: string; audience?: Audience }): Promise<EverSession>;

  /** Liveness/identity probe of the deployment (the deployment's health/info surface). */
  info(): Promise<DeploymentInfo>;
}

/**
 * What the deployment advertises about itself — capability discovery, NEVER a fabricated claim (P5,
 * FR-012, Acceptance #11). Only VERIFIABLE fields are asserted:
 *
 *   - `healthy` is the result of a REAL liveness probe against the deployment (a request that
 *     actually reached the server), not a hard-coded `true`.
 *   - `audiences` / `mcp` are reported ONLY when the deployment actually advertises them. Until a
 *     deployment capability-probe endpoint is pinned (009/025), a client that cannot verify them
 *     reports `"unknown"` (or omits `audiences`) rather than asserting all four are present — a
 *     consumer must treat "unknown" as "ask, don't assume", never as "all supported".
 *
 * The `"unknown"` sentinel is the honest encoding of "not yet probeable": it is DISTINCT from an
 * empty/known-false answer, so a caller can tell "the deployment says no MCP" from "we could not
 * verify MCP".
 */
export type Capability<T> = T | "unknown";

export interface DeploymentInfo {
  readonly baseUrl: string;
  /**
   * Audiences the deployment actually projects — present ONLY when verifiably advertised (so a
   * consumer never requests an absent surface). `undefined` means "not verifiable" — NEVER silently
   * defaulted to all four (that would be a fabricated capability claim, P5/FR-012).
   */
  readonly audiences?: readonly Audience[];
  /** Whether the deployment exposes the MCP surface, or `"unknown"` when it cannot be verified (P5). */
  readonly mcp: Capability<boolean>;
  /** The result of a REAL liveness probe: `true` iff a request actually reached the deployment. */
  readonly healthy: boolean;
}

/* ───────────────────────────────────────────────────────── the swappable transport contract (P8) */

/**
 * The low-level wire seam every higher method delegates to (P8). The default HTTP implementation
 * maps `(resource, audience)` to the deployment's stable URL + an audience selector and attaches
 * the by-name credential resolved from the environment (P9). A host MAY substitute an in-process
 * transport (tests) or a relay transport WITHOUT touching call sites.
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

/* ───────────────────────────────────────────────────────── errors (typed, never swallowed) (P5) */

/**
 * The typed client error. Defined in `./errors.ts` (the plan.md file layout, U4), alongside the
 * stable status→code mapper; re-exported here so the barrel re-states EXACTLY the contract surface
 * (FR-014). The SDK never fabricates a response on failure and never surfaces an opaque error (P5).
 * `code` is one of "transport" | "unauthorized" | "not-found" | "audience-unsupported" | "aborted"
 * | "malformed".
 */
export type { EverClientError };

/* ───────────────────────────────────────────────────────── tokens (swappable transport, P8) */

/**
 * The transport seam token. Minted LOCALLY via @ever-zero/plugin's `defineToken` (NOT a kernel-resolved
 * @ever-zero/core token): this is a CLIENT-INTERNAL swappable seam (P8) resolved by the client itself
 * per instance, never registered with or resolved by the kernel (contrast 035 `AgentRuntimeRef`,
 * which the kernel resolves once at boot). Follows the dotted-lowercase id convention. The single
 * mint lives in `./transport.ts`; re-exported here so the barrel is the sole public surface.
 */
export { ClientTransportRef } from "./transport.js";

/* ───────────────────────────────────────────────────────── the factory (the one named entry point) */

/**
 * Factory — the one named entry point (P12: one typed surface). Construct a client against a
 * deployment; reuse it across calls. The implementation lives in `./client.ts`; re-exported here so
 * the barrel re-states EXACTLY the contract surface (FR-014). See `./client.ts` for the wiring of
 * transport (P8) + by-name credential resolution (P9) + the audience-projection request paths
 * (P7/P11) + Untrusted branding at the boundary (P6).
 */
export { createEverClient } from "./client.js";
