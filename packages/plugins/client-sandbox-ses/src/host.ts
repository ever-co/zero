/**
 * The SES client sandbox host — runs CLEARED output in a hardened Compartment (026 FR-009; NFR-006).
 * @ever-zero/plugin-client-sandbox-ses · src/host.ts
 *
 * Design anchors: §9.4 (the client boundary is a Worker → QuickJS-WASM/SES; an SES
 * Compartment / `lockdown()` is the in-realm OCap option "where a WASM hop is too heavy and
 * `ShadowRealm` is unavailable"). 026 FR-009 (SES Compartment / lockdown MUST be available as the
 * in-realm OCap option). NFR-006 (the LIGHTER untrusted-client boundary — no ~1MB WASM first-load
 * cost; QuickJS-WASM is reserved for the stricter profile). 016 FR-015/018 (no DOM/cookies; untrusted
 * code gets no ambient authority).
 *
 * This IMPLEMENTS the `@ever-zero/core` `ClientSandbox` seam (NFR-005) by wrapping `ses`. It does NOT
 * redefine the seam. The boundary it reports is `'worker-ses'`. WHY this is real isolation: after
 * `lockdown()` hardens the realm's shared intrinsics (frozen, powerless), a `Compartment` runs guest
 * code against a FRESH global that exposes ONLY the endowments explicitly allow-listed (the OCap
 * model). With the default EMPTY endowment set there is NO `fetch`, NO `process`, NO `require`, NO
 * `document`/`window`, NO host `globalThis` — the guest cannot reach ambient authority (FR-009). It is
 * lighter than the WASM hop (NFR-006).
 *
 * HONEST BOUNDARY NOTE (§9.4): SES denies *authority*, but — unlike the QuickJS-WASM interpreter — it
 * does NOT bound CPU: an SES Compartment shares the host's single thread, so an infinite loop is NOT
 * interruptible from inside SES. In the client tier the **Worker shell** provides the hard CPU bound by
 * `worker.terminate()` (the Worker is killed); this host runs INSIDE that Worker. We surface a
 * `hardTimeoutMs` for the Worker shell to enforce and classify a wall-clock overrun as `'terminated'`,
 * but the in-process call itself cannot pre-empt a tight loop — that is precisely why the stricter
 * profile uses QuickJS-WASM (which CAN interrupt). This is documented, not faked.
 *
 * The gate has ALREADY cleared the input — every entry consumes a {@link GatePass} (FR-002, NFR-002).
 * An iframe is NEVER used (FR-017): the boundary is a Compartment.
 */

import "ses";
import type { GatePass } from "@ever-zero/core";
import type { ClientBoundary } from "@ever-zero/core";

/** The fixed boundary this host realizes (§9.4, FR-009). */
export const SES_BOUNDARY: ClientBoundary = "worker-ses";

/** Sensible creds-free defaults for a bounded SES run. */
export const DEFAULT_SES_LIMITS = Object.freeze({
  /**
   * The wall-clock budget (ms) the WORKER SHELL enforces via `worker.terminate()` (§9.4). This host
   * records an overrun as `'terminated'` but cannot pre-empt a tight loop in-process (see the HONEST
   * BOUNDARY NOTE) — the Worker is the hard bound. Reserved for the shell + the cooperative check.
   */
  hardTimeoutMs: 1000,
});

/** How a SES run ended (reported, never trusted). */
export type SesRunOutcome =
  | "ok" // the evaluation completed and returned a value
  | "terminated" // the wall-clock budget was exceeded (the Worker shell kills the realm in the client tier)
  | "threw"; // the guest threw (e.g. an absent banned global → ReferenceError) — contained

/** The result of running a cleared artifact in a hardened Compartment. */
export interface SesRunResult {
  readonly outcome: SesRunOutcome;
  /** The return value of the evaluation when `outcome === 'ok'`. */
  readonly value?: unknown;
  /** The error message when `outcome === 'threw'` (a host-realm string). */
  readonly error?: string;
  /** The boundary this run used — always `'worker-ses'` for this host (FR-009). */
  readonly boundary: ClientBoundary;
  /** Wall-clock duration of the evaluation (ms) — lets the caller/shell see an overrun. */
  readonly elapsedMs: number;
}

/** Per-run options. */
export interface SesRunOptions {
  /**
   * The endowment allow-list — the ONLY host values bridged into the guest Compartment (the OCap
   * model, FR-009). DEFAULT: EMPTY (no ambient authority). A deployment MAY allow-list specific
   * powerless helpers (e.g. a frozen `console` shim); anything not listed is simply absent in the guest.
   * Every endowment is `harden()`ed before it crosses the boundary so the guest cannot tamper with it.
   */
  readonly endowments?: Readonly<Record<string, unknown>>;
  /** The wall-clock budget (ms) — the Worker shell's hard bound; recorded here (default {@link DEFAULT_SES_LIMITS}). */
  readonly hardTimeoutMs?: number;
}

