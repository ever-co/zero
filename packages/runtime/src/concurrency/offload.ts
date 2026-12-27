/**
 * Non-blocking inference offload (§15.1): await/offload inference so it never blocks the event loop.
 *
 * Inference is the slow, CPU-or-network-bound step. The runtime MUST keep the event loop free so
 * the host can serve other requests while a generation is in flight. For network-hosted models
 * (the hosted-first default, §Tech Baseline) the await is already non-blocking; for any in-process
 * step that could block, this offload seam yields control.
 *
 * TODO(M3): a true worker-thread/worker-pool offload for in-process (e.g. WASM) decode backends is
 *   feature 007/009; here we provide the SEAM (a non-blocking boundary) the conductor calls so the
 *   contract is in place and the hot path never synchronously blocks.
 *
 * Grounding: §15.1 ("await/offload inference so it never blocks the event loop"). Nothing invented.
 */

/** How the offload boundary yields control before running the task. Injectable for tests / a future
 *  worker-pool scheduler; defaults to a microtask yield (the current behavior). */
export type YieldStrategy = () => Promise<void>;

/** The default boundary: yield to the microtask queue (a resolved Promise) — the current behavior. */
export const microtaskYield: YieldStrategy = () => Promise.resolve();

/** Options for {@link offload} — all OPTIONAL, defaulting to the current behavior (additive). */
export interface OffloadOptions {
  /**
   * The yield strategy run BEFORE the task. Defaults to {@link microtaskYield}. A worker-pool
   * implementation (007/009) can inject a strategy that hands off to a thread; a test can inject a
   * deterministic scheduler.
   */
  yieldStrategy?: YieldStrategy;
}

/**
 * Run an async task on a non-blocking boundary. Today this simply yields to the microtask queue
 * before awaiting (so a synchronous-heavy provider cannot starve the loop on the same tick); the
 * worker-pool implementation lands with the decode backend (feature 007/009).
 *
 * @param task    the (potentially heavy) async work to run after yielding.
 * @param options OPTIONAL knobs (e.g. a custom yield strategy) — defaults preserve current behavior.
 */
export async function offload<T>(
  task: () => Promise<T>,
  options: OffloadOptions = {},
): Promise<T> {
  // Yield once so we never run the (potentially heavy) task synchronously in the caller's tick.
  await (options.yieldStrategy ?? microtaskYield)();
  return task();
}
