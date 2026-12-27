/**
 * @ever-zero/client · src/session.ts — durable sessions REFERENCED by id (P5/P7).
 *
 * Feature: 040-client-sdk · Product: framework (native-generic). Role: a `EverSession` is a handle
 * the SDK references BY ID — it holds no session state of its own beyond the id; the deployment owns
 * the conversation. A new session mints a fresh id; `session({ resume: id })` addresses the SAME
 * conversation (never forks). Turns POST the user input to the deployment's stable session URL (P11)
 * carrying the session id, then reuse the one-shot/stream lowering (P6/P7).
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts). Contract
 *   `session({ resume })` + `EverSession.send/stream/close` supersede the older `session({ id })` /
 *   `turn()` vocabulary (FR-014).
 *
 * TODO(Q2): an unknown/forbidden session id is surfaced as the deployment's typed error at turn time
 *   (no client-side registry); a pre-flight existence probe is a deferred research-open refinement.
 * TODO(Q6): intra-session CONCURRENCY (two overlapping turns on one session) is deferred — the SDK
 *   issues turns independently; ordering is a deployment property.
 *
 * Constitution: P5 (never fabricate), P7 (one source, every audience).
 */

import type { Delta, Output } from "@ever-zero/core";
import type {
  Audience,
  ClientTransport,
  EverResponse,
  EverSession,
  ResourceRef,
  TurnOptions,
} from "./index.js";
import { runFetch } from "./turn.js";
import { runStream } from "./stream.js";

/** The conventional, stable URL a durable session turn addresses (P11). */
export const SESSION_TURN_PATH = "/api/session";

/** Mint a fresh, stable session id (deployment-opaque; the SDK only references it). */
function freshSessionId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return `sess_${g.crypto.randomUUID()}`;
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Build the session-turn resource carrying the session id as a stable query selector (P11). */
function turnResource(id: string): ResourceRef {
  return { path: SESSION_TURN_PATH, query: { session: id } };
}

/** Construct a `EverSession` handle bound to a transport + default audience. */
export function makeSession(
  transport: ClientTransport,
  id: string,
  defaultAudience: Audience,
): EverSession {
  return {
    id,
    send(input: string, opts: TurnOptions = {}): Promise<EverResponse> {
      const audience = opts.audience ?? defaultAudience;
      return runFetch<Output>(
        transport,
        turnResource(id),
        audience,
        "POST",
        opts.signal,
        { input, session: id },
      );
    },
    stream(input: string, opts: TurnOptions = {}): AsyncIterable<Delta> {
      const audience = opts.audience ?? defaultAudience;
      return runStream(transport, turnResource(id), {
        audience,
        method: "POST",
        body: { input, session: id },
        ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
        ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
        ...(opts.startIndex !== undefined ? { startIndex: opts.startIndex } : {}),
      });
    },
    close(): Promise<void> {
      // Releases the client-side handle only; it does NOT delete server state.
      return Promise.resolve();
    },
  };
}

/** Open a brand-new session (fresh id) or resume an existing conversation by id (never forks). */
export function openOrResume(
  transport: ClientTransport,
  defaultAudience: Audience,
  resume: string | undefined,
  audienceOverride: Audience | undefined,
): EverSession {
  const id = resume ?? freshSessionId();
  return makeSession(transport, id, audienceOverride ?? defaultAudience);
}
