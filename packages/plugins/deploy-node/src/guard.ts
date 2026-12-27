/**
 * @ever-zero/deploy-node — deploy-time incompatibility guards (fail LOUDLY, never silently).
 *
 * Two rules every DeployTarget must honor (NFR-008, Appendix L.5, contract "Guards"):
 *   1. The Nitro `bun` preset MUST NOT run on the `vercel` target — use Vercel's own path.
 *   2. On a Workers/edge target, a NAPI-only dependency MUST resolve to a WASM fallback;
 *      we never try to load a NAPI binary on Workers.
 *
 * `deploy-node` itself ships a long-running process on Node/Bun/Deno, so rule (2) is
 * inert here (it has no Workers runtime). Both rules are implemented in full because the
 * SAME `DeployGuards` surface is shared by every deploy-* plugin (one contract, not forked),
 * and `deploy-node` is the package that owns the Bun/Deno PRESET switch (FR-007, §72.6).
 *
 * Trace: NFR-008, Appendix L.5, contracts/deploy-cli-surface.md "Guards".
 */

import type { DeployGuards, DeployPreset } from "./deploy-target.js";

/** First-party deploy target tokens surfaced to the operator (contract Acceptance #1). */
export const FIRST_PARTY_TARGETS = ["node", "vercel", "cloudflare"] as const;
export type FirstPartyTarget = (typeof FIRST_PARTY_TARGETS)[number];

/** Every Nitro preset `deploy-node` can package for (FR-007). */
export const NODE_PRESETS: readonly DeployPreset[] = [
  "node-server",
  "bun",
  "deno-server",
  "deno-deploy",
];

/**
 * Edge/Workers runtimes where a NAPI binary cannot be loaded. `deploy-node` is a
 * long-running process and is NOT in this set, so its native deps are always servable.
 */
const EDGE_TARGETS = new Set<string>(["cloudflare"]);

/**
 * Deps known to ship a WASM fallback usable on the Workers runtime. Conservative by
 * design: if a dep is not listed here and the target is an edge runtime, we refuse the
 * deploy rather than risk a NAPI load at the edge (NFR-008).
 *
 * This is the OFFLINE default/fallback: it is used verbatim by `assertNativeBinaryServable`
 * and is the result of `deriveWasmFallbackDeps` when no manifest reader is supplied, so the
 * guard never needs a dependency manifest on disk to make a safe decision.
 *
 * M3 (DONE — see `deriveWasmFallbackDeps`): the allow-list can now be DERIVED from each
 * dep's own `package.json` ("exports"/"browser"/"module" WASM entry) by injecting a manifest
 * reader; this static set remains the conservative default when no reader is available.
 */
export const DEFAULT_WASM_FALLBACK_DEPS: ReadonlySet<string> = new Set<string>([
  "oxc-transform",
  "@oxc-project/runtime",
]);

/** Back-compat alias used by the guard body (the prior internal name). */
const WASM_FALLBACK_DEPS = DEFAULT_WASM_FALLBACK_DEPS;

/**
 * The minimal slice of a dependency's `package.json` the derivation inspects. Only the fields
 * that can advertise a browser/edge `.wasm` fallback entry are read; everything else is ignored.
 */
export interface DependencyManifest {
  /** Conditional `exports` map (string targets or nested condition objects). */
  readonly exports?: unknown;
  /** Legacy `browser` field: a replacement path or a substitution map. */
  readonly browser?: unknown;
  /** ESM `module` entry — some packages point this straight at a `.wasm`-backed build. */
  readonly module?: unknown;
  /** Top-level `main` — checked last as a coarse signal. */
  readonly main?: unknown;
}

/**
 * Reads a dependency's `package.json` by package name and returns its parsed manifest (or
 * `undefined` if it cannot be located). INJECTED so this module stays `node:fs`-free and unit
 * testable, matching the package's existing reader-injection seam (cf. revalidate-receiver,
 * watch-edge). May be sync or async.
 */
export type DependencyManifestReader = (
  dep: string,
) => DependencyManifest | undefined | Promise<DependencyManifest | undefined>;

