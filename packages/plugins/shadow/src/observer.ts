/**
 * @ever-zero/shadow · observer.ts — off-hot-path corpus capture (014-shadow-mode; T035).
 *
 * Implements the core `Observer`. `capture()` builds a `RequestResponsePair` from a served exchange
 * (URL/params/headers/method/visitorClass + status/bodyKind/body), associates the observed
 * `UpstreamCall`s with the request they served (their `servesRequestId` ← the new pair id, FR-004),
 * runs the pair through the injected `PrivacyGate` (so it is PII/secret-stripped BEFORE any persist —
 * FR-015), and writes it via the injected `ShadowStorage`. It is best-effort and runs OFF the hot
 * path (R7) — the proxy calls it fire-and-forget after the faithful response is already served.
 *
 * An `UpstreamCall` whose `observable:false` is recorded UNCHANGED so the learner can fall back to
 * response-diff inference (FR-016).
 */

import type {
  Observer,
  PrivacyGate,
  UpstreamCall,
  BodyKind,
  RequestResponsePair,
  VisitorClassRef,
} from "@ever-zero/core/shadow";
import type { ShadowStorage } from "./storage.js";

export interface ObserverOptions {
  readonly gate: PrivacyGate;
  readonly storage: ShadowStorage;
  /** The tenant this observer scopes capture to (FR-015). */
  readonly tenantId: string;
  /** Optional id generator (deterministic in tests via injection). Defaults to a random id. */
  readonly newId?: () => string;
}

/** Derive the captured body media kind from the response content-type (FR-003). */
function bodyKindOf(res: Response): BodyKind {
  const ct = (res.headers.get("content-type") ?? "").toLowerCase();
  if (ct.includes("application/json") || ct.includes("+json")) return "json";
  if (ct.includes("text/html") || ct.includes("application/xhtml")) return "html";
  return "other";
}

/** Extract the query params of a request URL as a flat string map. */
function paramsOf(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URL(url).searchParams) out[k] = v;
  return out;
}

/** Collect a request's headers into a plain object (the gate strips the sensitive ones next). */
function headersOf(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    out[name] = value;
  });
  return out;
}

let counter = 0;
function defaultId(): string {
  // Stable-enough unique id without a vendor uuid dep; monotonic + random suffix.
  counter += 1;
  return `rrp_${Date.now().toString(36)}_${counter}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createObserver(opts: ObserverOptions): Observer {
  const newId = opts.newId ?? defaultId;

  return {
    async capture(input: {
      req: Request;
      res: Response;
      upstream: UpstreamCall[];
      visitorClass: VisitorClassRef;
    }): Promise<void> {
      const { req, res, upstream, visitorClass } = input;
      const id = newId();

      // The route pattern is the request pathname (the learner later generalises e.g. /product/:id).
      const routePattern = new URL(req.url).pathname;

      // Read the response body WITHOUT disturbing anything the caller still holds (it passed a clone).
      const body = await res.clone().text();

      // Associate the upstream calls with THIS pair (FR-004) and re-stamp them to the tenant.
      const associated: UpstreamCall[] = upstream.map((u) => ({
        ...u,
        tenantId: opts.tenantId,
        servesRequestId: id,
      }));

      // Build the pre-strip pair, then run the GATE before persist (FR-015). `strip()` is the only
      // constructor of a persistable (`piiStripped: true`) pair.
      const unstripped: Omit<RequestResponsePair, "piiStripped"> = {
        id,
        tenantId: opts.tenantId,
        routePattern,
        request: {
          url: req.url,
          params: paramsOf(req.url),
          headers: headersOf(req.headers),
          method: req.method,
          visitorClass: { ...visitorClass, tenantId: opts.tenantId },
        },
        response: { status: res.status, bodyKind: bodyKindOf(res), body },
        upstreamCallIds: associated.map((u) => u.id),
        observedAt: new Date().toISOString(),
      };

      const pair = opts.gate.strip(unstripped);
      // Only the stripped pair (and its associated calls) ever reach storage.
      await opts.storage.putPair(pair, associated);
    },
  };
}
