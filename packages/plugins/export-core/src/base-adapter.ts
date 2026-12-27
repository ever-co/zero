/**
 * @ever-zero/export-core — the base `ExportAdapter` skeleton (a 037 `MaterializationTarget`).
 *
 * Role: the keystone, anti-"two-engines" skeleton. `createBaseAdapter` builds an {@link ExportAdapter}
 * — which IS a 037 `MaterializationTarget` (037 owns the seam) — that DECLARES its manifest, reports
 * its honest per-run fidelity, and (optionally) wires the framework's OWN L2 validator. It DELEGATES
 * the entire six-step pipeline — generate, eval-gate, cache, commit, provenance — to @ever-zero/runtime's
 * `materialize(target-id, layout, opts, deps)` driver with `deps.target = this adapter`. The adapter
 * OWNS NO cache/gate/commit/generate member: every artifact is BORN `Untrusted` by the engine and
 * cleared ONLY by the policy gate (NFR-004; 037 FR-026; Principle 6).
 *
 * `runViaEngine` is the thin call site that hands the adapter to the runtime driver — it imports the
 * REAL `materialize` driver from `@ever-zero/runtime` and threads the adapter through `deps.target`, so the
 * delegation is structural, not described. (Tests drive a scripted engine harness standing in for the
 * resolved 037 provider; this helper proves the call shape compiles against the real driver.)
 *
 * FR/CON: FR-002 (declare the manifest), NFR-004 (delegate the engine — own none of it), 037 FR-026
 *   (export targets emit deterministic/copy; the AI path is the SAME render engine), acceptance #1/#6.
 */

import type {
  ArtifactManifest,
  FidelityMap,
  MaterializedArtifact,
  ResolvedLayoutView,
  TargetContext,
  Untrusted,
} from "@ever-zero/core";
import {
  materialize,
  type MaterializeDeps,
  type MaterializeOptions,
} from "@ever-zero/runtime";
import type {
  AdapterFidelity,
  ExportAdapter,
  ExportAdapterInfo,
  ExportTarget,
} from "./contracts.js";

/** The static config a concrete `@ever-zero/export-*` adapter passes to {@link createBaseAdapter}. */
export interface BaseAdapterConfig {
  /** The named export target id (the `MaterializationTarget.id`). */
  readonly id: ExportTarget;
  /** The static spec sheet (label, shape, declared fidelity, least-privilege footprint). */
  readonly info: ExportAdapterInfo;
  /** STEP 1 (037) — PURE over `TargetContext`: declare WHICH framework artifacts this agent needs. */
  readonly declareManifest: (ctx: TargetContext) => ArtifactManifest;
  /**
   * Optional per-run fidelity override (sharpen `full`->`partial`/`absent` for elements THIS agent
   * uses that the target cannot express). Defaults to the static declared fidelity (info.fidelity).
   */
  readonly fidelityFor?: (ctx: TargetContext) => FidelityMap;
  /** STEP 4 (037, L2) — optional: the framework's OWN validator via its public surface (no reimpl). */
  readonly validate?: ExportAdapter["validate"];
}

/**
 * Build a base {@link ExportAdapter}. The returned object is a 037 `MaterializationTarget` plus the
 * export additions (`info`, `fidelityFor`) — and DELIBERATELY exposes NO `materialize`/`cacheKey`/
 * `commit` member: those are the engine's, never the adapter's (NFR-004). The default `fidelityFor`
 * projects the static declared fidelity into the real core `FidelityMap`.
 */
export function createBaseAdapter(config: BaseAdapterConfig): ExportAdapter {
  const declaredMap: FidelityMap = config.info.fidelity.toFidelityMap();
  const adapter: ExportAdapter = {
    id: config.id,
    info: config.info,
    declareManifest: config.declareManifest,
    fidelityFor: config.fidelityFor ?? (() => declaredMap),
    ...(config.validate ? { validate: config.validate } : {}),
  };
  return adapter;
}

/** Project an {@link AdapterFidelity} into the real core `FidelityMap` (convenience for adapters). */
export function fidelityMapOf(fidelity: AdapterFidelity): FidelityMap {
  return fidelity.toFidelityMap();
}

/**
 * The thin DELEGATION call site: hand `adapter` to the REAL @ever-zero/runtime `materialize` driver via
 * `deps.target`, with the adapter's id as the selected materialization target. The driver owns the
 * six steps; the result rides out `Untrusted<MaterializedArtifact[]>` (born Untrusted, cleared by the
 * driver's policy gate). The adapter contributes ONLY its `declareManifest` + the L2 `validate`
 * hook — it owns no engine (NFR-004). `deps` is everything-but-the-target (the host wires the
 * resolved seams: AgentProvider, cache, policyGate, runtimeValidator, emit, …).
 */
export function runViaEngine(
  adapter: ExportAdapter,
  layout: ResolvedLayoutView,
  opts: MaterializeOptions,
  deps: Omit<MaterializeDeps, "target">,
): Promise<Untrusted<MaterializedArtifact[]>> {
  // deps.target = the adapter — the engine dispatches its declareManifest + validate hook.
  return materialize(adapter.id, layout, opts, { ...deps, target: adapter });
}
