/**
 * The ClientSandbox seam adapter for the QuickJS-WASM host (016/026).
 * @ever-zero/plugin-client-sandbox-quickjs · src/sandbox.ts
 *
 * Constructs a conformant `@ever-zero/core` {@link ClientSandbox} whose boundary is `'worker-quickjs'` and
 * whose `execute(cleared)` runs the cleared artifact inside the bounded QuickJS-WASM realm (see
 * `./host.ts`). The seam's invariant fields are filled with the TRUE guarantees this host provides:
 *   - `worker`: the QuickJS realm is the highest-assurance escalation hosted INSIDE a Worker (FR-008);
 *     `noDom`/`noCookies` hold (the WASM realm has neither), `connectSrc`/`postMessageAllow` are the
 *     CSP-locked allow-lists the Worker shell enforces (empty by default — no egress, FR-009).
 *   - `quickjs`: `injectedCapabilities: []` and `hostFetch: false` — the literal FR-009 guarantee, and
 *     it is REAL here (this host bridges nothing into the guest realm).
 *   - `hardening`: CSP nonce + Trusted Types (Chromium-enforced-only) + Shadow DOM as defense-in-depth
 *     ON TOP — never the sandbox (FR-013). The real boundary is the WASM realm.
 *
 * This IMPLEMENTS the seam; it does not redefine it. An iframe is unrepresentable here (FR-017, P6).
 */

import type { ClientSandbox, GatePass } from "@ever-zero/core";
import { QUICKJS_BOUNDARY, runClearedInQuickJs } from "./host.js";
import type { QuickJsRunLimits, QuickJsRunResult } from "./host.js";

/** Options for {@link createQuickJsClientSandbox}. */
export interface QuickJsClientSandboxOptions {
  /**
   * How to obtain the cleared, compiled JS from a {@link GatePass}. The GatePass carries the SRI
   * manifest, not the source; the projection layer holds the post-transpile JS. DEFAULT: empty program
   * (a liveness/teardown check). In production this returns the cleared artifact's compiled JS.
   */
  readonly clearedJs?: (pass: GatePass) => string;
  /** CPU/memory bounds for each run (defaults in `./host.ts` {@link DEFAULT_QUICKJS_LIMITS}). */
  readonly limits?: QuickJsRunLimits;
  /** The CSP-locked `connect-src` the Worker shell enforces (default: none — no egress, FR-009). */
  readonly connectSrc?: readonly string[];
  /** The restricted `postMessage` allow-list the Worker shell enforces (default: none). */
  readonly postMessageAllow?: readonly string[];
  /**
   * Observe the bounded run's outcome (FR-016 — downgrades/terminations are observable, not silent).
   * Called after each `execute`/`run` with the typed result. Optional; the seam's `execute` is `void`.
   */
  readonly onRun?: (result: QuickJsRunResult) => void;
}

/**
 * The QuickJS host as a {@link ClientSandbox} PLUS a richer `run(cleared)` that returns the typed
 * outcome (the seam's `execute` is `void` by contract; tests and observability use `run`). Both run the
 * SAME bounded WASM realm.
 */
export interface QuickJsClientSandbox extends ClientSandbox {
  /** Run a cleared artifact and RETURN the bounded outcome (FR-016 observability + test surface). */
  run(cleared: GatePass): Promise<QuickJsRunResult>;
}

/**
 * Build the QuickJS-WASM {@link ClientSandbox}. Creds-free; every method consumes a {@link GatePass}
 * (FR-002). The reported guarantees are the REAL ones this host enforces (zero injected capabilities,
 * no host fetch, bounded run, ephemeral realm). The boundary is always `'worker-quickjs'` (FR-009).
 */
export function createQuickJsClientSandbox(
  options: QuickJsClientSandboxOptions = {},
): QuickJsClientSandbox {
  const clearedJs = options.clearedJs ?? (() => "");
  const limits = options.limits ?? {};
  const connectSrc = options.connectSrc ?? [];
  const postMessageAllow = options.postMessageAllow ?? [];
  const onRun = options.onRun;

  async function run(cleared: GatePass): Promise<QuickJsRunResult> {
    const result = await runClearedInQuickJs(cleared, clearedJs, limits);
    onRun?.(result);
    return result;
  }

  return {
    boundary: QUICKJS_BOUNDARY,
    worker: {
      noDom: true,
      noCookies: true,
      connectSrc,
      postMessageAllow,
    },
    quickjs: {
      // The literal FR-009 guarantee — and REAL: nothing is bridged into the guest realm.
      injectedCapabilities: [],
      hostFetch: false,
    },
    hardening: {
      cspNonce: true,
      trustedTypes: "chromium-enforced-only",
      shadowDom: true,
    },
    async execute(cleared: GatePass): Promise<void> {
      // The seam method is `void`; run the bounded realm and surface the outcome to the optional sink.
      // A termination/throw is contained here (observed via `onRun`), never re-thrown into the caller —
      // the visitor still gets a server-rendered page (FR-012/016); the decision layer downgrades.
      await run(cleared);
    },
    run,
  };
}