/** True when any string anywhere in `value` (string, array, or nested condition map) ends in `.wasm`. */
function advertisesWasm(value: unknown): boolean {
  if (typeof value === "string") {
    // Strip an optional query/hash before testing the extension (e.g. "./x.wasm?module").
    const path = value.replace(/[?#].*$/, "");
    return path.endsWith(".wasm");
  }
  if (Array.isArray(value)) {
    return value.some(advertisesWasm);
  }
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some(advertisesWasm);
  }
  return false;
}

/** A single manifest advertises a WASM fallback if any inspected field points at a `.wasm` target. */
export function manifestAdvertisesWasmFallback(manifest: DependencyManifest | undefined): boolean {
  if (!manifest) return false;
  return (
    advertisesWasm(manifest.exports) ||
    advertisesWasm(manifest.browser) ||
    advertisesWasm(manifest.module) ||
    advertisesWasm(manifest.main)
  );
}

/**
 * Derive the WASM-fallback allow-list from each dependency's own `package.json` instead of the
 * hardcoded {@link DEFAULT_WASM_FALLBACK_DEPS}. A dep is included when its manifest advertises a
 * `.wasm` entry via `exports` / `browser` / `module` / `main` (the way a package signals a
 * browser/edge WASM build).
 *
 * Additive enhancement of the static path: when `readManifest` is omitted the conservative
 * default set is returned UNCHANGED, so every existing caller and the offline path keep their
 * exact prior behavior (NFR-008, Appendix L.5).
 *
 * @param deps Candidate dependency names to inspect (e.g. the resolved native deps for a deploy).
 * @param readManifest INJECTED `package.json` reader; omit it to get the static default verbatim.
 */
export function deriveWasmFallbackDeps(): ReadonlySet<string>;
export function deriveWasmFallbackDeps(
  deps: Iterable<string>,
  readManifest: DependencyManifestReader,
): Promise<Set<string>>;
export function deriveWasmFallbackDeps(
  deps?: Iterable<string>,
  readManifest?: DependencyManifestReader,
): ReadonlySet<string> | Promise<Set<string>> {
  // No reader (or no deps) → the static default, byte-identical to the legacy behavior.
  if (!readManifest || !deps) return DEFAULT_WASM_FALLBACK_DEPS;
  const names = [...deps];
  return Promise.all(names.map((dep) => Promise.resolve(readManifest(dep)))).then((manifests) => {
    const derived = new Set<string>();
    names.forEach((dep, i) => {
      if (manifestAdvertisesWasmFallback(manifests[i])) derived.add(dep);
    });
    return derived;
  });
}

/** Raised when a deploy configuration violates a hard incompatibility rule (fails loudly). */
export class DeployGuardError extends Error {
  override readonly name = "DeployGuardError";
  constructor(
    message: string,
    readonly target: string,
  ) {
    super(message);
  }
}

/** The shared guard implementation. Pure + synchronous; throws on violation. */
export const deployGuards: DeployGuards = {
  assertPresetAllowed(target: string, preset: DeployPreset): void {
    // Rule 1: bun preset on vercel is a hard error — Vercel has its own path (L.5, NFR-008).
    if (target === "vercel" && preset === "bun") {
      throw new DeployGuardError(
        'The Nitro "bun" preset cannot be used on the "vercel" target — use Vercel\'s own ' +
          "build path instead (Appendix L.5, NFR-008).",
        target,
      );
    }
  },

  assertNativeBinaryServable(target: string, dep: string): void {
    // Rule 2: a NAPI-only dep on an edge target must have a WASM fallback, else refuse.
    if (EDGE_TARGETS.has(target) && !WASM_FALLBACK_DEPS.has(dep)) {
      throw new DeployGuardError(
        `Dependency "${dep}" is NAPI-only and has no known WASM fallback; it cannot be ` +
          `served on the "${target}" (Workers/edge) runtime (NFR-008, Appendix L.5).`,
        target,
      );
    }
  },
};

/**
 * Validate a resolved target token. An unknown/ambiguous token surfaces a clear error that
 * NAMES the first-party targets — never a silent failure (contract Acceptance #1, FR-002).
 */
export function assertKnownTarget(target: string | undefined): asserts target is string {
  if (!target) {
    throw new DeployGuardError(
      `No deploy target configured. Available first-party targets: ${FIRST_PARTY_TARGETS.join(
        ", ",
      )}. Set deploy.target in ever.yml.`,
      "(none)",
    );
  }
  if (!(FIRST_PARTY_TARGETS as readonly string[]).includes(target)) {
    throw new DeployGuardError(
      `Unknown deploy target "${target}". Available first-party targets: ${FIRST_PARTY_TARGETS.join(
        ", ",
      )}.`,
      target,
    );
  }
}
