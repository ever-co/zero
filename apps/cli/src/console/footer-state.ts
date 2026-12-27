/**
 * console/footer-state — the status footer model (FR-013/-014, NFR-007).
 *
 * The footer surfaces: model · mode · token/cost · branch · live preview URL · deployed URL. The
 * `model` field reflects whatever the Gateway ROUTED (Principle 8) — never a hard-wired vendor.
 * The preview URL is openable behind a stable URL space (Principle 11).
 *
 * Every mutator returns a NEW value (the state is treated as immutable) so a render never observes a
 * half-updated footer; the renderer derives its single line from {@link formatFooter}.
 */

import type { PermissionMode } from "./contracts.js";

export interface FooterState {
  /** the routed model (reflects the resolved AgentProvider; may be "resolving" pre-first-render). */
  model: string;
  mode: PermissionMode;
  tokens: number;
  costUsd: number;
  branch: string;
  /** the current live preview URL (e.g. http://localhost:3000); null before the first render. */
  previewUrl: string | null;
  /** the deployed URL once the site has been deployed; null otherwise. */
  deployedUrl: string | null;
}

/** The placeholder the footer shows for the model before the Gateway has routed one. */
export const RESOLVING_MODEL = "resolving…";

/** The initial footer state before the first render (Clarification: pre-render placeholder). */
export function initialFooter(branch: string, mode: PermissionMode): FooterState {
  return {
    model: RESOLVING_MODEL,
    mode,
    tokens: 0,
    costUsd: 0,
    branch,
    previewUrl: null,
    deployedUrl: null,
  };
}

/** Update the preview URL once the dev server is up (FR-013). */
export function withPreviewUrl(state: FooterState, url: string): FooterState {
  return { ...state, previewUrl: url };
}

/** Update the deployed URL once the site has been deployed (FR-013). */
export function withDeployedUrl(state: FooterState, url: string): FooterState {
  return { ...state, deployedUrl: url };
}

/** Reflect the model the Gateway routed (Principle 8) — replaces the resolving placeholder. */
export function withModel(state: FooterState, model: string): FooterState {
  return { ...state, model };
}

/** Reflect the active permission mode (the `/mode` operate command surfaces it here, FR-014). */
export function withMode(state: FooterState, mode: PermissionMode): FooterState {
  return { ...state, mode };
}

/**
 * Accumulate token + cost usage for the running turn (NFR-007). Both default to a no-op delta so a
 * caller may update one without the other; negative deltas are clamped to 0 so the footer never
 * shows a negative spend.
 */
export function withUsage(
  state: FooterState,
  delta: { tokens?: number; costUsd?: number },
): FooterState {
  return {
    ...state,
    tokens: Math.max(0, state.tokens + (delta.tokens ?? 0)),
    costUsd: Math.max(0, state.costUsd + (delta.costUsd ?? 0)),
  };
}

/**
 * Render the footer's single status line: `model · mode · $cost · branch · preview [· deployed]`.
 * The deployed URL is appended only once present. This is the one place the footer line is formatted
 * so the Ink `<Footer/>` and any non-Ink surface (logs, tests) agree (DRY, NFR-007).
 */
export function formatFooter(state: FooterState): string {
  const preview = state.previewUrl ?? "(no preview yet)";
  const parts = [
    `model ${state.model}`,
    `mode ${state.mode}`,
    `$${state.costUsd.toFixed(4)}`,
    state.branch,
    preview,
  ];
  if (state.deployedUrl !== null) parts.push(`deployed ${state.deployedUrl}`);
  return parts.join("  ·  ");
}
