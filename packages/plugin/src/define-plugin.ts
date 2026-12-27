/**
 * @ever-zero/plugin — `definePlugin`, the single typed entry point every plugin uses (§73, FR-020).
 *
 * It is a typed IDENTITY helper: it returns its argument unchanged, but enforces the `EverPlugin`
 * shape and supplies type inference for the imported tokens. It performs NO work itself — discovery,
 * loading, config-waterfall, resolution and lifecycle execution are all the kernel's job. Keeping
 * `definePlugin` work-free is load-bearing: a plugin module can be imported for its shape without
 * side effects, and the manifest can be read without execution (FR-012, FR-020).
 */

import type { EverPlugin } from './types.js';

/**
 * Author an Ever Zero plugin with full type inference and shape validation.
 *
 * Returns the exact `plugin` object it was given (referential identity preserved) — assertable as
 * `definePlugin(x) === x`. No defaults are injected, no fields are mutated, no hooks run.
 *
 * The ONLY runtime work is a cheap guard that the one required field — `name` — is a usable
 * non-empty string (FR-021). This turns a malformed plugin (which the kernel would otherwise fail to
 * discover with an opaque error far from the source) into an immediate, clearly-attributed error at
 * the definition site. It is additive: the compiler already rejects a missing `name`, and every
 * well-formed plugin passes unchanged. The returned reference and the object's keys are untouched.
 *
 * @typeParam P - the concrete plugin literal, so the exact authored shape flows back to the caller.
 * @throws TypeError if `plugin` is not an object, or its `name` is not a non-empty string.
 *
 * @example
 *   export default definePlugin({
 *     name: 'ever-plugin-demo',
 *     provides: [{ ref: DataSourceRef, impl: (ctx) => new DemoSource(ctx) }],
 *     register(reg) { reg.get(ProtocolPoint).add({ path: '/demo', build: handler }); },
 *     hooks: { observe: (e) => log(e) },
 *   });
 */
export function definePlugin<P extends EverPlugin>(plugin: P): P {
  // Typed identity: no work, no mutation. The compile-time `EverPlugin` constraint and the
  // phantom-typed tokens inside `plugin` are what give authoring safety (FR-002, FR-020, §73).
  // The single runtime guard below only rejects a plugin that could never be loaded.
  if (plugin === null || typeof plugin !== 'object') {
    throw new TypeError(
      `@ever-zero/plugin: definePlugin(plugin) requires a plugin object (got ${
        plugin === null ? 'null' : typeof plugin
      }).`,
    );
  }
  if (typeof plugin.name !== 'string' || plugin.name.length === 0) {
    throw new TypeError(
      '@ever-zero/plugin: a plugin must declare a non-empty `name` (the only required field, FR-021).',
    );
  }
  return plugin;
}
