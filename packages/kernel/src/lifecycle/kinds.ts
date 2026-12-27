/**
 * The four lifecycle hook KINDS (D1; FR-006; data-model §142).
 *
 * Follows Rollup/Vite hook semantics, driven over a `hookable` bus:
 *
 *   waterfall   — each tap refines the previous result (config deep-merge).
 *   first-bail  — stop at the first tap that ANSWERS (provider resolution).
 *   sequential  — run in order, awaited (build / deploy).
 *   parallel    — fire unordered, side-effects only (observe).
 *
 * Each runner takes an ordered list of taps (already sorted by enforce/apply,
 * see safety/ordering.ts) and is wrapped per-tap by the isolation guard
 * (safety/isolate.ts) so a throw is attributed and contained (FR-017).
 */

export type HookKind = 'waterfall' | 'first-bail' | 'sequential' | 'parallel';

/** A single tap: a plugin's name + the function it registered for a phase. */
export interface Tap<Fn extends (...args: never[]) => unknown> {
  readonly plugin: string;
  readonly fn: Fn;
}

/** A per-tap guard: wrap an invocation so a throw is contained & attributed. */
export type Guard = <R>(plugin: string, phase: string, run: () => R) => R | undefined;

/** The identity guard — lets every throw propagate (used when isolation is off). */
export const passthroughGuard: Guard = (_plugin, _phase, run) => run();

/**
 * WATERFALL — fold each tap's contribution into an accumulator. `merge` defines
 * how a tap's return value refines the accumulated value (deep-merge for config).
 * A tap returning `undefined`/`void` leaves the accumulator unchanged. This is
 * the no-extra-args form; use {@link runWaterfallWith} to pass trailing args.
 */
export function runWaterfall<Acc>(
  phase: string,
  taps: ReadonlyArray<Tap<(acc: Acc) => Partial<Acc> | Acc | void>>,
  seed: Acc,
  merge: (acc: Acc, contribution: Partial<Acc> | Acc) => Acc,
  guard: Guard = passthroughGuard,
): Acc {
  return runWaterfallWith<Acc, []>(phase, taps, seed, [], merge, guard);
}

/**
 * WATERFALL with explicit args — same as `runWaterfall` but the caller supplies
 * the trailing args passed to every tap (e.g. `env` for the config hook).
 */
export function runWaterfallWith<Acc, Args extends unknown[]>(
  phase: string,
  taps: ReadonlyArray<Tap<(acc: Acc, ...args: Args) => Partial<Acc> | Acc | void>>,
  seed: Acc,
  args: Args,
  merge: (acc: Acc, contribution: Partial<Acc> | Acc) => Acc,
  guard: Guard = passthroughGuard,
): Acc {
  let acc = seed;
  for (const tap of taps) {
    const contribution = guard(tap.plugin, phase, () => tap.fn(acc, ...args));
    if (contribution !== undefined && contribution !== null) {
      acc = merge(acc, contribution as Partial<Acc> | Acc);
    }
  }
  return acc;
}

/**
 * FIRST-BAIL — invoke taps in order; the FIRST tap to return a non-null answer
 * wins and the rest are skipped. Returns `{ plugin, value }` of the winner, or
 * `undefined` if no tap answered. This is how a provider resolves to exactly one.
 */
export function runFirstBail<Arg, R>(
  phase: string,
  taps: ReadonlyArray<Tap<(arg: Arg) => R | null>>,
  arg: Arg,
  guard: Guard = passthroughGuard,
): { plugin: string; value: R } | undefined {
  for (const tap of taps) {
    const value = guard(tap.plugin, phase, () => tap.fn(arg));
    if (value !== undefined && value !== null) {
      return { plugin: tap.plugin, value };
    }
  }
  return undefined;
}

/**
 * SEQUENTIAL — run each tap in order and AWAIT it before the next (build/deploy).
 * The guard contains a throw so one plugin's failure is attributed, not fatal.
 */
export async function runSequential<Arg>(
  phase: string,
  taps: ReadonlyArray<Tap<(arg: Arg) => void | Promise<void>>>,
  arg: Arg,
  guard: Guard = passthroughGuard,
): Promise<void> {
  for (const tap of taps) {
    const maybe = guard(tap.plugin, phase, () => tap.fn(arg));
    if (maybe instanceof Promise) {
      // Await inside the guard's contract: re-wrap so async throws are contained too.
      await guardAwait(guard, tap.plugin, phase, maybe);
    }
  }
}

/**
 * PARALLEL — fire every tap unordered, fire-and-forget (observe). Returns
 * immediately; side-effects only. Async taps run detached; their rejections are
 * contained by the guard so an observer cannot crash the runtime.
 */
export function runParallel<Arg>(
  phase: string,
  taps: ReadonlyArray<Tap<(arg: Arg) => void>>,
  arg: Arg,
  guard: Guard = passthroughGuard,
): void {
  for (const tap of taps) {
    // Each tap is independently guarded; a SYNCHRONOUS throw is swallowed
    // (attributed) so siblings still fire.
    const maybe = guard(tap.plugin, phase, () => tap.fn(arg)) as unknown;
    // An observer that returns a promise is still fire-and-forget, but route any
    // late rejection back through the guard so it is attributed/contained rather
    // than surfacing as an unhandled rejection that could crash the process.
    if (isThenable(maybe)) {
      maybe.then(undefined, (err: unknown) => {
        guard(tap.plugin, phase, () => {
          throw err;
        });
      });
    }
  }
}

/** Narrow a value to a thenable (has a callable `then`) without assuming Promise. */
function isThenable(value: unknown): value is Promise<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/** Await a promise produced by a guarded sequential tap, containing async throws. */
async function guardAwait(
  guard: Guard,
  plugin: string,
  phase: string,
  promise: Promise<void>,
): Promise<void> {
  // Resolve the promise; if it rejects, route the rejection through the guard so
  // it is attributed/contained exactly like a synchronous throw.
  const settled = await promise.then(
    () => ({ ok: true as const }),
    (err: unknown) => ({ ok: false as const, err }),
  );
  if (!settled.ok) {
    guard(plugin, phase, () => {
      throw settled.err;
    });
  }
}
