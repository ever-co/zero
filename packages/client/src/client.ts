/**
 * @ever-zero/client · src/client.ts — the client factory wiring transport + turn + stream + session.
 *
 * Feature: 040-client-sdk · Product: framework (native-generic). Role: `createEverClient(config)`
 * constructs a `EverClient` bound to a deployment base URL, a by-name credential resolver (P9), and
 * exactly one transport (the default platform-`fetch` transport, or a swapped-in one, P8). Every
 * method addresses a STABLE URL and requests a chosen `audience` projection — the SDK renders/grounds
 * NOTHING locally (the LOAD-BEARING INVARIANT). The raw secret VALUE is never stored on the public
 * config object, never serialized, never logged (NFR-005, P9).
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts). Contract
 *   `createEverClient`/`fetch`/`stream`/`session`/`info` supersede the older `createClient`/`turn()`
 *   vocabulary (FR-014).
 *
 * TODO(Q1): `info()` performs a REAL liveness probe (a request that must actually reach the
 *   deployment) and reports ONLY verifiable fields. Because no deployment capability-probe endpoint
 *   is pinned yet (009/025), `audiences` is OMITTED and `mcp` is `"unknown"` — the SDK NEVER
 *   fabricates an all-four/`mcp:true` claim (P5, FR-012, Acceptance #11). A richer capability
 *   NEGOTIATION (so a consumer never requests an absent audience) is a research-open refinement that
 *   lands once the probe endpoint exists.
 * TODO(Q4): credential resolution TIMING is LAZY at first request (creds-free default).
 *
 * Constitution: P5, P6, P7, P8, P9, P11, P12.
 */

import type { Delta, Output } from "@ever-zero/core";
import type {
  Audience,
  ClientTransport,
  EverClient,
  EverClientConfig,
  EverResponse,
  EverSession,
  DeploymentInfo,
  ResourceRef,
} from "./index.js";
import { assertCredentialName } from "./validate.js";
import { makeCredentialResolver } from "./auth.js";
import { createDefaultTransport } from "./transport.js";
import { runFetch } from "./turn.js";
import { runStream } from "./stream.js";
import { openOrResume } from "./session.js";

/**
 * Construct a client against a deployment; reuse it across calls. The credential is referenced BY
 * NAME and resolved lazily at request time — a literal secret VALUE is rejected here (P9).
 */
export function createEverClient(config: EverClientConfig): EverClient {
  // Reject a literal secret VALUE passed as a credential name (P9, fail-fast at construct).
  if (config.authTokenRef !== undefined) assertCredentialName(config.authTokenRef);

  const baseUrl = config.baseUrl;
  const defaultAudience: Audience = config.defaultAudience ?? "json";
  const resolveCredential = makeCredentialResolver(config.authTokenRef);

  // Exactly one transport backs the client (P8): a swapped-in one, or the default platform transport.
  const transport: ClientTransport =
    config.transport ??
    createDefaultTransport({
      baseUrl,
      resolveCredential,
      ...(config.headers !== undefined ? { headers: config.headers } : {}),
    });

  return {
    fetch<T = Output>(
      resource: ResourceRef,
      opts?: { audience?: Audience; signal?: AbortSignal },
    ): Promise<EverResponse<T>> {
      const audience = opts?.audience ?? defaultAudience;
      return runFetch<T>(transport, resource, audience, "GET", opts?.signal, undefined);
    },

    stream(
      resource: ResourceRef,
      opts?: { audience?: Audience; seed?: number; signal?: AbortSignal },
    ): AsyncIterable<Delta> {
      const audience = opts?.audience ?? defaultAudience;
      return runStream(transport, resource, {
        audience,
        method: "GET",
        ...(opts?.seed !== undefined ? { seed: opts.seed } : {}),
        ...(opts?.signal !== undefined ? { signal: opts.signal } : {}),
      });
    },

    session(opts?: { resume?: string; audience?: Audience }): Promise<EverSession> {
      return Promise.resolve(
        openOrResume(transport, defaultAudience, opts?.resume, opts?.audience),
      );
    },

    async info(): Promise<DeploymentInfo> {
      // A REAL liveness probe (P5, FR-012, Acceptance #11): issue a request that must actually reach
      // the deployment. `healthy` is TRUE iff the server responded — any HTTP status counts as
      // "reachable" (even a 4xx means the deployment is up); only a transport-level failure (network
      // down, DNS, connection refused) or an abort is UNHEALTHY. We never claim `healthy: true`
      // without having touched the wire.
      let healthy = false;
      try {
        const res = await transport.request({
          method: "GET",
          path: "/",
          audience: defaultAudience,
        });
        // A numeric status means the request reached the server and it answered — it is live.
        healthy = typeof res.status === "number";
      } catch {
        // A transport/abort failure means the deployment was not reachable — honestly unhealthy.
        healthy = false;
      }

      // Capabilities are reported ONLY when verifiable. No deployment capability-probe endpoint is
      // pinned yet (009/025), so `audiences` is OMITTED and `mcp` is `"unknown"` — the SDK NEVER
      // asserts all four audiences or `mcp:true` for an unprobed deployment (the honesty rule, P5).
      return { baseUrl, mcp: "unknown", healthy };
    },
  };
}
