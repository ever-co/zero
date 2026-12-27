/**
 * @ever-zero/deploy-vercel — the data-repo WATCH EDGE transport contract.
 *
 * Feature 031-remote-watch-deploy. The deployed target WATCHES the data repo and chooses the
 * cheapest re-render path per change — it does NOT blindly rebuild (§15.4). The DECISION
 * (classify → act) is host-independent and IDENTICAL on every target; only the TRANSPORT differs
 * (§15.3 closing paragraph; §15.4: "a thin adapter per deploy target … same decision logic,
 * different transport"). FR-003..FR-008, FR-015, FR-020, FR-021; NFR-001..NFR-007.
 *
 * P1-3 / NFR-001: the shared decision is now a SINGLE implementation in `@ever-zero/runtime`
 * (`src/watch/decision.ts`). This module IMPORTS and RE-EXPORTS that one decision
 * (`classify` / `decideAction` / `decide` + their types) so no adapter forks the policy. Only the
 * Vercel-specific TRANSPORT socket (`WatchEdge`, `WatchTarget`, `WatchTransport`) is owned here.
 *
 * Consumes (types only) from adjacent features — NEVER redefined here:
 *   - the host-independent decision         (@ever-zero/runtime, 031 §15.4) — classify/decideAction/decide
 *   - CacheDriverChoice                     (./contract.ts, 010-deploy-targets §15.3/§N.2) — KV/Redis/disk
 *
 * This file imports NO Git host SDK and NO deploy-vendor SDK — a pure transport contract over the
 * shared pure decision (CON-001, NFR-001).
 */

import type { CacheDriverChoice } from "./contract.js"; // §15.3/§N.2 — KV/Redis/disk target

// ---------------------------------------------------------------------------
// The ONE shared host-independent decision (P1-3, NFR-001) — re-exported from @ever-zero/runtime.
// classify → decideAction → decide is implemented ONCE in @ever-zero/runtime/src/watch/decision.ts;
// every deploy-* adapter delegates here so the policy is never forked (NFR-001, FR-008).
// ---------------------------------------------------------------------------

export {
  classifyWatch as classify,
  decideWatchAction as decideAction,
  decideWatch as decide,
  isRevalidate,
  isRebake,
  // The DEFAULT path→signal table (frozen) from the ONE shared decision, so adapters can INSPECT or
  // EXTEND the structural-path policy (`[...DEFAULT_STRUCTURAL_PATHS, …]`) without re-stating it here
  // (additive; the decision logic itself is never forked — NFR-001).
  DEFAULT_STRUCTURAL_PATHS,
} from "@ever-zero/runtime";
export type {
  PushEvent,
  DiffClass,
  StructuralReason,
  DiffClassification,
  RevalidateAction,
  RebakeAction,
  ReRenderAction,
  WatchSecrets,
  RouteDependencyGraph,
  // Additive tuning seam for the shared decision: a custom `contentRoot` / `structuralPaths` table.
  // Every field is OPTIONAL and defaults to the established behavior, so the policy is unchanged for
  // every existing caller (NFR-001). Re-exported under the runtime's public names.
  WatchClassifyOptions as ClassifyOptions,
  WatchStructuralPathRule as StructuralPathRule,
} from "@ever-zero/runtime";

// The transport socket below references the shared action/event types by import.
import type {
  PushEvent,
  ReRenderAction,
  RevalidateAction,
  RebakeAction,
  WatchClassifyOptions as ClassifyOptions,
} from "@ever-zero/runtime";

// ---------------------------------------------------------------------------
// The WATCH EDGE — decision (shared, host-independent) + transport (Vercel-specific)
// ---------------------------------------------------------------------------

/** §15.3 a–d. The decision is identical for all; the transport differs. */
export type WatchTarget = "vercel" | "ever.co" | "cloudflare" | "node";

export type WatchTransport =
  | "github-push-webhook" // Vercel / VPS (§15.3 b/d)
  | "github-app" // ever.co native, zero-config (§15.3 a)
  | "worker-receiver" // Cloudflare (§15.3 c)
  | "process-receiver"; // VPS/container (§15.3 d)

export interface WatchEdge {
  readonly target: WatchTarget;
  readonly transport: WatchTransport;

  /**
   * HOST-INDEPENDENT decision (FR-003..FR-008, FR-020). Implemented ONCE in `@ever-zero/runtime` (via the
   * shared `decide` policy re-exported above) and shared by every adapter; no adapter may fork it
   * (NFR-001). Classifies the diff (§15.4 Table 39) and returns the tier-aware action. Invalidation
   * keys off `dataVersion` so it is PRECISE, not a blanket purge (FR-007, §15.4 caption to Table 39).
   * A `mixed` diff escalates to `rebake` — the highest-cost action the diff requires (FR-020). Assumes
   * the push has already been verified upstream (FR-015).
   *
   * @param options OPTIONAL, additive tuning of the shared classification policy (a custom
   *   `contentRoot` / `structuralPaths` table). Defaults to the established behavior, so an existing
   *   `edge.decide(push)` caller is completely unaffected; the decision is still the ONE shared
   *   `@ever-zero/runtime` policy — only its inputs are tuned, never the logic (NFR-001).
   */
  decide(push: PushEvent, options?: ClassifyOptions): ReRenderAction;

  /** TRANSPORT: apply a revalidate via this host's mechanism (Vercel: Ever Zero's own BO-API ISR route). */
  revalidate(action: RevalidateAction): Promise<void>;

  /** TRANSPORT: apply a rebake (POST the Deploy Hook URL / ever.co equivalent). */
  triggerRebake(action: RebakeAction): Promise<void>;

  /** TRANSPORT (CF/VPS): invalidate KV/Redis/disk for the affected keys in place (§15.3 c/d, FR-011). */
  invalidateKeys?(keys: readonly string[], driver: CacheDriverChoice): Promise<void>;
}
