/**
 * @ever-zero/plugin-runtime-eve · needs.ts — the least-privilege `RuntimeNeeds` for the Eve integration.
 *
 * Role: declare the least-privilege resources this plugin needs (P9) — the Eve service network
 *   host(s), the by-NAME secrets (model cred, channel tokens, route bearer, attach base URL), and the
 *   filesystem write scope (`codegen.outDir` + the supervised process cwd; NEVER the data repo).
 *   `needsFor(config)` narrows the grant by run mode (attach/remote needs the remote origin + base-URL
 *   secret; subprocess needs the codegen dir + process cwd).
 *
 * FR/CON: FR-016/NFR-002 (least-privilege, secrets by name; blank ⇒ absent), Constitution P9 (the
 *   kernel grants ONLY these), P1 (filesystem write scope excludes the data repo).
 *
 * THIS UNIT (U2 — config/needs/manifest): `EVE_NEEDS` is the frozen broad base grant; `needsFor`
 *   lands the per-mode narrowing (T019). Secret VALUES are never resolved here — only NAMES (P9).
 */

import type { FsGrant, RuntimeNeeds } from "@ever-zero/core";
import type { EveConfig } from "./config.js";
import { DEFAULT_BASE_URL_SECRET } from "./config.js";

// ---------------------------------------------------------------------------
// The by-NAME secret allow-list (P9 — NAMES only; the model never sees a value).
// ---------------------------------------------------------------------------

/** The model-credential secret NAME forwarded into a supervised Eve child (FR-009). */
export const MODEL_KEY_SECRET = "AI_GATEWAY_API_KEY";
/** The `/eve/v1` route-auth bearer secret NAME (FR-009; the channel-layer AuthFn walk). */
export const ROUTE_AUTH_SECRET = "EVE_ROUTE_AUTH_TOKEN";
/** A representative per-channel token secret NAME (one inbound channel platform; FR-009). */
export const CHANNEL_TOKEN_SECRET = "CHANNEL_SLACK_TOKEN";

/** The model endpoint egress host (the default AI Gateway origin Eve reaches; deny-all otherwise). */
export const MODEL_ENDPOINT_HOST = "ai-gateway.vercel.sh";

/** The broad by-name secret allow-list this plugin MAY read across modes (P9 — NAMES only). */
const ALL_SECRETS: readonly string[] = Object.freeze([
  MODEL_KEY_SECRET,
  ROUTE_AUTH_SECRET,
  CHANNEL_TOKEN_SECRET,
  DEFAULT_BASE_URL_SECRET,
]);

/**
 * The frozen base least-privilege needs this plugin declares (P9), mirroring package.json
 * `ever.needs` (the VERCEL_NEEDS precedent). It is the broad union allow-list across modes; the
 * kernel grant per boot is the mode-narrowed {@link needsFor} result. Filesystem write scope is
 * empty here (the data repo stays read-only) — narrowed per mode in {@link needsFor}.
 */
export const EVE_NEEDS: RuntimeNeeds = Object.freeze({
  network: Object.freeze([MODEL_ENDPOINT_HOST]) as readonly string[],
  secrets: ALL_SECRETS,
  filesystem: Object.freeze([]) as readonly FsGrant[],
});

/**
 * Narrow the least-privilege needs by run mode + config (P9, NFR-002):
 *   - `subprocess`: grant the `codegen.outDir` write scope (the supervised process cwd) + the
 *     model-cred + route-bearer secrets; reach the model endpoint host. NEVER under `.ever/` (P1).
 *   - `attach`/`remote`: reach the remote Eve origin + the model endpoint; grant the `EVE_BASE_URL`
 *     (+ route bearer) secret; NO filesystem write scope (nothing is supervised or generated locally).
 *
 * Secret VALUES are never resolved here — only NAMES (the kernel resolves; blank ⇒ absent, NFR-002).
 */
export function needsFor(config: EveConfig): RuntimeNeeds {
  const baseUrlSecret = config.baseUrlSecretName ?? DEFAULT_BASE_URL_SECRET;

  if (config.mode === "attach" || config.mode === "remote") {
    // Attach/remote: the operator runs Eve elsewhere; we reach the model + the remote origin.
    return Object.freeze({
      network: Object.freeze([MODEL_ENDPOINT_HOST]) as readonly string[],
      secrets: Object.freeze([ROUTE_AUTH_SECRET, baseUrlSecret]) as readonly string[],
      filesystem: Object.freeze([]) as readonly FsGrant[],
    });
  }

  // subprocess: supervise a local Eve; grant the codegen write scope (never under .ever/, P1).
  const outDir = config.codegen?.outDir;
  const filesystem: readonly FsGrant[] = outDir === undefined
    ? Object.freeze([])
    : Object.freeze([Object.freeze({ path: outDir, mode: "rw" as const })]);

  return Object.freeze({
    network: Object.freeze([MODEL_ENDPOINT_HOST]) as readonly string[],
    secrets: Object.freeze([MODEL_KEY_SECRET, ROUTE_AUTH_SECRET]) as readonly string[],
    filesystem,
  });
}
