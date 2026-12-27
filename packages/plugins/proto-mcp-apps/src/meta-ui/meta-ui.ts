/**
 * @ever-zero/proto-mcp-apps — assemble the `_meta.ui` block from the derived CSP + permissions.
 *
 * Composes `UiMeta { csp, permissions, display? }` (FR-004) from `derive-csp` + `derive-permissions`,
 * plus any spec-permitted border/display preferences. Restrictive by default: the CSP is derived
 * (never `*`, fail-closed) and permissions are empty unless declared. The result is what the host
 * reads to construct the iframe `sandbox`, the CSP, and the `Permissions-Policy` (NFR-007 — the
 * bundle/_meta is host-agnostic; per-host application is the host's job).
 *
 * Spec: FR-004, FR-005, FR-006, NFR-003. Design: §36, §4.
 */

import type { GroundingContext, UiMeta } from '../types.js';
import {
  assertNoWildcard,
  deriveCsp,
  deriveCspOrFallback,
  DEFAULT_FAIL_CLOSED_CSP,
  type FailClosedCspError,
  type FailClosedCspMode,
} from './derive-csp.js';
import { derivePermissions } from './derive-permissions.js';

/** Optional, spec-permitted display preferences a plan may carry (border/preferred size, FR-004). */
export interface DisplayPrefs {
  border?: boolean;
  preferredSize?: { w?: number; h?: number };
}

/**
 * Build `_meta.ui`. The CSP is derived strictly from the grounded sources and asserted free of
 * wildcards (defence-in-depth, NFR-003); permissions are empty unless declared (FR-006). `display`
 * is included only when a non-empty preference is supplied (deterministic, host-agnostic).
 */
export function buildMetaUi(grounding: GroundingContext, display?: DisplayPrefs): UiMeta {
  const csp = deriveCsp(grounding);
  assertNoWildcard(csp); // belt-and-braces: no axis may carry `*` (NFR-003).

  const permissions = derivePermissions(grounding);

  const meta: UiMeta = { csp, permissions };

  if (display && (display.border !== undefined || display.preferredSize !== undefined)) {
    // exactOptionalPropertyTypes: only attach `display` when a real preference exists, so two
    // projections of the same plan with no prefs are byte-identical (FR-012).
    meta.display = display;
  }

  return meta;
}

/**
 * The outcome of {@link buildMetaUiOrFallback}: either the built `_meta.ui` (the inert-HTML surface
 * CAN ship), or a directive to fall back to the JSON/Markdown projection (a grounded origin was
 * unresolvable AND `failClosedCsp` is `json-fallback`). Discriminated on `mode` (FR-020, D3).
 */
export type MetaUiOutcome =
  | { readonly mode: 'meta'; readonly ui: UiMeta }
  | { readonly mode: 'json-fallback'; readonly reason: FailClosedCspError };

/**
 * Build `_meta.ui` under the `failClosedCsp` policy (FR-020, D3). Realizes the json-fallback branch
 * at the projection level so the CONTRIBUTION can act on it (the fixHint: the projection path must
 * call the fallback-aware derivation, not the always-throw {@link buildMetaUi}):
 *   - `deny` (default) — behaves exactly like {@link buildMetaUi}: derivation THROWS
 *     {@link FailClosedCspError} on an unresolvable origin (NFR-003, unchanged).
 *   - `json-fallback`  — on an unresolvable origin, returns `{ mode: 'json-fallback', reason }`
 *     instead of throwing, so the caller emits NO `ui://` resource and degrades to the SAFE
 *     JSON/Markdown projection of the same plan. A grounding that resolves cleanly always yields
 *     `{ mode: 'meta', ui }` regardless of policy — a permissive `*` is STILL never emitted.
 */
export function buildMetaUiOrFallback(
  grounding: GroundingContext,
  mode: FailClosedCspMode = DEFAULT_FAIL_CLOSED_CSP,
  display?: DisplayPrefs,
): MetaUiOutcome {
  const derivation = deriveCspOrFallback(grounding, mode);
  if (derivation.mode === 'json-fallback') {
    return { mode: 'json-fallback', reason: derivation.reason };
  }

  // The CSP resolved cleanly — assemble the rest of `_meta.ui` exactly as {@link buildMetaUi} does.
  assertNoWildcard(derivation.csp); // belt-and-braces: no axis may carry `*` (NFR-003).
  const permissions = derivePermissions(grounding);
  const ui: UiMeta = { csp: derivation.csp, permissions };
  if (display && (display.border !== undefined || display.preferredSize !== undefined)) {
    ui.display = display;
  }
  return { mode: 'meta', ui };
}
