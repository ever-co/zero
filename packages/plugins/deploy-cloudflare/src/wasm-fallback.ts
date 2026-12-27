/**
 * T039 — the WASM-fallback selector for the Workers runtime.
 *
 * The Workers runtime cannot load a NAPI (native `.node`) binary. Any dependency that would
 * otherwise need one MUST ship a WASM build that the Worker loads instead — the deploy is NEVER
 * failed by *attempting* to load a native binary on Workers (NFR-008, Appendix L.5, §43, spec
 * edge case "Native-binary on edge/Workers"). The design doc's running example is `oxc-transform`,
 * which ships a WASM fallback (`@oxc-project/runtime` / its `.wasm` artifact); note the transformer
 * normally runs at **build** time on Node, so the fallback matters only for any dep that would
 * actually load on the Worker runtime.
 *
 * This module implements `DeployGuards.assertNativeBinaryServable` for the `cloudflare` target.
 */

/** A dependency's WASM-fallback descriptor: which package provides the Worker-loadable build. */
export interface WasmFallback {
  /** The npm package that carries the WASM build the Worker loads instead of the NAPI binary. */
  readonly wasmPackage: string;
  /** The module specifier (or asset path) of the `.wasm`/wasm-glue entry within that package. */
  readonly entry: string;
}

/**
 * Registry of known NAPI-only dependencies that reach (or might reach) the Workers runtime and
 * the WASM build to substitute. Extend as more native deps appear (FR-015 — same seam, no core
 * change). `oxc-transform` is the doc-named case (Appendix L.5).
 *
 * A dependency ABSENT from this map but flagged as native-only has **no** known WASM fallback and
 * MUST be rejected loudly rather than silently shipped (would crash the Worker at runtime).
 */
export const WASM_FALLBACKS: Readonly<Record<string, WasmFallback>> = {
  "oxc-transform": {
    wasmPackage: "@oxc-project/transform-wasm",
    entry: "@oxc-project/transform-wasm",
  },
};

/**
 * NAPI-only dependencies that have NO WASM fallback today. Listing them explicitly lets the guard
 * give a precise, actionable error ("dep X cannot run on Workers; no WASM build exists") instead of
 * a generic "unknown dependency" — the spec requires a clear error, never a silent miss.
 *
 * WHY EMPTY (honest, not a placeholder): the cloudflare target's Worker-runtime dep closure is
 * {@link WORKER_DEP_CLOSURE} in `target.ts` — today exactly `["oxc-transform"]`, which is registered
 * in {@link WASM_FALLBACKS} (it ships `@oxc-project/transform-wasm`). NO dependency that actually
 * reaches Ever Zero's Worker runtime is native-only WITHOUT a WASM build, so there is genuinely nothing to
 * list. We deliberately do NOT seed this with speculative names (`better-sqlite3`, `bcrypt`, `re2`,
 * `sharp`, `fsevents`, …): none are in Ever Zero's dependency tree, so listing them would be a fabricated
 * registry that rejects deps the project never ships — worse than an honestly-empty set (Principle 11).
 *
 * This is the live, FR-015 extension seam: the moment a real native-only-no-WASM dep enters the
 * Worker closure (a `.node` addon with no `.wasm` build), add its package name here and the guard
 * throws {@link NoWasmFallbackError} for it — no core change needed. Empty means "no such dep today",
 * not "unimplemented": a dep neither here nor in {@link WASM_FALLBACKS} is treated as pure-JS and
 * allowed (the common case), so the guard never over-rejects.
 */
export const KNOWN_NAPI_ONLY_NO_FALLBACK: ReadonlySet<string> = new Set<string>([
  // Intentionally empty — see the doc above. Add a real native-only-no-WASM dep's package name here
  // ONLY when it actually enters the Worker dep closure; never seed speculative names not in the tree.
]);

/** Look up the WASM fallback for a dependency, if one is registered. */
export function wasmFallbackFor(dep: string): WasmFallback | undefined {
  return Object.prototype.hasOwnProperty.call(WASM_FALLBACKS, dep)
    ? WASM_FALLBACKS[dep]
    : undefined;
}

/** Thrown when a NAPI-only dependency cannot be served on Workers and has no WASM fallback. */
export class NoWasmFallbackError extends Error {
  readonly code = "CF_NO_WASM_FALLBACK" as const;
  constructor(
    readonly dep: string,
    readonly target: string,
  ) {
    super(
      `Dependency "${dep}" is a NAPI-only native binary and cannot load on the Cloudflare ` +
        `Workers runtime ("${target}"). Provide a WASM build (register it in WASM_FALLBACKS) ` +
        `before deploying — the deploy is refused rather than crash the Worker at runtime ` +
        `(NFR-008, Appendix L.5).`,
    );
    this.name = "NoWasmFallbackError";
  }
}

/**
 * `DeployGuards.assertNativeBinaryServable` for cloudflare.
 *
 * - If `dep` has a registered WASM fallback → SELECT it (return the descriptor); the Worker loads
 *   the `.wasm`, the deploy proceeds (never fails by loading a native binary).
 * - If `dep` is known NAPI-only with no fallback → throw a clear, attributable error.
 * - Otherwise `dep` is a pure-JS dependency that needs no fallback → return `undefined` (allowed).
 *
 * @returns the selected `WasmFallback` when a substitution was made, else `undefined` (pure JS).
 * @throws  {NoWasmFallbackError} when a native-only dep has no WASM build.
 */
export function assertNativeBinaryServable(
  target: string,
  dep: string,
): WasmFallback | undefined {
  const fallback = wasmFallbackFor(dep);
  if (fallback) return fallback;
  if (KNOWN_NAPI_ONLY_NO_FALLBACK.has(dep)) {
    throw new NoWasmFallbackError(dep, target);
  }
  // Pure-JS / Worker-compatible dependency — nothing to substitute.
  return undefined;
}

/**
 * Convenience: validate a whole dependency closure for the Workers runtime, selecting WASM builds
 * where needed and surfacing the first hard failure. Returns the substitutions to apply.
 */
export function selectWasmFallbacks(
  target: string,
  deps: readonly string[],
): Map<string, WasmFallback> {
  const selected = new Map<string, WasmFallback>();
  for (const dep of deps) {
    const fb = assertNativeBinaryServable(target, dep);
    if (fb) selected.set(dep, fb);
  }
  return selected;
}
