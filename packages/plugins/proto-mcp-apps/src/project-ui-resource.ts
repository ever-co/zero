/**
 * @ever-zero/proto-mcp-apps — the projection entry: lower a plan to a `ui://` resource (FR-001, FR-002).
 *
 * `projectMcpApp(input)` is the FOURTH lowering of one Ever Zero UI plan (§3, §36, Principle 7): it takes
 * the SAME `(plan, grounding, kit, seed)` the human-HTML / JSON-MCP / Markdown projections consume
 * and produces a self-contained, inert MCP Apps `ui://` resource:
 *
 *   { uri: "ui://…", mimeType: "text/html;profile=mcp-app", text|blob, _meta: { ui } }
 *
 * It is deterministic for a fixed `(intent, data-version, kit, seed)` (FR-012) — `cache-key.ts`
 * keys the static bundle; only the per-session `ui/*` bridge is live and excluded. It emits NO
 * iframe into any Ever Zero-controlled surface (FR-015) — `emit-bundle` asserts the bundle is inert.
 *
 * Spec: FR-001, FR-002, FR-003, FR-004, FR-012, FR-015. Design: §36, §3, §58, §9.4.
 */

import type {
  Delivery,
  EmittedBundle,
} from './emit-bundle.js';
import { emitBundle } from './emit-bundle.js';
import { assertNoIframe } from './no-iframe-guard.js';
import {
  buildMetaUi,
  buildMetaUiOrFallback,
  type DisplayPrefs,
} from './meta-ui/meta-ui.js';
import type { FailClosedCspError, FailClosedCspMode } from './meta-ui/derive-csp.js';
import { bundleCacheKey } from './determinism/cache-key.js';
import {
  resolveExternalUi,
  ExternalUiRejected,
  type ExternalUiDeps,
} from './external-ui/external-ui.js';
import type { McpAppsProjectionInput, UiResource, UiUri } from './types.js';
import { MCP_APP_MIME } from './types.js';

/** Optional projection options (delivery mode + display prefs); both deterministic, host-agnostic. */
export interface ProjectOptions {
  delivery?: Delivery;
  display?: DisplayPrefs;
}

/**
 * Options for the EXTERNAL-URL projection (governance): the base options PLUS the injected
 * external-UI deps (host allowlist + `fetch`-like seam + DNS-resolver seam). Supplying these enables
 * the external-URL path when a plan declares `meta.externalUrl` AND its host is on the allowlist;
 * everything is opt-in and creds-free (the seams are injected, never implicit).
 */
export interface ProjectExternalOptions extends ProjectOptions {
  external: ExternalUiDeps;
}

/**
 * Build the deterministic `ui://` URI from the grounding intent + the cache key, so the same plan
 * keys to the same URI (FR-012). The intent is slugified into a stable, opaque path; the cache key
 * disambiguates data-version/kit/seed (and, for an external resource, the fetched content hash). The
 * result always begins with `ui://` (FR-002). `externalContentHash` is OMITTED for the inline path,
 * keeping the first-party URI byte-identical to before (additive).
 */
function buildUri(input: McpAppsProjectionInput, externalContentHash?: string): UiUri {
  const slug = slugifyIntent(input.grounding.intent);
  // A short, deterministic suffix from the cache key keeps URIs stable across equal inputs and
  // distinct across differing (data-version, kit, seed[, external-content]) — without leaking the key.
  const suffix = stableSuffix(bundleCacheKey(input, externalContentHash));
  return `ui://${slug}/${suffix}`;
}

/** Slugify the intent into a URL-safe, deterministic path segment (lowercase, dash-separated). */
function slugifyIntent(intent: string): string {
  const slug = intent
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : 'app';
}

