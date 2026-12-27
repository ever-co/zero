/**
 * Failure isolation — Backstage-style attribution + containment (FR-017; §33).
 *
 * A plugin that throws during a lifecycle phase is ATTRIBUTED to that plugin
 * (wrapped as a `PLUGIN_PHASE_THROW` `KernelError` carrying `plugin` + `phase`)
 * and CONTAINED: sibling plugins keep running and the runtime does not crash.
 *
 * The kernel runs plugins IN-PROCESS — this is lifecycle-phase isolation, not a
 * CPU/memory sandbox. True resource isolation for rendered/executed output is a
 * separate concern (FR-018, the policy gate). The plan keeps them distinct.
 *
 * The isolator records every contained failure so the kernel/runtime can report
 * which capabilities degraded.
 */

import type { Guard } from '../lifecycle/kinds.js';
import type { KernelErrorCode } from '../errors.js';
import { KernelError, pluginPhaseThrow, isKernelError } from '../errors.js';

/**
 * The error codes treated as STRUCTURAL by default: a boot-time misconfiguration
 * the operator must fix, not "one plugin degraded". When `rethrowStructural` is
 * on, a thrown `KernelError` with one of these codes propagates instead of being
 * contained.
 */
export const DEFAULT_STRUCTURAL_CODES: readonly KernelErrorCode[] = [
  'TOKEN_REDECLARED',
  'PROVIDER_UNRESOLVED',
];

export interface IsolationOptions {
  /**
   * If true, a structural KernelError (see {@link DEFAULT_STRUCTURAL_CODES}) is
   * re-thrown rather than contained — those are not "one plugin degraded", they
   * are a misconfiguration the operator must fix. Plugin THROWS (runtime logic
   * errors) are always contained. Default: true.
   */
  rethrowStructural?: boolean;
  /**
   * Override which error codes count as structural (re-thrown when
   * `rethrowStructural` is on). Defaults to {@link DEFAULT_STRUCTURAL_CODES}, so
   * existing behavior is unchanged when omitted.
   */
  structuralCodes?: readonly KernelErrorCode[];
}

/**
 * The isolation context: produces a per-phase {@link Guard} and accumulates the
 * failures it contained.
 */
export class Isolator {
  readonly failures: KernelError[] = [];
  private readonly rethrowStructural: boolean;
  private readonly structuralCodes: ReadonlySet<KernelErrorCode>;

  constructor(options: IsolationOptions = {}) {
    this.rethrowStructural = options.rethrowStructural ?? true;
    this.structuralCodes = new Set(options.structuralCodes ?? DEFAULT_STRUCTURAL_CODES);
  }

  /** A guard bound to a phase: wrap a tap invocation, contain & attribute throws. */
  guard: Guard = (plugin, phase, run) => {
    try {
      return run();
    } catch (err) {
      // Structural KernelErrors (TOKEN_REDECLARED, PROVIDER_UNRESOLVED by
      // default) signal a boot-time misconfiguration the operator must resolve —
      // surface them instead of degrading a single plugin.
      if (this.rethrowStructural && isKernelError(err) && this.structuralCodes.has(err.code)) {
        throw err;
      }
      // Otherwise: a plugin's own throw (Error OR any non-Error value). Attribute,
      // record, and contain it so siblings keep running (FR-017).
      const attributed = isKernelError(err) ? err : pluginPhaseThrow(plugin, phase, err);
      this.failures.push(attributed);
      return undefined;
    }
  };

  /** Whether a specific plugin failed during boot (its capability is degraded). */
  didFail(plugin: string): boolean {
    return this.failures.some((f) => f.plugin === plugin);
  }

  /** All distinct plugin names that failed. */
  failedPlugins(): string[] {
    return [...new Set(this.failures.map((f) => f.plugin).filter((p): p is string => !!p))];
  }

  /** Every contained failure attributed to a specific plugin (for reporting). */
  failuresFor(plugin: string): readonly KernelError[] {
    return this.failures.filter((f) => f.plugin === plugin);
  }

  /** Whether any failure has been contained so far. */
  get hasFailures(): boolean {
    return this.failures.length > 0;
  }

  /** Discard all recorded failures (reuse an isolator across independent passes). */
  clearFailures(): void {
    this.failures.length = 0;
  }
}

/** Convenience: run a single thunk under containment, returning undefined on throw. */
export function contain<R>(
  isolator: Isolator,
  plugin: string,
  phase: string,
  run: () => R,
): R | undefined {
  return isolator.guard(plugin, phase, run);
}
