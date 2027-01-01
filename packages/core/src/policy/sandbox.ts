/**
 * The sandbox host seams — ServerSandbox (default `node:vm` OSS isolate) + ClientSandbox (Worker → WASM/SES).
 * @ever-zero/core · packages/core/src/policy/sandbox.ts
 *
 * Feature 026-client-execution-tier. Design anchors: §58.2 (the server-sandbox tier for heavy/untrusted
 * server-side runs), §9.4 (the client boundary is a Web Worker → QuickJS-WASM/SES, NOT an iframe;
 * Trusted Types is Chromium-enforced defense-in-depth, not the sandbox), Appendix F (generated-code
 * escape: no ambient authority). Constitution P6 (no iframes), P8 (swappable).
 *
 * Interface-only, vendor-free SEAMS: no `@vercel/sandbox`, no `quickjs-emscripten`, no `ses` named
 * here — only boundary rules. The concrete backends are plugins (`@ever-zero/plugin-sandbox-vercel`,
 * `@ever-zero/plugin-client-sandbox-quickjs`, `@ever-zero/plugin-client-sandbox-ses`); they are swappable
 * (NFR-005). Anything that runs here has ALREADY passed the §58 gate — every method consumes a
 * {@link GatePass} (FR-002, NFR-002).
 *
 * ── OSS-ONLY-DEFAULTS (project rule) ──────────────
 * EVERY Ever Zero default MUST be fully OSS; commercial / non-OSS software is OPT-IN ONLY, never a default.
 * Applied here (NFR-005): the DEFAULT {@link ServerSandbox} backend is the `node:vm` bounded isolate
 * ({@link DEFAULT_SERVER_SANDBOX_BACKEND}, `"node:vm"`) — a Node BUILT-IN, fully OSS, creds-free, always
 * available — implemented in `./sandbox-default.ts`. The OTHER OSS backends (QuickJS-WASM, SES) are OSS
 * OPT-INS. `@vercel/sandbox` (Firecracker microVM) is a COMMERCIAL backend and is therefore OPT-IN
 * ONLY — it is selected ONLY when its dependency is installed + provisioned, NEVER auto-selected and
 * NEVER the default. {@link ServerSandboxBackend} stays an open union so a swapped-in backend reports
 * its real name, but the default never widens off `node:vm`.
 */

import type { GatePass, Host } from "./gate.js";
import type { ClientBoundary } from "./placement.js";

// ---- ServerSandbox (§58.2) -------------------------------------------------

/** The kinds of work that select `server-sandbox` over `server-edge`. */
export type ServerSandboxJob = "build-step" | "data-transform" | "eval-harness";

/**
 * OPTIONAL resource limits a {@link ServerSandbox} backend MAY honor (NFR-005 contract expansion). EVERY field is optional, so an existing implementer (the 4 sandbox plugins + the
 * `node:vm` default) that supplies NO limits is unaffected — this widens the contract additively.
 *
 * A backend honors as many of these as its substrate supports and IGNORES the rest (the bounded
 * `node:vm` default maps `timeoutMs` to its existing hard timeout and enforces `maxOutputBytes`; a
 * microVM backend additionally honors `memoryMb`/`cpuMs`). A run that BREACHES a limit it honors is
 * reported as `terminated` ({@link ServerSandboxResult}) — reported, never trusted (§58.2).
 *
 * These mirror the per-run bounds the client backends already carry (QuickJS's
 * `memoryLimitBytes`/`hardTimeoutMs`, SES's `hardTimeoutMs`); this seam unifies them on the server.
 */
export interface SandboxLimits {
  /** Memory ceiling for the run (MiB). Honored by a backend that can bound memory (microVM / isolate). */
  readonly memoryMb?: number;
  /** CPU-time ceiling for the run (ms of CPU, distinct from wall-clock). Honored where the substrate exposes it. */
  readonly cpuMs?: number;
  /** Hard WALL-CLOCK timeout for the run (ms). The bounded `node:vm` default maps this to its hard timeout. */
  readonly timeoutMs?: number;
  /** Cap on bytes the run may emit/capture; output past it is truncated and the run is `terminated`. */
  readonly maxOutputBytes?: number;
}

/** The result of a server-sandbox run. `terminated` is reported, never trusted. */
export interface ServerSandboxResult {
  readonly ok: boolean;
  /** `true` iff the run hit the hard timeout, a honored {@link SandboxLimits} cap, or the egress firewall — reported, never trusted. */
  readonly terminated: boolean;
}

/**
 * The set of named server-sandbox backends behind the {@link ServerSandbox} seam (NFR-005). The
 * backend is ABSTRACTED — not a fixed `@vercel/sandbox` dependency — so a deployment swaps in a
 * heavier microVM when provisioned. `'node:vm'` is the LOCKED creds-free OSS DEFAULT; the others are
 * opted into when their dependency is installed. Open string union so a custom backend is valid
 * without forking the contract (Principle 8). OSS-ONLY-DEFAULTS rule: the OSS backends may be a
 * default; `'vercel-sandbox'` (commercial) is OPT-IN ONLY (see {@link DEFAULT_SERVER_SANDBOX_BACKEND}).
 */