/** A short, stable, hex-ish suffix derived from the cache key (FNV-1a 32-bit — deterministic). */
function stableSuffix(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    // FNV prime multiply, kept in 32-bit space.
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Project a route's plan to a `ui://` resource — the FOURTH projection (FR-001). Deterministic and
 * cacheable on the human-HTML keys (FR-012); inert + iframe-free (FR-003, FR-015). The CSP is
 * derived from the grounded data (fail-closed, NFR-003) and permissions are empty unless declared
 * (FR-006) — derivation runs through `meta-ui` and throws (fail-closed) on an unresolvable origin.
 *
 * This SYNC entry point always emits the INLINE self-contained bundle (`text`/`blob`) — the
 * first-party-only path, unchanged. The EXTERNAL-URL path (governance) is the separate,
 * async {@link projectMcpAppExternal} (it must fetch + sanitise foreign HTML); it is opt-in via the
 * injected deps + the per-host allowlist, so this sync path's behaviour is byte-identical to before.
 */
export function projectMcpApp(
  input: McpAppsProjectionInput,
  options: ProjectOptions = {},
): UiResource {
  // _meta.ui FIRST: derivation fails closed on an unresolvable origin BEFORE we emit a bundle, so a
  // bad grounding never yields a permissive resource (NFR-003).
  const ui = buildMetaUi(input.grounding, options.display);

  const bundle = emitBundle(input.plan, input.kit, options.delivery ?? 'text');
  const uri = buildUri(input);

  const resource: UiResource = {
    uri,
    mimeType: MCP_APP_MIME,
    _meta: { ui },
    ...bundle, // exactly one of { text } | { blob }
  };

  return resource;
}

/**
 * The outcome of {@link projectMcpAppOrFallback}: either the projected `ui://` resource, or a
 * directive to fall back to the JSON/Markdown projection because a grounded origin was unresolvable
 * AND `failClosedCsp` is `json-fallback` (FR-020, D3). Discriminated on `mode` so the caller — the
 * contribution's `project()` — degrades WITHOUT emitting a `ui://` resource (never a throw, never a
 * permissive CSP).
 */
export type ProjectionOutcome =
  | { readonly mode: 'resource'; readonly resource: UiResource }
  | { readonly mode: 'json-fallback'; readonly reason: FailClosedCspError };

/**
 * Project a plan to a `ui://` resource UNDER the `failClosedCsp` policy (FR-020, D3). This is the
 * fallback-aware sibling of {@link projectMcpApp}: it runs the SAME inline projection, but drives CSP
 * derivation through the policy so the `json-fallback` selection actually reaches the projection path
 * (the gap: {@link projectMcpApp} always calls the throw-only {@link buildMetaUi}, so `json-fallback`
 * in ever.yml had no effect end-to-end).
 *   - `deny` (default) — identical to {@link projectMcpApp}: derivation THROWS on an unresolvable
 *     origin BEFORE any bundle is emitted (NFR-003, unchanged).
 *   - `json-fallback`  — returns `{ mode: 'json-fallback', reason }` instead of throwing, so the
 *     caller emits NO inert HTML and degrades to the SAFE JSON/Markdown projection of the same plan.
 * A grounding that resolves cleanly always yields `{ mode: 'resource', resource }` regardless of policy.
 */
export function projectMcpAppOrFallback(
  input: McpAppsProjectionInput,
  mode: FailClosedCspMode,
  options: ProjectOptions = {},
): ProjectionOutcome {
  // _meta.ui FIRST: under `deny` this throws (fail-closed) before any bundle; under `json-fallback`
  // it returns the fallback directive so no resource is emitted (NFR-003 holds under both policies).
  const meta = buildMetaUiOrFallback(input.grounding, mode, options.display);
  if (meta.mode === 'json-fallback') {
    return { mode: 'json-fallback', reason: meta.reason };
  }

  const bundle = emitBundle(input.plan, input.kit, options.delivery ?? 'text');
  const uri = buildUri(input);
  return {
    mode: 'resource',
    resource: {
      uri,
      mimeType: MCP_APP_MIME,
      _meta: { ui: meta.ui },
      ...bundle, // exactly one of { text } | { blob }
    },
  };
}

/** Carry the sanitised inert HTML in the requested delivery mode (mirrors `emit-bundle`'s shape). */
function deliverHtml(html: string, delivery: Delivery): EmittedBundle {
  // Belt-and-braces: the sanitiser already proved this inert, but re-assert no-iframe here too so the
  // external bundle clears the SAME guard the inline bundle does before it is wrapped in a resource.
  assertNoIframe(html, 'the emitted external ui:// bundle');
  return delivery === 'blob'
    ? { blob: Buffer.from(html, 'utf8').toString('base64') }
    : { text: html };
}

/**
 * Project a plan that references an EXTERNAL URL to a `ui://` resource (governance), SAFELY.
 *
 * When the plan carries `meta.externalUrl` AND that URL's host is on the configured `externalUiHosts`
 * allowlist, the server FETCHES the HTML, runs it through the SAME §58 inert / no-iframe sanitiser as
 * any projected UI (the bytes are UNTRUSTED — Principle 5/6), and emits the PROVEN-inert result. The
 * fetched content's hash is folded into both the `ui://` URI and the cache key, so a changed external
 * resource invalidates (FR-012).
 *
 * It is SECURE-BY-DEFAULT and additive:
 *   - no `meta.externalUrl` ⇒ falls through to the inline {@link projectMcpApp} (today's behaviour);
 *   - host NOT on the allowlist (default `[]` ⇒ none) ⇒ falls through to the inline bundle — the
 *     external-URL capability is simply unsupported for that host (the existing deferred posture);
 *   - http(s) only; a host that resolves to a private/internal/loopback/link-local/metadata address
 *     is rejected by the SSRF guard; un-sanitisable content fails closed. Each of these throws a typed
 *     {@link ExternalUiRejected} (re-thrown), so a caller can distinguish "rejected" from "inlined".
 *
 * The `_meta.ui` CSP/permissions are still derived from the grounding (fail-closed) exactly as for the
 * inline path — the external content does not widen the CSP.
 */
export async function projectMcpAppExternal(
  input: McpAppsProjectionInput,
  options: ProjectExternalOptions,
): Promise<UiResource> {
  const externalUrl = input.plan.meta?.externalUrl;

  // No external URL ⇒ the inline first-party path (byte-identical to before). The allowlist gate runs
  // inside `resolveExternalUi`; an off-allowlist host returns a typed reject that we map back to the
  // inline bundle below (the capability is opt-in per host, default none = first-party-only).
  if (externalUrl === undefined) {
    return projectMcpApp(input, options);
  }

  // _meta.ui FIRST (fail-closed on an unresolvable origin) — same ordering as the inline path.
  const ui = buildMetaUi(input.grounding, options.display);

  // Resolve the external resource through the four-stage secure pipeline (allowlist → SSRF → fetch →
  // sanitise). A non-allowlisted host yields a typed `host-not-allowlisted` reject; we honour the
  // governance "off-allowlist ⇒ existing deferred behaviour" by falling back to the inline bundle.
  let resolved;
  try {
    resolved = await resolveExternalUi(externalUrl, options.external);
  } catch (err) {
    // Re-thrown for non-allowlist rejects (unsafe address / fetch failure / unsafe content) so the
    // caller sees a typed failure rather than silently getting first-party content for an ALLOWLISTED
    // host that turned out to be dangerous. An off-allowlist host, by contrast, is "unsupported" and
    // degrades to the inline bundle (today's posture).
    if (err instanceof ExternalUiRejected && err.reason === 'host-not-allowlisted') {
      return projectMcpApp(input, options);
    }
    throw err;
  }

  const bundle = deliverHtml(resolved.html, options.delivery ?? 'text');
  const uri = buildUri(input, resolved.contentHash);

  return {
    uri,
    mimeType: MCP_APP_MIME,
    _meta: { ui },
    ...bundle, // exactly one of { text } | { blob }
  };
}
