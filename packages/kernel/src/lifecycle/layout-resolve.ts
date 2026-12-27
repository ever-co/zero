/**
 * Resolve-once-at-boot of the always-on layout seam + the observability emit (036; T026/T038/T039/T041).
 *
 * Runs EARLY in the kernel `boot()` — BEFORE provider/runtime selection — per the contract:
 * "the layout is resolved once at boot (before provider/runtime selection) and then frozen for the
 * process lifetime." This is distinct from the 035 runtime resolve, which runs AFTER providers; the
 * layout view supplies per-concept *locations* the later phases consume, so it must exist first.
 *
 * The `ProjectLayoutRef` / `ever.layout` token is the SINGLE always-on resolver — there is NO
 * `providers:`/`layout:`-as-selection entry that picks it, and the kernel does NOT bind it through
 * the generic provider passes. What varies per project is the `ProjectLayout` this resolver
 * produces; the resolver itself is fixed.
 *
 * This unit:
 *   1. calls the U4 read-only recognizer ({@link recognizeLayout}) ONCE, threading the host-parsed
 *      `ever.yml` `layout:` overrides (tier-1 `config` precedence) + the `runtimePluginEnabled`
 *      gate (derived at boot from whether a `runtime:` selection is present — the only spot the
 *      layout seam consults runtime-plugin presence), and folds the per-concept candidates through
 *      the PURE @ever-zero/core assembler into a frozen `ProjectLayout`;
 *   2. emits one `ever.layout.binding` event per bound concept on the EXISTING `ObservabilityPoint`
 *      (no new telemetry channel — the sinks accumulated on `ever.observability` receive it). The
 *      event projection ({@link bindingEvent}) is PURE data in @ever-zero/core; the actual emit happens
 *      HERE, at the kernel layer, because IO-free core cannot runtime-import the point (P8);
 *   3. returns the frozen `ProjectLayout` + `LayoutResolution` (the config name + which concepts the
 *      `ever.yml` `layout:` overrode), cached for the process lifetime.
 *
 * Vendor-free (CON-001): imports only the structural layout-seam surface + the pure projection from
 * @ever-zero/core, the U4 recognizer, the kernel's own registry/token, and the structural obs
 * contribution type. No model call, no network — recognition is read-only over the repo root (P9).
 *
 * NATIVE spec => GENERIC phrasing only (no product names). ADDITIVE: produces a view on top of the
 * existing single-path `KernelOptions.root`; replaces nothing (CON-001).
 *
 * @ever-zero/kernel · packages/kernel/src/lifecycle/layout-resolve.ts
 */

import {
  bindingEvent,
  LAYOUT_CONCEPTS,
  type Concept,
  type DetectOptions,
  type Event,
  type LayoutBinding,
  type LayoutResolution,
  type ObservabilityContribution,
} from '@ever-zero/core';
import { recognizeLayout } from './layout-recognize.js';
import { Selection } from '../config/select.js';
import type { Registry } from '../registry/registry.js';
import { extensionPoint } from '../registry/token.js';

/**
 * The root config file name (`ever.yml`) reported on a {@link LayoutResolution} when the host
 * supplied a `layout:` override map. The kernel never opens `ever.yml` itself (FR-012); it only
 * knows the file produced the overrides because the host parsed them into the selection.
 */
export const ROOT_CONFIG_NAME = 'ever.yml';

/**
 * The existing observability point id (owned by @ever-zero/plugin's `definePoint('ever.observability')`).
 * The kernel addresses it BY ID through its own `extensionPoint` factory so it never depends on
 * @ever-zero/plugin at runtime — the registry keys contributions by id, so the reconstructed point
 * reaches the SAME accumulated sinks (no new channel; CON-001).
 */
const OBSERVABILITY_POINT_ID = 'ever.observability';
const ObservabilityPoint =
  extensionPoint<ObservabilityContribution>(OBSERVABILITY_POINT_ID);

/** Inputs the kernel hands {@link resolveProjectLayout} once at boot. */
export interface ResolveLayoutInit {
  /** The repository root === `KernelOptions.root`. */
  readonly root: string;
  /** The normalized ever.yml selection surface (reads the `layout:` map + `runtime:` presence). */
  readonly selection: Selection;
  /** The registry the obs sinks accumulated into (the per-concept events emit onto its sinks). */
  readonly registry: Registry;
  /**
   * Whether a runtime plugin is enabled for this boot — gates the `filesystem` (`agent/`) convention
   * fingerprint (OSS-only default: a bare `agent/` falls through to `.ever/` unless a runtime plugin
   * is present). When omitted, derived from whether a `runtime:` selection is present.
   */
  readonly runtimePluginEnabled?: boolean;
}

