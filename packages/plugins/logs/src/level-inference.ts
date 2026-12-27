/**
 * @ever-zero/plugin-logs — the default `LogLevelInference` (050 FR-010; NFR-002, Principle 5).
 *
 * stdout and stderr are merged into one console byte stream today, so a chunk's true severity is
 * unknown. This SEAM resolves a level CONSERVATIVELY and NEVER manufactures `'error'` by scanning
 * message text (no hallucinated severity — Principle 5). Shipped/MVP default (routed to
 * Governance, revisable behind this seam without changing callers):
 *
 *   stream 'stderr'  → 'warn'   (stderr is diagnostic, not proven fatal)
 *   stream 'stdout'  → 'info'
 *   stream unknown   → the configured default ('info') — the merged case
 *
 * A future split-PTY producer that genuinely knows the stream supplies the real level through the
 * same interface.
 */

import type { LogLevel, LogLevelInference } from '@ever-zero/core';

/** Options for {@link createDefaultLevelInference}. */
export interface DefaultLevelInferenceOptions {
  /** The conservative level for an UNKNOWN (merged) stream. Default `'info'` (never `'error'`). */
  readonly unknownStreamDefault?: LogLevel;
  /** The level a KNOWN stderr chunk maps to. Default `'warn'` (FR-010 shipped default). */
  readonly stderrLevel?: LogLevel;
}

/**
 * Build the default conservative classifier. The `text` input is deliberately IGNORED for level
 * decisions — content matching must never fabricate a severity (invariant I5).
 */
export function createDefaultLevelInference(
  options: DefaultLevelInferenceOptions = {},
): LogLevelInference {
  const unknownDefault = options.unknownStreamDefault ?? 'info';
  const stderrLevel = options.stderrLevel ?? 'warn';
  return {
    infer(input: { readonly stream?: 'stdout' | 'stderr'; readonly text: string }): LogLevel {
      if (input.stream === 'stderr') return stderrLevel;
      if (input.stream === 'stdout') return 'info';
      return unknownDefault;
    },
  };
}

/** The shipped default instance (stderr→warn, stdout→info, merged→info). */
export const defaultLevelInference: LogLevelInference = createDefaultLevelInference();
