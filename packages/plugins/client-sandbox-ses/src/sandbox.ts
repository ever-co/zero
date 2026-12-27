/**
 * The ClientSandbox seam adapter for the SES host (026 FR-009; NFR-006).
 * @ever-zero/plugin-client-sandbox-ses · src/sandbox.ts
 *
 * Constructs a conformant `@ever-zero/core` {@link ClientSandbox} whose boundary is `'worker-ses'` and whose
 * `execute(cleared)` runs the cleared artifact inside a hardened SES {@link Compartment} (see
 * `./host.ts`). The seam's invariant fields carry the TRUE guarantees this host provides:
 *   - `worker`: the Compartment runs INSIDE a Worker (FR-008); `noDom`/`noCookies` hold; `connectSrc`/
 *     `postMessageAllow` are the CSP-locked allow-lists the Worker shell enforces (empty by default).
 *   - `ses`: `lockdownApplied: true` — `lockdown()` is applied before any guest runs (the literal
 *     FR-009 SES guarantee), and it is REAL here (the host hardens the realm on the first run).
 *   - `hardening`: CSP nonce + Trusted Types (Chromium-enforced-only) + Shadow DOM as defense-in-depth
 *     ON TOP — never the sandbox (FR-013). The real boundary is the hardened Compartment.
 *
 * This IMPLEMENTS the seam; it does not redefine it. An iframe is unrepresentable here (FR-017, P6).
 */

import type { ClientSandbox, GatePass } from "@ever-zero/core";
import { SES_BOUNDARY, ensureLockdown, runClearedInSes } from "./host.js";
import type { SesRunOptions, SesRunResult } from "./host.js";

/** Options for {@link createSesClientSandbox}. */
export interface SesClientSandboxOptions {
  /**
   * How to obtain the cleared, compiled JS from a {@link GatePass}. DEFAULT: empty program (a
   * liveness/teardown check). In production this returns the cleared artifact's compiled JS.
   */
  readonly clearedJs?: (pass: GatePass) => string;
  /** Per-run options: the endowment allow-list (default EMPTY → no ambient authority) + the budget. */
  readonly run?: SesRunOptions;
  /** The CSP-locked `connect-src` the Worker shell enforces (default: none — no egress, FR-009). */
  readonly connectSrc?: readonly string[];
  /** The restricted `postMessage` allow-list the Worker shell enforces (default: none). */
  readonly postMessageAllow?: readonly string[];
  /**
   * Observe the run's outcome (FR-016 — terminations/throws are observable, not silent). Called after
   * each `execute`/`run` with the typed result. Optional; the seam's `execute` is `void`.
   */
  readonly onRun?: (result: SesRunResult) => void;
  /**
   * Apply `lockdown()` eagerly when the sandbox is constructed (default: LAZY — on the first run).
   * Eager lockdown is useful when a deployment wants the realm hardened at boot; lazy avoids hardening
   * the process until the SES boundary is actually used. Either way the guarantee `lockdownApplied`
   * holds by the time any guest runs.
   */
  readonly eagerLockdown?: boolean;
}

/**
 * The SES host as a {@link ClientSandbox} PLUS a richer `run(cleared)` that returns the typed outcome
 * (the seam's `execute` is `void`; tests + observability use `run`). Both run the SAME Compartment.
 */
export interface SesClientSandbox extends ClientSandbox {
  /** Run a cleared artifact and RETURN the outcome (FR-016 observability + test surface). */
  run(cleared: GatePass): SesRunResult;
}

/**
 * Build the SES {@link ClientSandbox}. Creds-free; every method consumes a {@link GatePass} (FR-002).
 * The reported guarantees are the REAL ones this host enforces (lockdown applied, empty endowments by
 * default = no ambient authority). The boundary is always `'worker-ses'` (FR-009). It is the LIGHTER
 * untrusted-client boundary (NFR-006) — no WASM first-load cost.
 */
export function createSesClientSandbox(options: SesClientSandboxOptions = {}): SesClientSandbox {
  const clearedJs = options.clearedJs ?? (() => "");
  const runOptions = options.run ?? {};
  const connectSrc = options.connectSrc ?? [];
  const postMessageAllow = options.postMessageAllow ?? [];
  const onRun = options.onRun;

  // Apply lockdown now if requested; otherwise it happens lazily on the first run. Either way the
  // `lockdownApplied: true` guarantee holds before any guest executes.
  if (options.eagerLockdown) ensureLockdown();

  function run(cleared: GatePass): SesRunResult {
    const result = runClearedInSes(cleared, clearedJs, runOptions);
    onRun?.(result);
    return result;
  }

  return {
    boundary: SES_BOUNDARY,
    worker: {
      noDom: true,
      noCookies: true,
      connectSrc,
      postMessageAllow,
    },
    ses: {
      // The literal FR-009 guarantee — and REAL: lockdown() is applied before any guest runs.
      lockdownApplied: true,
    },
    hardening: {
      cspNonce: true,
      trustedTypes: "chromium-enforced-only",
      shadowDom: true,
    },
    async execute(cleared: GatePass): Promise<void> {
      // The seam method is `void`; run the hardened Compartment and surface the outcome to the sink. A
      // throw/termination is contained here (observed via `onRun`), never re-thrown — the visitor still
      // gets a server-rendered page (FR-012/016); the decision layer downgrades.
      run(cleared);
    },
    run,
  };
}
