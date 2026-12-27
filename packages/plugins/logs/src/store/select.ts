/**
 * @ever-zero/plugin-logs — token selection for the log store (050 FR-014/FR-026; §76.2 P8/P9).
 *
 * The plugin-side sibling of the host's `selectSpanExporter` token table (apps/e2e/src/otel/
 * exporter.ts): it resolves the `ever.yml` `observability.exporter` token to the QUERYABLE log
 * store this plugin ships, ADDITIVELY —
 *
 *   - `'otel:log-store'` (+ aliases)      ⇒ the local `ever.output/logs.jsonl` store (FR-014).
 *   - NO token set (undefined)            ⇒ DEFAULT-ON to the SAME local store (FR-026): with the
 *     logs plugin present, a fresh `/logs` page (and `0 logs`) shows the project's OWN dev traces
 *     with ZERO config. This function only exists inside the plugin, so "plugin present" holds by
 *     construction; a kernel without the plugin keeps today's `none`-equivalent behaviour.
 *   - `'none'` (+ aliases)                ⇒ `undefined` — the EXPLICIT opt-out (the page then
 *     degrades to "logs not configured", FR-013). An explicitly-set token ALWAYS wins over the
 *     default — the default never overrides a user choice.
 *   - any OTHER explicit token (`otel:in-memory` / `otel:otlp` / a host token) ⇒ `undefined`
 *     here: the host's own selector resolves those exporters; this plugin's queryable store stays
 *     un-selected (an explicit non-store token wins over the default-on, FR-026).
 *   - an INJECTED store instance always wins (the same precedence the host's `selectSpanExporter`
 *     gives an injected exporter — Edge Case "two stores selected": exactly one wins).
 */

import { LocalJsonlLogStore } from './local-store.js';
import type { LocalLogStoreOptions } from './local-store.js';
import type { QueryableSpanExporter } from './queryable-exporter.js';

/** The `ever.yml` `observability.exporter` token that selects the queryable log store (FR-014). */
export const LOG_STORE_EXPORTER_TOKEN = 'otel:log-store' as const;

/** Accepted aliases for the log-store token (forgiving of `ever.yml` spelling, like the host's). */
const LOG_STORE_ALIASES: ReadonlySet<string> = new Set([
  'otel:log-store',
  'otel:logstore',
  'log-store',
  'logstore',
]);

/** Accepted aliases for "no exporter" (mirror of the host's `NONE_ALIASES`). */
const NONE_ALIASES: ReadonlySet<string> = new Set(['none', 'noop', 'off', 'disabled', '']);

/** Options for {@link selectLogsStore}. */
export interface SelectLogsStoreOptions {
  /** The output directory for the local default store (conventionally `ever.output/`). */
  readonly dir: string;
  /** An injected store instance — ALWAYS wins when supplied (the documented precedence). */
  readonly store?: QueryableSpanExporter;
  /** Local-store construction overrides (row bound, clock, mask). */
  readonly local?: Omit<LocalLogStoreOptions, 'dir'>;
}

/**
 * Resolve the `observability.exporter` token to this plugin's queryable log store per the module
 * header's table. Returns `undefined` for the explicit opt-out AND for any other explicit token
 * (the host's selector owns those) — additive: nothing existing is narrowed (NFR-010).
 */
export function selectLogsStore(
  token: string | undefined,
  options: SelectLogsStoreOptions,
): QueryableSpanExporter | undefined {
  if (options.store !== undefined) return options.store; // an injected instance always wins
  const t = token?.trim().toLowerCase();
  if (t === undefined) {
    // FR-026 DEFAULT-ON: plugin present + no token set ⇒ the local store, NOT `none`.
    return new LocalJsonlLogStore({ dir: options.dir, ...(options.local ?? {}) });
  }
  if (NONE_ALIASES.has(t)) return undefined; // the explicit opt-out (FR-013 degrade)
  if (LOG_STORE_ALIASES.has(t)) {
    return new LocalJsonlLogStore({ dir: options.dir, ...(options.local ?? {}) });
  }
  // Any other explicit token (otel:in-memory / otel:otlp / a host token): the host's own
  // selector resolves it; the queryable store stays un-selected (an explicit token always wins).
  return undefined;
}
