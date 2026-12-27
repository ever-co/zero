/**
 * @ever-zero/client · src/transport.ts — the default platform-`fetch` transport + the seam token (P8).
 *
 * Feature: 040-client-sdk · Product: framework (native-generic). Role: the low-level wire seam every
 * higher method delegates to (P8). The default implementation maps `(resource, audience)` to the
 * deployment's stable URL + an `?audience=` projection selector (P11), attaches the by-name
 * credential resolved from the environment (P9), and wires an `AbortSignal`. No HTTP-client
 * dependency — it uses the platform `fetch`/WHATWG-stream only (NFR-006). A host MAY substitute an
 * in-process or relay transport WITHOUT touching call sites (P8). The default is unit-tested via the
 * in-process fake; this file carries no network at test time.
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts). The
 *   `ClientTransportRef` token re-mint here matches the contract's illustrative local mint, but uses
 *   @ever-zero/plugin's real `defineToken` (NOT a kernel-resolved @ever-zero/core token): a CLIENT-INTERNAL
 *   swappable seam resolved by the client per instance (FR-014).
 *
 * Constitution: P8 (transport swappable), P9 (secrets by name), P11 (stable URLs).
 */

import { defineToken } from "@ever-zero/plugin";
import type { ProviderRef } from "@ever-zero/plugin";
import type {
  ClientTransport,
  TransportEvent,
  TransportRequest,
  TransportResponse,
} from "./index.js";
import type { CredentialResolver } from "./auth.js";
import { clientError } from "./validate.js";

/**
 * The transport seam token. Minted LOCALLY via @ever-zero/plugin's `defineToken` (NOT a kernel-resolved
 * @ever-zero/core token): a CLIENT-INTERNAL swappable seam (P8) resolved by the client itself per
 * instance, never registered with or resolved by the kernel. Dotted-lowercase id convention.
 */
export const ClientTransportRef: ProviderRef<ClientTransport> =
  defineToken<ClientTransport>("ever.client.transport");

/** Options the default transport needs that are not on the wire request itself. */
export interface DefaultTransportOptions {
  readonly baseUrl: string;
  /** Lazily resolves the by-name credential at request time (P9). */
  readonly resolveCredential: CredentialResolver;
  /** Static, NON-secret headers merged onto every request. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** Build the stable URL for a request: baseUrl + path + ?audience= + query (P11). */
function buildUrl(baseUrl: string, req: TransportRequest): string {
  const url = new URL(req.path, baseUrl);
  url.searchParams.set("audience", req.audience);
  if (req.query) {
    for (const [k, v] of Object.entries(req.query)) url.searchParams.set(k, String(v));
  }
  return url.toString();
}

/** Merge static + per-request headers and attach the by-name credential (P9). */
function buildHeaders(
  opts: DefaultTransportOptions,
  req: TransportRequest,
): Record<string, string> {
  const headers: Record<string, string> = { ...opts.headers, ...req.headers };
  const secret = opts.resolveCredential();
  if (secret !== undefined) headers["authorization"] = `Bearer ${secret}`;
  return headers;
}

/**
 * The default platform-`fetch` transport (P8). Uses the global `fetch`; carries no HTTP-client
 * dependency (NFR-006). Stream framing is newline-delimited JSON events the deployment serves.
 */
export function createDefaultTransport(opts: DefaultTransportOptions): ClientTransport {
  return {
    async request(req: TransportRequest): Promise<TransportResponse> {
      if (req.signal?.aborted) throw clientError("aborted", "request aborted before dispatch");
      const url = buildUrl(opts.baseUrl, req);
      let res: Response;
      try {
        const init: RequestInit = { method: req.method, headers: buildHeaders(opts, req) };
        if (req.signal) init.signal = req.signal;
        if (req.body !== undefined) init.body = JSON.stringify(req.body);
        res = await fetch(url, init);
      } catch (err) {
        if (req.signal?.aborted) throw clientError("aborted", "request aborted");
        throw clientError("transport", `transport failure: ${(err as Error).message}`);
      }
      const headers: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        headers[key] = value;
      });
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = undefined;
      }
      return { status: res.status, headers, body };
    },

    async *open(req: TransportRequest): AsyncIterable<TransportEvent> {
      if (req.signal?.aborted) {
        yield { kind: "error", error: clientError("aborted", "stream aborted before dispatch") };
        return;
      }
      const url = buildUrl(opts.baseUrl, req);
      let res: Response;
      try {
        const init: RequestInit = { method: req.method, headers: buildHeaders(opts, req) };
        if (req.signal) init.signal = req.signal;
        if (req.body !== undefined) init.body = JSON.stringify(req.body);
        res = await fetch(url, init);
      } catch (err) {
        const aborted = req.signal?.aborted === true;
        yield {
          kind: "error",
          error: aborted
            ? clientError("aborted", "stream aborted")
            : clientError("transport", `transport failure: ${(err as Error).message}`),
        };
        return;
      }
      const reader = res.body?.getReader();
      if (!reader) {
        yield { kind: "error", error: clientError("transport", "stream has no body") };
        return;
      }
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        let chunk: Awaited<ReturnType<typeof reader.read>>;
        try {
          chunk = await reader.read();
        } catch {
          yield { kind: "error", error: clientError("aborted", "stream aborted") };
          return;
        }
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line.length === 0) continue;
          yield JSON.parse(line) as TransportEvent;
        }
      }
    },
  };
}
