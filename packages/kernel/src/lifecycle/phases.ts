/**
 * The named lifecycle phases + their declared kinds (FR-006, FR-009; §73.1).
 *
 * Verbatim order from §73.1 (data-model §156-167):
 *
 *   load → config → select → resolve → register → render:setup / server:setup
 *        → build → deploy → observe
 *
 * Plus a `teardown` phase that runs OUT of the forward boot path — only when a
 * plugin is unloaded (`0 remove <name>` / kernel dispose). It is the inverse of
 * `load`: where `load` brings a plugin's contributions in, `teardown` lets the
 * plugin release them. It is therefore neither a boot phase nor a post-boot
 * (build/deploy/observe) phase; it lives in its own {@link UNLOAD_PHASES} list
 * and is driven by `KernelImpl.unload()`.
 *
 * `load`, `select`, and `register` are kernel-internal phases (no plugin hook
 * taps them directly): `load` reads manifests + derives grants; `select` reads
 * the ever.yml selection surface; `register` invokes each plugin's `register()`
 * method directly (see `KernelImpl.runRegister`). The rest map to
 * `LifecycleHooks` keys and run through a `HookKind` bus runner.
 *
 * NOTE on `register` (honesty fix): `register` is driven by the kernel as a
 * synchronous, in-order loop over `plugin.register()` — every contribution
 * accumulates into the registry, kept in registration order (FR-004). It is NOT
 * a `'parallel'` hook: parallel means unordered, fire-and-forget side-effects
 * over a `LifecycleHooks` tap (the `observe` semantics), which `register` is
 * not — it has no `LifecycleHooks` key and never touches a `HookKind` runner.
 * So it is marked `'internal'`, exactly like `load`/`select`, to match how the
 * kernel actually executes it. The "no inter-contribution ordering dependency"
 * property that motivated the old `'parallel'` label is a registry property
 * (all contributions stay active), not the phase runner's execution kind.
 *
 * TEARDOWN/UNLOAD (Governance resolution): `0 remove <name>` needs to cleanly
 * unwire a plugin, so a `teardown` phase mirrors `load` as its inverse. It is
 * additive — it never runs in the forward boot/post-boot walk — so the canonical
 * boot order above is unchanged; it only runs on an explicit unload. Kind is
 * `sequential` (run in order, awaited) and it taps the `teardown` LifecycleHook
 * so a plugin can dispose what it wired up. The kernel drives it in REVERSE load
 * order (`KernelImpl.unload()`): a plugin tears down before the ones it loaded
 * after / depended on, so it never observes a dependency removed under it.
 */

import type { HookKind } from './kinds.js';
import type { LifecycleHooks } from '../types.js';

/** The lifecycle phase identifiers, in their canonical run order. */
export type PhaseName =
  | 'load'
  | 'config'
  | 'select'
  | 'resolve'
  | 'register'
  | 'render:setup'
  | 'server:setup'
  | 'build'
  | 'deploy'
  | 'observe'
  | 'teardown';

/** Phases that map to a tappable `LifecycleHooks` key. */
export type HookPhaseName = keyof LifecycleHooks;

export interface PhaseSpec {
  readonly name: PhaseName;
  /** Resolution kind, or `'internal'` for kernel-only phases (load/select). */
  readonly kind: HookKind | 'internal';
  /** The `LifecycleHooks` key plugins tap, if any. */
  readonly hook?: HookPhaseName | ReadonlyArray<HookPhaseName>;
}

/**
 * The ordered phase table. The kernel walks this in order at boot; the order is
 * the contract (acceptance §4, quickstart §4).
 */
export const PHASES: readonly PhaseSpec[] = [
  { name: 'load', kind: 'internal' },
  { name: 'config', kind: 'waterfall', hook: 'config' },
  { name: 'select', kind: 'internal' },
  { name: 'resolve', kind: 'first-bail', hook: ['repo:resolve', 'model:resolve'] },
  // `register` is kernel-internal: the kernel loops `plugin.register()` in order
  // and every contribution accumulates (FR-004). It taps no `LifecycleHooks` key
  // and runs through no `HookKind` runner, so 'internal' is the honest kind (the
  // old 'parallel' label implied an unordered fire-and-forget bus hook it is not).
  { name: 'register', kind: 'internal' },
  { name: 'render:setup', kind: 'sequential', hook: 'render:setup' },
  { name: 'server:setup', kind: 'sequential', hook: 'server:setup' },
  { name: 'build', kind: 'sequential', hook: 'build' },
  { name: 'deploy', kind: 'sequential', hook: 'deploy' },
  { name: 'observe', kind: 'parallel', hook: 'observe' },
  // `teardown` is the inverse of `load`: it runs ONLY on an explicit unload
  // (`0 remove <name>` / dispose), never in the forward boot walk. Sequential +
  // awaited (like build/deploy) so a plugin's dispose completes before the next
  // tears down; the kernel drives the taps in REVERSE load order (unload()).
  { name: 'teardown', kind: 'sequential', hook: 'teardown' },
] as const;

const PHASE_INDEX: ReadonlyMap<PhaseName, number> = new Map(
  PHASES.map((p, i) => [p.name, i] as const),
);

const PHASE_BY_NAME: ReadonlyMap<PhaseName, PhaseSpec> = new Map(
  PHASES.map((p) => [p.name, p] as const),
);

/** Look up a phase spec by name (O(1)). Throws on an unknown phase name. */
export function phase(name: PhaseName): PhaseSpec {
  const found = PHASE_BY_NAME.get(name);
  if (found === undefined) {
    throw new Error(`Unknown lifecycle phase: ${name}`);
  }
  return found;
}

/**
 * Compare two phases by their canonical order (negative if `a` runs before `b`).
 * Throws on an unknown phase name rather than silently treating it as first, so
 * an ordering bug surfaces loudly instead of corrupting sort order.
 */
export function comparePhaseOrder(a: PhaseName, b: PhaseName): number {
  const ia = PHASE_INDEX.get(a);
  const ib = PHASE_INDEX.get(b);
  if (ia === undefined) throw new Error(`Unknown lifecycle phase: ${a}`);
  if (ib === undefined) throw new Error(`Unknown lifecycle phase: ${b}`);
  return ia - ib;
}

/** The phases that run during `boot` (everything up to and including server:setup). */
export const BOOT_PHASES: readonly PhaseName[] = [
  'load',
  'config',
  'select',
  'resolve',
  'register',
  'render:setup',
  'server:setup',
];

/** The phases run on demand AFTER boot. */
export const POST_BOOT_PHASES: readonly PhaseName[] = ['build', 'deploy', 'observe'];

/**
 * The phases run on an explicit UNLOAD (the inverse of boot). These run only
 * when a plugin is removed/disposed (`0 remove <name>`), never during the
 * forward boot or post-boot walk — so `BOOT_PHASES` / `POST_BOOT_PHASES` stay
 * unchanged and a plain boot+serve never touches teardown.
 */
export const UNLOAD_PHASES: readonly PhaseName[] = ['teardown'];

/** Runtime guard: is `name` one of the canonical lifecycle phase names? */
export function isPhaseName(name: string): name is PhaseName {
  return PHASE_INDEX.has(name as PhaseName);
}
