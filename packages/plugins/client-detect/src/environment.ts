/**
 * EnvironmentView — the mockable, read-only view of the host the probe reads (026 FR-007). §12.1/§34.
 * @ever-zero/plugin-client-detect · src/environment.ts
 *
 * The capability probe (FR-007) MUST be a "creds-free, pure module that reports
 * ClientRuntimeCapabilities … from a (mockable) environment view". This module defines that view —
 * a narrow, structural snapshot of the browser globals the probe inspects — and a function that
 * builds one from the REAL `globalThis` for production use. Keeping the probe over an injected
 * `EnvironmentView` (never the ambient `globalThis`) is what makes it deterministic + unit-testable
 * under Node with no DOM lib (a test passes an explicit view; the browser passes the real one).
 *
 * NO vendor, NO credentials, NO network, NO DOM-lib dependency: the view is plain booleans/objects.
 */

/**
 * A read-only snapshot of the host capabilities the probe inspects (§12.1, §34 Table 4). Every field
 * is OPTIONAL so a partial fixture (or a partial real environment) is valid — an absent field reads
 * as "capability not present" (the safe, server-leaning default, FR-006). The probe NEVER mutates it.
 */
export interface EnvironmentView {
  /** A Web Worker constructor is present (the execution boundary substrate, FR-007/008). */
  readonly hasWorker?: boolean;
  /**
   * A `WebAssembly` object with `instantiate` is present (the QuickJS-in-WASM guest substrate, §9.4).
   * Drives the optional `caps.wasm` flag the ladder reads for the `allow-worker-quickjs` path (FR-024).
   */
  readonly hasWebAssembly?: boolean;
  /** `navigator.gpu` is present — WebGPU, the client model path (§12.1, §34 Table 4, FR-007/014). */
  readonly hasWebGpu?: boolean;
  /**
   * A WebLLM runtime is loadable (§12.1, §34). In a browser this is a marker the page sets once the
   * `@mlc-ai/web-llm` engine is importable; the probe only reads the boolean (it does NOT import WebLLM —
   * that adapter is 007/§34, out of scope). Absent ⇒ not loadable.
   */
  readonly hasWebLlm?: boolean;
  /**
   * The browser built-in Prompt API / on-device model is present (§12.1) — e.g. `window.ai`'s
   * language-model surface or the `LanguageModel` global (Chrome's built-in AI). The probe only reads
   * presence; it does not invoke it.
   */
  readonly hasPromptApi?: boolean;
  /**
   * `require-trusted-types-for 'script'` is ENFORCED by the engine (Chromium today) — hardening
   * defense-in-depth (FR-013), NOT the sandbox. `false`/absent ⇒ defense-in-depth lost, the
   * Worker/WASM/SES boundary still governs (the decision logic decides the fallback policy, FR-021).
   */
  readonly trustedTypesEnforced?: boolean;
}

/**
 * A structural shape of the globals the production adapter reads off `globalThis`. Declared locally
 * (NOT `lib: "dom"`) so the plugin typechecks under Node `ES2023` without pulling the whole DOM lib —
 * the probe needs only these few optional members. Everything is optional + `unknown`-leaning so a
 * server `globalThis` (where none of these exist) is a valid input that yields all-false caps.
 */
export interface GlobalLike {
  readonly Worker?: unknown;
  readonly WebAssembly?: { readonly instantiate?: unknown } | unknown;
  readonly navigator?: { readonly gpu?: unknown } | unknown;
  readonly trustedTypes?: unknown;
  readonly window?: { readonly ai?: unknown } | unknown;
  /** A WebLLM-loadable marker a page may set (the probe reads it; it never imports WebLLM). */
  readonly __everWebLlmLoadable?: unknown;
  /** Chrome built-in AI: the `LanguageModel` global (the on-device Prompt API surface). */
  readonly LanguageModel?: unknown;
  readonly ai?: { readonly languageModel?: unknown } | unknown;
}

/** Does an object have a truthy own/inherited property at `key`, without throwing on a null host? */
function has(obj: unknown, key: string): boolean {
  return obj !== null && typeof obj === "object" && key in (obj as Record<string, unknown>);
}

/** Read a nested member safely (no throw); returns `undefined` for any non-object hop. */
function get(obj: unknown, key: string): unknown {
  if (obj === null || typeof obj !== "object") return undefined;
  return (obj as Record<string, unknown>)[key];
}

/**
 * Build an {@link EnvironmentView} from the REAL host globals (production path). Reads ONLY presence
 * of the few capability markers; performs NO work, invokes nothing, imports no vendor. In Node (no
 * Worker/WebGPU/window) every field resolves to `false`, so the probe correctly reports "no client
 * runtime" and the request falls back to the server (FR-006). Pass the real `globalThis` in a browser
 * Worker/window; the unit tests pass explicit fixtures instead.
 *
 * Detection rules (presence-only, conservative):
 *  - worker          — a `Worker` constructor exists.
 *  - wasm            — a `WebAssembly` object with an `instantiate` function exists.
 *  - webgpu          — `navigator.gpu` exists.
 *  - webllm          — the page-set `__everWebLlmLoadable` marker is truthy (the WebLLM adapter is 007).
 *  - promptApi       — the Chrome built-in `LanguageModel` global OR `(window.)ai.languageModel` exists.
 *  - trustedTypes    — a `trustedTypes` policy factory exists AND enforcement is asserted by the caller
 *                      (presence of `trustedTypes` alone is NOT enforcement; the CSP must require it).
 *                      We report presence here; the decision layer treats it as defense-in-depth (FR-013).
 */
export function readEnvironment(g: GlobalLike = globalThis as unknown as GlobalLike): EnvironmentView {
  const wasmObj = get(g, "WebAssembly");
  const hasWebAssembly = typeof get(wasmObj, "instantiate") === "function";

  const navigator = get(g, "navigator");
  const hasWebGpu = has(navigator, "gpu") && get(navigator, "gpu") != null;

  const windowObj = get(g, "window");
  const aiOnWindow = get(windowObj, "ai");
  const aiGlobal = get(g, "ai");
  const promptViaLanguageModel = typeof get(g, "LanguageModel") !== "undefined";
  const promptViaAi =
    has(aiOnWindow, "languageModel") || has(aiGlobal, "languageModel");

  return {
    hasWorker: typeof get(g, "Worker") === "function",
    hasWebAssembly,
    hasWebGpu,
    hasWebLlm: Boolean(get(g, "__everWebLlmLoadable")),
    hasPromptApi: promptViaLanguageModel || promptViaAi,
    // Presence of the `trustedTypes` factory. NOT proof of enforcement — that requires the response's
    // CSP to carry `require-trusted-types-for 'script'`. The decision layer (FR-013/021) decides the
    // fallback; the probe only reports what it can observe. A caller that knows the CSP enforces TT
    // overrides this via the EnvironmentView directly.
    trustedTypesEnforced: has(g, "trustedTypes"),
  };
}