export type ServerSandboxBackend =
  | "node:vm" // re-audit #9 LOCKED default — OSS Node built-in, bounded in-process isolate, no creds, always available
  | "quickjs-wasm" // OSS opt-in — QuickJS-in-WASM separate realm (`quickjs-emscripten`); zero injected capabilities
  | "ses" // OSS opt-in — SES Compartment / lockdown() in-realm OCap (`ses`)
  | "vercel-sandbox" // COMMERCIAL opt-in ONLY — Vercel Sandbox Firecracker microVM (heavier, provisioned); never a default
  | "isolated-vm" // OSS opt-in — isolated-vm native isolate
  | "e2b" // opt-in — E2B sandbox
  | "agentos" // OSS opt-in (Apache-2.0, 054 FR-007) — in-process AgentOS VM kernel (`@ever-zero/plugin-sandbox-agentos`); NOT commercial, never a default
  | (string & {});

/**
 * The LOCKED default server-sandbox backend (re-audit #9; OSS-only-defaults rule): `'node:vm'`.
 * Rationale: it is the fully-OSS (Node BUILT-IN), creds-free bounded isolate every deployment can run
 * with ZERO provisioning (no native dep, no network, no microVM host) — a hard timeout + zero ambient
 * authority (Appendix F), implemented in `./sandbox-default.ts`. The other OSS backends (QuickJS-WASM,
 * SES) are OSS opt-ins. The COMMERCIAL `@vercel/sandbox` Firecracker backend — and any other heavier
 * backend (isolated-vm / E2B) — swaps in via the plugin seam ONLY when its dependency is installed +
 * provisioned; it is OPT-IN ONLY and is NEVER auto-selected as the default. Configurable, additive.
 */
export const DEFAULT_SERVER_SANDBOX_BACKEND: ServerSandboxBackend = "node:vm";

/**
 * The set of backends that are OPT-IN ONLY because they are COMMERCIAL / non-OSS (the OSS-only-defaults
 * rule). A backend in this set MUST NOT be auto-selected as a default — it is used
 * ONLY when a deployment explicitly installs + provisions it. Hosted execution requires explicit configuration. Surfaced as data so a resolver/test can assert the default
 * ({@link DEFAULT_SERVER_SANDBOX_BACKEND}) is NEVER a member of this set.
 */
export const COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS: readonly ServerSandboxBackend[] = Object.freeze([
  "vercel-sandbox",
  "e2b",
  "daytona",
]);

/**
 * Whether `backend` is a COMMERCIAL opt-in-only backend (the OSS-only-defaults rule). `true` ⇒ it may
 * be selected ONLY when explicitly installed + provisioned, NEVER as a default. The default
 * ({@link DEFAULT_SERVER_SANDBOX_BACKEND}, `node:vm`) is OSS, so this returns `false` for it.
 */
export function isCommercialOptInBackend(backend: ServerSandboxBackend): boolean {
  return COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS.includes(backend);
}

/**
 * The server-sandbox host for heavy/untrusted server-side runs (§58.2). Egress-firewalled to the
 * profile allowlist, resource-bounded, hard-timed-out, torn down after the run. Swappable.
 *
 * GOVERNANCE DEFAULT (re-audit #9, locked; OSS-only-defaults rule): the default backend is the OSS
 * `node:vm` bounded isolate ({@link DEFAULT_SERVER_SANDBOX_BACKEND}) in `./sandbox-default.ts` —
 * abstracted behind this seam (NOT a fixed `@vercel/sandbox` dependency). The OTHER OSS backends
 * (QuickJS-WASM, SES) are OSS opt-ins; the COMMERCIAL `@vercel/sandbox` Firecracker backend (and any
 * heavier backend — `isolated-vm`, E2B) is OPT-IN ONLY, selected ONLY when its dependency is installed
 * + provisioned, NEVER the default (NFR-005). The `backend` field widens to {@link ServerSandboxBackend}
 * so a swapped-in backend reports its real name; the in-process default reports `'node:vm'`.
 *
 * CONTRACT EXPANSION (NFR-005): the seam now carries OPTIONAL resource-limit + lifecycle
 * hooks — {@link ServerSandbox.limits}, {@link ServerSandbox.setup}, {@link ServerSandbox.teardown}, and an
 * optional `limits` arg on {@link ServerSandbox.run}. EVERY addition is OPTIONAL, so the bounded `node:vm`
 * default and the 4 sandbox plugins satisfy the widened contract UNCHANGED. A backend honors the limits it
 * can and reports a breach as `terminated`.
 */