/** A minimal typed view of the SES globals the host uses (registered by `import "ses"`). */
interface SesGlobals {
  lockdown: (options?: Record<string, unknown>) => void;
  harden: <T>(value: T) => T;
  Compartment: new (options: { __options__: true }) => {
    /** The compartment's OWN global — endowments are installed here (the OCap allow-list, FR-009). */
    readonly globalThis: Record<PropertyKey, unknown>;
    evaluate(code: string): unknown;
  };
}

/** The SES globals, read off `globalThis` (present after the side-effect `import "ses"`). */
const ses = globalThis as unknown as SesGlobals;

let lockedDown = false;

/**
 * Ensure the realm intrinsics are hardened by `lockdown()` — IDEMPOTENT within the process and
 * tolerant of an already-locked realm. `lockdown()` is process-global and irreversible (it freezes the
 * shared intrinsics), so it is called LAZILY (on the first run) and at most once. A second call (here
 * or by other code) throws inside SES; we swallow that — the realm is already in the desired state.
 *
 * Conservative, compatible defaults: `errorTaming: 'unsafe'` keeps full error stacks for diagnostics,
 * and `consoleTaming: 'unsafe'` leaves the host console usable (the GUEST still has no console unless
 * endowed — taming the host console does not grant the guest one). These choices affect only the HOST
 * realm's ergonomics, never the guest's authority (the guest's authority is the endowment set alone).
 */
export function ensureLockdown(): void {
  if (lockedDown) return;
  try {
    ses.lockdown({ errorTaming: "unsafe", consoleTaming: "unsafe", overrideTaming: "severe" });
  } catch {
    // Already locked down (by us on a prior run, or by other code in the process) — that is fine.
  }
  lockedDown = true;
}

/** Whether `lockdown()` has been applied by this host in the current process. */
export function isLockedDown(): boolean {
  return lockedDown;
}

/**
 * Run already-cleared, already-compiled JS in a fresh hardened {@link Compartment} with ONLY the
 * allow-listed endowments (default: NONE → no ambient authority, FR-009). Hardens (`harden()`) every
 * endowment before it crosses the boundary. Returns `{ outcome, value?, error?, elapsedMs }`. A guest
 * throw is `'threw'` (contained); a wall-clock overrun is `'terminated'` (the Worker shell is the hard
 * bound — see the HONEST BOUNDARY NOTE).
 *
 * @param compiledJs the post-gate, post-transpile JS (a {@link GatePass} proves the gate ran first)
 * @param options the endowment allow-list + the wall-clock budget
 */
export function runInSes(compiledJs: string, options: SesRunOptions = {}): SesRunResult {
  ensureLockdown();

  const hardTimeoutMs = options.hardTimeoutMs ?? DEFAULT_SES_LIMITS.hardTimeoutMs;

  // A fresh Compartment: its `globalThis` starts with ONLY the shared powerless intrinsics (no host
  // fetch/process/require/DOM — FR-009). Endowments are the ONLY host values we install onto it (the
  // OCap allow-list). Each is `harden()`ed first so the guest cannot tamper with a shared host object.
  // The default endowment set is EMPTY — a guest with no endowments has NO ambient authority.
  const compartment = new ses.Compartment({ __options__: true });
  if (options.endowments) {
    for (const [key, value] of Object.entries(options.endowments)) {
      compartment.globalThis[key] = ses.harden(value);
    }
  }

  const startedAt = Date.now();
  try {
    const value = compartment.evaluate(compiledJs);
    const elapsedMs = Date.now() - startedAt;
    // Classify a wall-clock overrun as a termination (the shell would have killed it in the client tier).
    if (elapsedMs > hardTimeoutMs) {
      return { outcome: "terminated", value, boundary: SES_BOUNDARY, elapsedMs };
    }
    return { outcome: "ok", value, boundary: SES_BOUNDARY, elapsedMs };
  } catch (err) {
    const elapsedMs = Date.now() - startedAt;
    return { outcome: "threw", error: messageOf(err), boundary: SES_BOUNDARY, elapsedMs };
  }
}

/**
 * Run a {@link GatePass}-cleared artifact (the seam-facing entry). The caller supplies how to obtain the
 * compiled JS from the pass (the GatePass carries the SRI manifest, not the source). Defaults to an
 * empty program (a liveness/teardown check). The boundary is always `'worker-ses'` (FR-009).
 */
export function runClearedInSes(
  cleared: GatePass,
  clearedJs: (pass: GatePass) => string = () => "",
  options: SesRunOptions = {},
): SesRunResult {
  // The presence of a GatePass IS the proof the §58 gate ran first (FR-002). We do not re-gate here.
  return runInSes(clearedJs(cleared), options);
}

/** Extract a message from a thrown value without assuming its shape. */
function messageOf(err: unknown): string {
  if (err !== null && typeof err === "object" && "message" in err) {
    return String((err as { message?: unknown }).message ?? "");
  }
  return String(err);
}

/** Reset the lockdown flag (test hygiene only — does NOT un-harden the realm, which is irreversible). */
export function __resetLockdownFlagForTest(): void {
  lockedDown = false;
}
