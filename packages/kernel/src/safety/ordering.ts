/**
 * Ordering & applicability — Vite-style (FR-019; §31).
 *
 *   enforce: 'pre'  → runs BEFORE core / unenforced plugins.
 *   enforce: (none) → runs at the core position, in discovery order.
 *   enforce: 'post' → runs AFTER core / unenforced plugins.
 *
 *   apply: 'dev' | 'build' | 'deploy'        → mode gate.
 *   apply: (cfg, env) => boolean             → predicate gate.
 *
 * Plugins are sorted ONCE before the phases run, so every phase sees the same
 * deterministic order. Within an enforce tier, discovery order is preserved
 * (stable sort).
 */

import type { EverPlugin, Config, Env, Mode } from '../types.js';

const ENFORCE_RANK: Record<'pre' | 'core' | 'post', number> = { pre: 0, core: 1, post: 2 };

function rankOf(plugin: EverPlugin): number {
  if (plugin.enforce === 'pre') return ENFORCE_RANK.pre;
  if (plugin.enforce === 'post') return ENFORCE_RANK.post;
  return ENFORCE_RANK.core;
}

/**
 * Sort plugins by enforce tier (pre → core → post), preserving discovery order
 * within a tier. Pure: returns a new array.
 */
export function orderPlugins(plugins: readonly EverPlugin[]): EverPlugin[] {
  return plugins
    .map((plugin, index) => ({ plugin, index, rank: rankOf(plugin) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.plugin);
}

/**
 * Decide whether a plugin applies in the current mode/config/env (FR-019).
 *  - no `apply`              → always applies.
 *  - `apply` is a Mode       → applies iff it equals the current mode.
 *  - `apply` is a predicate  → applies iff the predicate returns true.
 *
 * A predicate that throws propagates (caller decides how to contain it); use the
 * `onError` hook on {@link selectApplicablePlugins} to attribute such throws.
 */
export function applies(plugin: EverPlugin, mode: Mode, cfg: Config, env: Env): boolean {
  const a = plugin.apply;
  if (a === undefined) return true;
  if (typeof a === 'function') return a(cfg, env);
  return a === mode;
}

/**
 * Called when a plugin's `apply` predicate throws during applicability filtering.
 * Returns the fallback applicability to use for that plugin.
 */
export type ApplyErrorHandler = (plugin: EverPlugin, error: unknown) => boolean;

/**
 * Filter to the plugins that apply, then order them. The standard pre-phase pass.
 *
 * @param onError optional hook invoked if a plugin's `apply` PREDICATE throws.
 *   It receives the plugin + error and returns whether that plugin should still
 *   be considered applicable. When omitted, a throwing predicate propagates —
 *   exactly the historical behavior.
 */
export function selectApplicablePlugins(
  plugins: readonly EverPlugin[],
  mode: Mode,
  cfg: Config,
  env: Env,
  onError?: ApplyErrorHandler,
): EverPlugin[] {
  const applicable = plugins.filter((p) => {
    if (onError === undefined) return applies(p, mode, cfg, env);
    try {
      return applies(p, mode, cfg, env);
    } catch (error) {
      return onError(p, error);
    }
  });
  return orderPlugins(applicable);
}