/**
 * Resolve the always-on layout ONCE at boot and emit the per-concept decision on the existing
 * observability point. Returns the frozen `LayoutResolution` (the frozen `ProjectLayout` + the
 * config name + the overridden concepts) to cache for the process lifetime. Read-only + creds-free:
 * the single scan never writes/renames/executes, and nothing here calls a model or the network.
 *
 * Convenience entry that {@link computeLayoutResolution}s THEN emits in one call — used by callers
 * (and the unit suites) where the observability sinks are already accumulated on the registry. The
 * kernel boot, which resolves the layout EARLY (before providers, before the register phase
 * accumulates sinks), uses the two-step form instead ({@link computeLayoutResolution} early +
 * {@link emitLayoutDecisions} after register) so the per-concept events still reach sinks that
 * register later — the resolution is decided once early, the emit follows when sinks exist.
 */
export async function resolveProjectLayout(
  init: ResolveLayoutInit,
): Promise<LayoutResolution> {
  const resolution = await computeLayoutResolution(init);
  emitLayoutDecisions(init.registry, resolution);
  return resolution;
}

/**
 * Compute the frozen `LayoutResolution` from the ONE read-only scan + the host-parsed overrides,
 * WITHOUT emitting. Pure-of-observability: the kernel calls this EARLY in boot (before providers) so
 * the frozen layout is decided once, before any phase that might consume per-concept locations.
 */
export async function computeLayoutResolution(
  init: Omit<ResolveLayoutInit, 'registry'> & { registry?: Registry },
): Promise<LayoutResolution> {
  const overrides = init.selection.layout();
  const runtimePluginEnabled =
    init.runtimePluginEnabled ?? init.selection.selectedFor('runtime') !== undefined;

  const detectOpts: DetectOptions = {
    runtimePluginEnabled,
    ...(overrides !== undefined ? { layoutOverride: overrides } : {}),
  };
  const result = await recognizeLayout(init.root, detectOpts);
  const layout = result.chosen;

  // The concepts the ever.yml `layout:` actually overrode (source === 'config'), for the audit
  // record. Empty when no `layout:` key was present.
  const overridden: Concept[] = [];
  for (const concept of LAYOUT_CONCEPTS) {
    const binding = layout.resolve(concept);
    if (binding !== undefined && binding.source === 'config') overridden.push(concept);
  }

  return Object.freeze({
    layout,
    configName: overrides !== undefined ? ROOT_CONFIG_NAME : undefined,
    overridden: Object.freeze(overridden) as readonly Concept[],
  });
}

/**
 * Emit one `ever.layout.binding` event per bound concept of an already-computed
 * {@link LayoutResolution} onto every sink accumulated on the existing observability point. No new
 * telemetry channel; the projection is pure @ever-zero/core data and the emit is here because IO-free
 * core cannot runtime-import the point (P8). A throwing sink is contained (fire-and-forget).
 */
export function emitLayoutDecisions(registry: Registry, resolution: LayoutResolution): void {
  const { layout } = resolution;
  emitDecisions(registry, layout.resolve.bind(layout), layout.locate.bind(layout));
}

/**
 * Emit the per-concept `ever.layout.binding` event onto every sink accumulated on the existing
 * observability point. A sink is a host/plugin contribution; a throwing sink must NOT abort boot, so
 * each `emit` is wrapped (observability is fire-and-forget, like the parallel `observe` phase). No
 * new channel is introduced — the event is the pure projection of the chosen binding.
 */
function emitDecisions(
  registry: Registry,
  resolve: (concept: Concept) => LayoutBinding | undefined,
  locate: (concept: Concept) => readonly LayoutBinding[],
): void {
  const sinks = registry.contributions(ObservabilityPoint);
  if (sinks.length === 0) return; // nothing to notify — boot unchanged
  for (const concept of LAYOUT_CONCEPTS) {
    const binding = resolve(concept);
    if (binding === undefined) continue; // unbound concept emits nothing
    // `considered` = every recognized location for the concept (>1 = dual/union); the pure
    // projection derives `alternatives` (non-chosen paths) from it.
    const considered = locate(concept).flatMap((b) =>
      b.paths.map((path) => ({ convention: b.convention, path, source: 'detected' as const })),
    );
    const event = bindingEvent(binding, considered);
    // The pure `LayoutBindingEvent` is a closed readonly shape; the obs point's `emit` takes the
    // open `Event` ({ [key: string]: unknown }). Spread into a plain `Event` record so the closed
    // event flows onto the existing point WITHOUT widening the pure @ever-zero/core type (no new channel;
    // every field — name/concept/convention/path/source/alternatives/overridden — is preserved).
    const payload: Event = { ...event };
    for (const sink of sinks) {
      try {
        sink.emit(payload);
      } catch {
        // Contain a throwing sink: one bad exporter never aborts the layout resolve (fire-and-forget).
      }
    }
  }
}
