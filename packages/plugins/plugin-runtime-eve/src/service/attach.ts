/**
 * @ever-zero/plugin-runtime-eve · service/attach.ts — attach/remote mode: connect, never spawn (043).
 *
 * Role: the `attach`/`remote` run topologies. The plugin connects the `eve/client` `Client` to
 *   `EVE_BASE_URL` (resolved BY NAME, P9) with an optional bearer (by name) and verifies health/info
 *   WITHOUT spawning anything. An unreachable base URL fails LOUD and NO URL is fabricated.
 *   `remote` is an explicit alias of attach (same client path; hosted/shared Eve). `stop()` is a
 *   no-op — an attached service is never owned and never stopped.
 *
 * FR/CON: FR-007 (connect by name; verify health; fabricate no URL; fail loud on unreachable),
 *   Constitution P9 (base URL + bearer by name), honest-seams (no fabricated URL/ready).
 *
 * THIS UNIT (U4 — service): T025 lands the attach client. The base URL is resolved BY NAME (default
 *   `EVE_BASE_URL`); a blank/absent secret fails loud (no fabricated origin). Health is gated on the
 *   real `/eve/v1` via `waitForHealthy`; unreachable/unhealthy fails loud. `stop()` is a no-op (INV-8).
 */

import type { EveConfig } from "../config.js";
import type { EveServiceSupervisor } from "../contract.js";
import { DEFAULT_BASE_URL_SECRET } from "../config.js";
import { ROUTE_AUTH_SECRET } from "../needs.js";
import type { EveClientApi, EveClientOptions } from "./eve-client.js";
import { waitForHealthy } from "./health.js";

/** Bounded readiness budget for the attach health verification (overridable in tests). */
export interface AttachReadinessOptions {
  /** Max health attempts before failing loud (default lands in {@link waitForHealthy}). */
  readonly maxAttempts?: number;
  /** Delay between health attempts in ms (default lands in {@link waitForHealthy}). */
  readonly intervalMs?: number;
}

/** Options for {@link createAttachedService}. */
export interface AttachOptions {
  /** The parsed `runtime.eve` config (run mode attach/remote; base-URL secret name). */
  readonly config: EveConfig;
  /** Construct the `eve/client` for the remote origin (a fake in creds-free tests). */
  readonly makeClient: (options: EveClientOptions) => Promise<EveClientApi> | EveClientApi;
  /** By-NAME secret accessor: the base URL (`EVE_BASE_URL` by default) + the route bearer (P9). */
  readonly resolveSecret: (name: string) => string | undefined;
  /** Override the readiness budget (tests use a tiny budget to fail fast on unreachable). */
  readonly readiness?: AttachReadinessOptions;
}

/**
 * Create the attach/remote {@link EveServiceSupervisor}: resolve the base URL by name, connect the
 * client, verify health (fail loud + fabricate no URL on unreachable), and make `stop()` a no-op.
 * `remote` drives the SAME path as `attach` (a hosted/shared Eve). The base URL is read ONCE at
 * `startOrAttach`; before that the supervisor has no fabricated origin.
 */
export function createAttachedService(options: AttachOptions): EveServiceSupervisor {
  const { config, makeClient, resolveSecret } = options;
  const baseUrlSecretName = config.baseUrlSecretName ?? DEFAULT_BASE_URL_SECRET;

  let resolvedBaseUrl: string | undefined;

  function routeToken(): string | undefined {
    return resolveSecret(ROUTE_AUTH_SECRET);
  }

  return {
    get baseUrl(): string {
      if (resolvedBaseUrl === undefined) {
        // Honest-seams: never fabricate an origin before a successful attach.
        throw new Error(
          `@ever-zero/plugin-runtime-eve: ${config.mode} run mode — baseUrl is not available until ` +
            `startOrAttach() has connected to ${baseUrlSecretName}.`,
        );
      }
      return resolvedBaseUrl;
    },

    async startOrAttach(): Promise<void> {
      // P9: the base URL is a SECRET resolved BY NAME (blank ⇒ absent). No fabricated origin.
      const baseUrl = resolveSecret(baseUrlSecretName);
      if (baseUrl === undefined) {
        throw new Error(
          `@ever-zero/plugin-runtime-eve: ${config.mode} run mode — the base-URL secret ` +
            `"${baseUrlSecretName}" is absent; set ${baseUrlSecretName} to the running /eve/v1 ` +
            `origin. No URL is fabricated (FR-007).`,
        );
      }

      const headers = this.authHeaders();
      const client = await makeClient({
        baseUrl,
        ...(Object.keys(headers).length === 0 ? {} : { authHeaders: headers }),
      });

      const readiness = await waitForHealthy(client, {
        baseUrl,
        ...(options.readiness?.maxAttempts === undefined
          ? {}
          : { maxAttempts: options.readiness.maxAttempts }),
        ...(options.readiness?.intervalMs === undefined
          ? {}
          : { intervalMs: options.readiness.intervalMs }),
      });

      if (readiness.state !== "ready") {
        // Fail loud; do NOT record a base URL for an unreachable service (no fabricated ready).
        throw new Error(
          `@ever-zero/plugin-runtime-eve: ${config.mode} run mode — the Eve service at ${baseUrl} ` +
            `(from ${baseUrlSecretName}) is ${readiness.state}: ${readiness.reason}. Nothing is ` +
            `spawned and no URL is fabricated (FR-007).`,
        );
      }

      resolvedBaseUrl = baseUrl;
    },

    authHeaders(): Record<string, string> {
      const token = routeToken();
      return token === undefined ? {} : { Authorization: `Bearer ${token}` };
    },

    async stop(): Promise<void> {
      // INV-8: an attached service is never owned — `stop()` is a no-op (we never spawned it).
    },
  };
}
