/**
 * The typed lifecycle bus — a thin, type-safe wrapper over UnJS `hookable`
 * (D1; FR-006, §31).
 *
 * `hookable` is the registration/dispatch substrate that already powers Nitro.
 * The kernel needs MORE than `callHook`'s flat dispatch: it must drive each phase
 * with the correct KIND (waterfall / first-bail / sequential / parallel) in a
 * deterministic plugin order (enforce/apply). So the bus registers every tap on
 * `hookable` (so `callHook(phase, …)` works for ecosystem consumers) AND keeps an
 * ordered tap list the kind-runners in `kinds.ts` drive.
 *
 * Keeping `hookable` as the substrate (rather than a bespoke map) aligns the
 * kernel with the Nitro/UnJS stack end to end (§43).
 */

import { createHooks, type Hookable } from 'hookable';
import type { HookPhaseName } from './phases.js';
import type { LifecycleHooks } from '../types.js';
import type { Tap } from './kinds.js';

/**
 * The hookable event map: each phase is keyed by its `LifecycleHooks` name and
 * carries that hook's real signature, so `callHook(phase, …args)` invokes the
 * registered plugin taps directly.
 */
type BusEventMap = {
  [K in HookPhaseName]: (...args: Parameters<LifecycleHooks[K]>) => void | Promise<void>;
};

/**
 * The lifecycle bus. Plugins (or the kernel) register a typed tap per phase; the
 * bus records them in registration order so kind-runners can execute them
 * deterministically, and also registers them on `hookable`.
 */
export class LifecycleBus {
  private readonly hooks: Hookable<BusEventMap> = createHooks<BusEventMap>();
  /** Ordered taps per phase, captured as plugins register. */
  private readonly taps = new Map<HookPhaseName, Array<Tap<(...args: never[]) => unknown>>>();

  /**
   * Register a plugin's tap for a phase. The tap is recorded in order (for the
   * kind-runner) and registered on `hookable` (for `callHook` consumers).
   *
   * Tap ORDER is fixed at registration time: the kernel sorts plugins by
   * enforce/apply ONCE (safety/ordering.ts) and then registers every plugin's
   * hooks in that order (KernelImpl.boot → registerHooks). Because taps arrive
   * already-ordered, the recorded list is the execution order — there is no
   * post-hoc re-ordering step.
   */
  on<K extends HookPhaseName>(phase: K, plugin: string, fn: LifecycleHooks[K]): void {
    this.hooks.hook(phase, fn as BusEventMap[K]);
    let list = this.taps.get(phase);
    if (list === undefined) {
      list = [];
      this.taps.set(phase, list);
    }
    list.push({ plugin, fn: fn as (...args: never[]) => unknown });
  }

  /**
   * The ordered taps registered for a phase. The caller (kind-runner) decides how
   * to execute them, typed to the hook's signature.
   */
  tapsFor<K extends HookPhaseName>(phase: K): ReadonlyArray<Tap<LifecycleHooks[K]>> {
    return (this.taps.get(phase) ?? []) as unknown as ReadonlyArray<Tap<LifecycleHooks[K]>>;
  }

  /** Whether any plugin tapped this phase. */
  has(phase: HookPhaseName): boolean {
    const list = this.taps.get(phase);
    return list !== undefined && list.length > 0;
  }

  /** Number of taps registered for a phase (0 if none) — for diagnostics. */
  count(phase: HookPhaseName): number {
    return this.taps.get(phase)?.length ?? 0;
  }

  /** Every phase that currently has at least one registered tap (diagnostics). */
  tappedPhases(): HookPhaseName[] {
    const out: HookPhaseName[] = [];
    for (const [phase, list] of this.taps) {
      if (list.length > 0) out.push(phase);
    }
    return out;
  }

  /** Access the underlying hookable instance (escape hatch for default dispatch). */
  get hookable(): Hookable<BusEventMap> {
    return this.hooks;
  }
}
