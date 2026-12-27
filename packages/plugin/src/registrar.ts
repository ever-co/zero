/**
 * @ever-zero/plugin — the `Registrar` handed to a plugin's `register(reg)` (§32, data-model "Contribution").
 *
 * A plugin contributes to an accumulating extension point by getting its typed accumulator and
 * calling `.add(item)`. The `point` argument is a phantom-typed `ExtensionPoint<T>`, so `item`
 * is constrained to that point's contribution type `T` — a string key or a mismatched item is a
 * compile error (FR-002, FR-020). The concrete Registrar is supplied by @ever-zero/kernel at boot;
 * @ever-zero/plugin owns only the type.
 */

import type { ExtensionPoint } from './points.js';

/**
 * The typed accumulator for one extension point. `.add(item)` contributes a single item of the
 * point's type `T`; all contributions across all plugins are kept and active (FR-004, §32).
 */
export interface ContributionAccumulator<T> {
  /** Contribute one item to the point. Accumulates; never overrides a prior contribution. */
  add(item: T): void;
}

/** Passed to `EverPlugin.register(reg)`. Resolves a point to its typed accumulator. */
export interface Registrar {
  /**
   * Get the accumulator for an extension point; `.add(item)` contributes one item of type `T`.
   * `T` is inferred from the phantom-typed point, so the item type is checked at compile time.
   */
  get<T>(point: ExtensionPoint<T>): ContributionAccumulator<T>;
}
