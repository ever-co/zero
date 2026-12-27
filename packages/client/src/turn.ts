/**
 * @ever-zero/client · src/turn.ts — the one-shot fetch/send path → EverResponse (P5/P6/P7).
 *
 * Feature: 040-client-sdk · Product: framework (native-generic). Role: lower a `(resource, audience)`
 * request through the transport, map a non-200 wire response to a typed `EverClientError` (never a
 * fabricated success, P5), and brand the 200 body `Untrusted` before returning a `EverResponse`
 * carrying provenance (P6). The deployment renders the projection; the SDK marks + reports only (the
 * LOAD-BEARING INVARIANT). Every audience addresses the SAME stable URL (P7/P11).
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts). Contract
 *   `fetch`/`send` + `EverResponse` supersede the older `turn()`/`TurnResult` vocabulary (FR-014).
 *
 * TODO(Q5): an UNRECOGNIZED audience (outside the four) is rejected by the wire surface as
 *   audience-unsupported; a client-side pre-flight rejection is a deferred research-open refinement.
 *
 * Constitution: P5 (provenance; never fabricate), P6 (Untrusted), P7 (one source, every audience).
 */

import type { Output, Untrusted } from "@ever-zero/core";
import type {
  Audience,
  ClientTransport,
  EverResponse,
  Provenance,
  ResourceRef,
  TransportResponse,
} from "./index.js";
import { codeForStatus } from "./errors.js";
import { brandBody, clientError } from "./validate.js";

/** Extract the deployment's reported reason from a structured error body. */
function reasonOf(body: unknown, fallback: string): { code?: string; message: string } {
  if (body && typeof body === "object") {
    const b = body as { code?: unknown; message?: unknown };
    return {
      code: typeof b.code === "string" ? b.code : undefined,
      message: typeof b.message === "string" ? b.message : fallback,
    };
  }
  return { message: fallback };
}

/** Lift the deployment's provenance header (if any) into the typed `Provenance` record (P5). */
function provenanceOf(res: TransportResponse): Provenance {
  const raw = res.headers["x-ever-provenance"];
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as Provenance;
    } catch {
      /* fall through to empty provenance */
    }
  }
  return {};
}

/** Turn a successful wire response into a typed, branded `EverResponse` (P6). */
function toResponse<T>(
  resource: ResourceRef,
  audience: Audience,
  res: TransportResponse,
): EverResponse<T> {
  // The body is branded Untrusted at the boundary — the SDK NEVER unwraps it (P6).
  const data = brandBody(res.body) as EverResponse<T>["data"];
  return {
    audience,
    resource,
    data,
    provenance: provenanceOf(res),
    status: res.status,
  };
}

/** Raise the mapped, typed error for a non-200 wire response (P5 — never fabricate success). */
export function raiseForStatus(res: TransportResponse): never {
  const { code, message } = reasonOf(res.body, `request failed with status ${res.status}`);
  throw clientError(codeForStatus(res.status, code), message, res.status);
}

/**
 * Execute one one-shot request against a stable URL as the chosen audience projection. Resolves a
 * typed `EverResponse` on 200; throws a typed `EverClientError` otherwise (P5).
 */
export async function runFetch<T = Output>(
  transport: ClientTransport,
  resource: ResourceRef,
  audience: Audience,
  method: "GET" | "POST",
  signal: AbortSignal | undefined,
  body: unknown,
): Promise<EverResponse<T>> {
  if (signal?.aborted) throw clientError("aborted", "request aborted before dispatch");
  const req = {
    method,
    path: resource.path,
    audience,
    ...(resource.query !== undefined ? { query: resource.query } : {}),
    ...(body !== undefined ? { body } : {}),
    ...(signal !== undefined ? { signal } : {}),
  };
  const res = await transport.request(req);
  if (res.status !== 200) raiseForStatus(res);
  return toResponse<T>(resource, audience, res);
}

/** Re-export the branding helper's type for downstream callers needing the Untrusted shape. */
export type { Untrusted };
