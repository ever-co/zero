/**
 * @ever-zero/client · src/stream.ts — lower wire TransportEvents to ordered core Deltas (P5/P6).
 *
 * Feature: 040-client-sdk · Product: framework (native-generic). Role: drive `transport.open` and
 * lower each `TransportEvent` to a core `Delta` — chunk → `{ kind: "partial" }`, final →
 * `{ kind: "final", output }` (the Output branded `Untrusted`, P6), error → throw a typed
 * `EverClientError`. EXACTLY one terminal `final`. An `AbortSignal` abort terminates DISTINCTLY with
 * code "aborted" and NEVER yields a `final` the caller could mistake for completion (FR-009/FR-015).
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts). The streamed
 *   `Delta` supersedes the older `StreamEvent` vocabulary (FR-014).
 *
 * TODO(Q3): MID-TURN RESUME via `TurnOptions.startIndex` is forwarded idempotently to the transport;
 *   durability of the replay is a DEPLOYMENT property, not an SDK promise (research-open).
 *
 * Constitution: P5 (never fabricate a final), P6 (Untrusted Output).
 */

import type { Delta, Output } from "@ever-zero/core";
import type {
  Audience,
  ClientTransport,
  ResourceRef,
  TransportEvent,
} from "./index.js";
import { brandBody, clientError } from "./validate.js";

/** Options the stream lowering needs beyond the resource. */
export interface RunStreamOptions {
  readonly audience: Audience;
  readonly method: "GET" | "POST";
  readonly seed?: number;
  readonly signal?: AbortSignal;
  /** Resume a durable stream from a prior index (idempotent replay) — TODO(Q3) durability. */
  readonly startIndex?: number;
  /** Optional request body (a session turn's user input). */
  readonly body?: unknown;
}

/**
 * Drive `transport.open` and yield ordered `Delta`s ending in exactly one terminal `final`. Throws a
 * typed `EverClientError` on a wire error event or an abort (no `final` is yielded on abort).
 */
export async function* runStream(
  transport: ClientTransport,
  resource: ResourceRef,
  opts: RunStreamOptions,
): AsyncIterable<Delta> {
  if (opts.signal?.aborted) throw clientError("aborted", "stream aborted before dispatch");

  const query: Record<string, string | number | boolean> = { ...resource.query };
  if (opts.seed !== undefined) query["seed"] = opts.seed;
  if (opts.startIndex !== undefined) query["startIndex"] = opts.startIndex; // TODO(Q3)

  const req = {
    method: opts.method,
    path: resource.path,
    audience: opts.audience,
    ...(Object.keys(query).length > 0 ? { query } : {}),
    ...(opts.body !== undefined ? { body: opts.body } : {}),
    ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
  };

  let sawFinal = false;
  for await (const event of transport.open(req) as AsyncIterable<TransportEvent>) {
    if (opts.signal?.aborted) {
      // Distinct termination — NEVER emit a final the caller could mistake for completion.
      throw clientError("aborted", "stream aborted");
    }
    switch (event.kind) {
      case "chunk":
        // Lower to a core `partial` Delta. @ever-zero/core is TYPES ONLY (NFR-002), so the Delta is
        // constructed as the plain discriminated-union literal core's `partial()` would return.
        yield { kind: "partial", patch: event.value };
        break;
      case "final": {
        if (sawFinal) throw clientError("malformed", "stream emitted more than one terminal final");
        sawFinal = true;
        // Brand the terminal Output Untrusted before lowering it (P6) — never unwrapped. Constructed
        // as core's `final()` literal would be (@ever-zero/core TYPES ONLY).
        const output = brandBody(event.value) as Output;
        yield { kind: "final", output };
        break;
      }
      case "error":
        throw event.error;
    }
  }
  if (opts.signal?.aborted && !sawFinal) {
    throw clientError("aborted", "stream aborted");
  }
}
