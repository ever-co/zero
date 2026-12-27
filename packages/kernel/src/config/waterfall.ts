/**
 * Config deep-merge waterfall — Vite config-hook style (D5; FR-007, §31).
 *
 * Every plugin's `config(cfg, env)` hook runs in enforce/apply order; each
 * partial it returns is DEEP-MERGED into the accumulated config. Partials
 * compose: `{ render: { budget }}` and `{ render: { theme }}` merge into
 * `{ render: { budget, theme }}` (quickstart §6).
 *
 * Plain objects merge recursively; arrays and scalars REPLACE (last writer in
 * waterfall order wins for a leaf). This is the standard Vite/defu-style merge.
 */

import type { Config, Env } from '../types.js';
import type { Tap } from '../lifecycle/kinds.js';
import { runWaterfallWith, type Guard, passthroughGuard } from '../lifecycle/kinds.js';

type Plain = Record<string, unknown>;

function isPlainObject(value: unknown): value is Plain {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/**
 * Keys that must never be copied during a deep merge: assigning to `__proto__`,
 * `constructor`, or `prototype` from attacker-influenced config could pollute
 * `Object.prototype` and corrupt unrelated objects. Plugin `config()` partials
 * are arbitrary data, so the merge defends against prototype pollution here.
 */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Options refining how {@link deepMerge} composes leaves. All default to the
 * historical behavior, so existing callers are unaffected. */
export interface DeepMergeOptions {
  /**
   * How to combine two arrays at the same key:
   *  - `'replace'` (default): the source array wins (last-writer-wins leaf).
   *  - `'concat'`: append source onto target.
   * Scalars and class instances always replace regardless of this setting.
   */
  arrayMerge?: 'replace' | 'concat';
}

/**
 * Deep-merge `source` into `target`, returning a new object. Nested plain
 * objects merge recursively; arrays merge per `options.arrayMerge` (default
 * `'replace'`); everything else (scalars, class instances) replaces. Pure —
 * never mutates its inputs. Prototype-polluting keys are dropped.
 */
export function deepMerge<T extends Plain>(target: T, source: Plain, options?: DeepMergeOptions): T {
  const arrayMerge = options?.arrayMerge ?? 'replace';
  const out: Plain = { ...target };
  for (const key of Object.keys(source)) {
    if (FORBIDDEN_KEYS.has(key)) continue; // never let config pollute the prototype
    const next = source[key];
    const prev = out[key];
    if (isPlainObject(prev) && isPlainObject(next)) {
      out[key] = deepMerge(prev, next, options);
    } else if (arrayMerge === 'concat' && Array.isArray(prev) && Array.isArray(next)) {
      out[key] = [...prev, ...next];
    } else if (next !== undefined) {
      out[key] = next;
    }
  }
  return out as T;
}

/** The shape of a config tap: `(cfg, env) => Partial<Config> | void`. */
export type ConfigTapFn = (cfg: Config, env: Env) => Partial<Config> | void;

/** Options for {@link runConfigWaterfall}. Defaults preserve historical behavior. */
export interface ConfigWaterfallOptions {
  /** How config partials' arrays compose. Default `'replace'` (last-writer-wins). */
  arrayMerge?: DeepMergeOptions['arrayMerge'];
}

/**
 * Run the config waterfall: fold every plugin's partial into `seed` via
 * deep-merge, in the order the taps were given (already enforce/apply-sorted).
 * Throws are contained by `guard` so one bad `config()` does not abort the merge.
 *
 * @param options optional merge tuning; omitting it keeps the original
 *   last-writer-wins (`arrayMerge: 'replace'`) semantics.
 */
export function runConfigWaterfall(
  taps: ReadonlyArray<Tap<ConfigTapFn>>,
  seed: Config,
  env: Env,
  guard: Guard = passthroughGuard,
  options?: ConfigWaterfallOptions,
): Config {
  const mergeOptions: DeepMergeOptions | undefined =
    options?.arrayMerge !== undefined ? { arrayMerge: options.arrayMerge } : undefined;
  // Adapt the (cfg, env) tap shape to the (acc, ...args) waterfall runner.
  const adapted = taps.map<Tap<(acc: Config, env: Env) => Partial<Config> | void>>((t) => ({
    plugin: t.plugin,
    fn: (acc, e) => t.fn(acc, e),
  }));
  return runWaterfallWith<Config, [Env]>(
    'config',
    adapted,
    seed,
    [env],
    (acc, contribution) => deepMerge(acc, contribution as Plain, mergeOptions),
    guard,
  );
}