export interface ServerSandbox {
  /** The active backend (NFR-005). LOCKED OSS default `node:vm` ({@link DEFAULT_SERVER_SANDBOX_BACKEND}). */
  readonly backend: ServerSandboxBackend;
  /**
   * OPTIONAL default resource limits this host applies to a run when the call does not override them
   * (NFR-005 expansion). Absent ⇒ the backend's own defaults (e.g. the `node:vm` default's hard timeout).
   * A per-run `limits` passed to {@link ServerSandbox.run} takes precedence over this default.
   */
  readonly limits?: SandboxLimits;
  /**
   * Run CLEARED code in the sandbox with the egress firewall locked to `egressAllow` (the profile
   * network allowlist) and a hard timeout, torn down after the run (FR-005). Accepts only a
   * {@link GatePass} — proof the §58 gate ran first.
   *
   * `opts.limits` is OPTIONAL (NFR-005 expansion): when present the backend honors as many of those
   * {@link SandboxLimits} as its substrate supports (the `node:vm` default maps `limits.timeoutMs` onto
   * its hard timeout and enforces `limits.maxOutputBytes`), falling back to {@link ServerSandbox.limits}
   * then to `hardTimeoutMs`. Existing callers that pass only `{ egressAllow, hardTimeoutMs }` are
   * unaffected.
   */
  run(
    cleared: GatePass,
    opts: { egressAllow: readonly Host[]; hardTimeoutMs: number; limits?: SandboxLimits },
  ): Promise<ServerSandboxResult>;
  /**
   * OPTIONAL one-time setup hook (NFR-005 expansion) — provision/warm the backend before the first run
   * (e.g. boot a microVM pool, load a WASM module). Idempotent + safe to omit; the bounded `node:vm`
   * default needs none. Called by an orchestrator that wants explicit lifecycle, never required for `run`.
   */
  setup?(): Promise<void>;
  /**
   * OPTIONAL teardown/dispose hook (NFR-005 expansion) — release any backend resources held across runs
   * (stop a microVM pool, free a WASM module). Idempotent + safe to omit; the bounded `node:vm` default
   * tears each run's context down inline, so it needs none. Mirrors `AsyncDisposable` intent without
   * forcing the symbol on every implementer.
   */
  teardown?(): Promise<void>;
}

/**
 * A FACTORY seam that constructs a {@link ServerSandbox} for a deployment (NFR-005 expansion). This is the "SandboxProvider" the kit-html NFR-005 marker referred to: the swap point
 * where a deployment selects WHICH backend implements the server-sandbox tier. The DEFAULT provider
 * yields the OSS `node:vm` bounded sandbox (OSS-only-defaults rule); a plugin provider yields its own
 * backend (QuickJS-WASM/SES OSS opt-ins, or the COMMERCIAL `@vercel/sandbox` opt-in) ONLY when selected
 * + provisioned. `defaultLimits` are threaded onto the constructed sandbox's {@link ServerSandbox.limits}.
 */
export interface SandboxProvider {
  /** The backend this provider constructs (NFR-005). The DEFAULT provider's is `node:vm` (OSS). */
  readonly backend: ServerSandboxBackend;
  /** Construct the {@link ServerSandbox}, optionally seeding its default {@link SandboxLimits}. */
  create(defaultLimits?: SandboxLimits): ServerSandbox;
}

// ---- ClientSandbox (§9.4) --------------------------------------------------

/**
 * The client execution boundary (§9.4). Worker is the default; QuickJS-WASM and SES are the
 * untrusted-code escalations. The QuickJS guest gets ZERO injected host capabilities (no host
 * fetch) (FR-009). An iframe MUST NOT appear here under ANY circumstance (FR-017, P6).
 */
export interface ClientSandbox {
  readonly boundary: ClientBoundary;
  /** Worker invariants (FR-008): separate global, no DOM, no cookies, CSP-locked connect-src. */
  readonly worker: {
    readonly noDom: true;
    readonly noCookies: true;
    readonly connectSrc: readonly string[];
    readonly postMessageAllow: readonly string[];
  };
  /** QuickJS-WASM invariants (FR-009): nothing is injected; no host fetch. */
  readonly quickjs?: {
    readonly injectedCapabilities: readonly never[];
    readonly hostFetch: false;
  };
  /** SES invariant (FR-009): `lockdown()` applied before any guest runs. */
  readonly ses?: { readonly lockdownApplied: true };
  /** Portable defense-in-depth on top — NOT the sandbox (FR-013). Chromium-enforced only. */
  readonly hardening: {
    readonly cspNonce: true;
    readonly trustedTypes: "chromium-enforced-only";
    readonly shadowDom: true;
  };
  /**
   * Execute CLEARED, already-compiled/declarative output in the boundary. NEVER transpiles
   * in-browser, resolves runtime-npm (JSPM), or hydrates Preact (FR-018, CON-002). Accepts only a
   * {@link GatePass} — there is no path that runs raw or rejected output.
   */
  execute(cleared: GatePass): Promise<void>;
}
