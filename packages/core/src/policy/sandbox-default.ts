/**
 * The default bounded sandbox — the OSS, creds-free in-process executor with a timeout + capability guard.
 * @ever-zero/core · packages/core/src/policy/sandbox-default.ts
 *
 * Feature 026-client-execution-tier. THIS is the LOCKED OSS DEFAULT server sandbox (OSS-only-defaults
 * rule): a Node `vm`-isolated context with a HARD timeout and ZERO injected ambient
 * authority (no `process`, no `require`, no `fetch`, no host globals) — the §9.4 / Appendix-F "generated
 * code gains no ambient authority" rule, enforced (not merely typed). `node:vm` is a Node BUILT-IN
 * (fully OSS, no dependency, no creds, no network), so it is the backend EVERY deployment can run with
 * zero provisioning, and it is what {@link DEFAULT_SERVER_SANDBOX_BACKEND} resolves to.
 *
 * The heavier backends are SWAP-INS behind the same seam: the OSS opt-ins QuickJS-WASM
 * (`@ever-zero/plugin-client-sandbox-quickjs`) + SES (`@ever-zero/plugin-client-sandbox-ses`), and the COMMERCIAL
 * opt-in `@vercel/sandbox` Firecracker microVM (`@ever-zero/plugin-sandbox-vercel`). Per the OSS-only-defaults
 * rule the commercial backend is OPT-IN ONLY — it is NEVER auto-selected and NEVER the default; it is used
 * ONLY when its dependency is installed + provisioned.
 *
 * BACKEND GATING (the task's env-gate): a heavier backend is used when its dependency is INSTALLED +
 * provisioned; absent it, this bounded OSS `vm` default is the backend. {@link createDefaultServerSandbox}
 * probes for the `node:vm` builtin (always present in Node; absent in a pure-browser build) and throws the
 * typed {@link SandboxNotProvisionedError} when NO execution backend is available at all — never silently
 * no-oping.
 *
 * The `vm` boundary is a SOFT isolate (same OS process, shared event loop) — it is NOT a security
 * boundary against a determined attacker the way a microVM is; it IS a real, bounded, capability-
 * stripped execution guard that (a) runs cleared declarative/compiled output, (b) enforces the hard
 * timeout, and (c) denies ambient authority. The gate has ALREADY cleared the input (every method
 * consumes a {@link GatePass}); this layer is defense-in-depth + the bounded-run contract.
 */

import { createRequire } from "node:module";
import type { GatePass, Host } from "./gate.js";
import type {
  SandboxLimits,
  SandboxProvider,
  ServerSandbox,
  ServerSandboxResult,
} from "./sandbox.js";
import { DEFAULT_SERVER_SANDBOX_BACKEND } from "./sandbox.js";

/** A node `vm` module shape — the subset the bounded sandbox uses (no hard import; probed). */
interface VmModule {
  createContext(sandbox: object, options?: { codeGeneration?: { strings?: boolean; wasm?: boolean } }): object;
  runInContext(code: string, contextifiedObject: object, options?: { timeout?: number; breakOnSigint?: boolean }): unknown;
}

const require = createRequire(import.meta.url);

/** Probe for the `node:vm` builtin without a static import (so a browser build does not break). */
function loadVm(): VmModule | undefined {
  try {
    // node:vm is a builtin — present in every Node runtime, absent in a pure-browser bundle.
    return require("node:vm") as VmModule;
  } catch {
    // Unreachable under Node (node:vm is always present); the catch only fires in a pure-browser
    // bundle with no `require`/builtin — defense-in-depth for that build target.
    /* v8 ignore next */
    return undefined;
  }
}

/**
 * Raised when NO execution backend is available — neither a heavier provisioned backend (QuickJS /
 * Firecracker) NOR the `node:vm` bounded default (e.g. a browser build with no Worker wired). The
 * sandbox NEVER silently no-ops a run: the caller gets a typed error to degrade on (Constitution P6
 * — un-runnable cleared output falls back to server-edge, it does not "succeed" without executing).
 */
export class SandboxNotProvisionedError extends Error {
  readonly code = "sandbox-not-provisioned" as const;
  constructor(message = "No sandbox backend is provisioned (no node:vm builtin, no QuickJS/Firecracker dep)") {
    super(message);
    this.name = "SandboxNotProvisionedError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** The bounded default's run options — the egress allowlist + the hard timeout (mirrors §58.2). */
export interface BoundedSandboxOptions {
  readonly egressAllow: readonly Host[];
  readonly hardTimeoutMs: number;
  /**
   * Inert stand-ins for GATE-CLEARED module specifiers, keyed by specifier. The guest's `require(spec)`
   * returns ONLY a supplied shim; any OTHER specifier throws (no real module resolution, no ambient
   * authority). This lets a cleared `require("react/jsx-runtime")` resolve to an inert stub so a legit
   * compiled component LOADS, without ever exposing the host's real `require`/`fs`/`net` (Appendix F).
   * The gate has already allowlisted these specifiers; absent shims, the guest sees NO `require`.
   */
  readonly moduleShims?: Readonly<Record<string, unknown>>;
  /**
   * OPTIONAL resource limits (NFR-005 contract expansion). The bounded `node:vm`
   * default honors the two its in-process substrate can enforce:
   *   - `limits.timeoutMs` — when set it OVERRIDES `hardTimeoutMs` as the run's hard wall-clock bound
   *     (so the §58.2 hard timeout maps onto the unified {@link SandboxLimits});
   *   - `limits.maxOutputBytes` — caps the byte size of the guest's serialized export; a run that emits
   *     MORE is reported `terminated` (the output is rejected, never trusted).
   * `limits.memoryMb` / `limits.cpuMs` are accepted but NOT enforced by the in-process `vm` substrate
   * (they need a microVM / native isolate); they are honored by the heavier provisioned backends. Absent
   * `limits` ⇒ byte-for-byte the prior behavior (hard timeout only, no output cap).
   */
  readonly limits?: SandboxLimits;
}

/**
 * The capability-stripped global the guest sees — ZERO ambient host authority (Appendix F, FR-009).
 * When `moduleShims` are supplied, a CONTROLLED `require` is injected that returns only those inert,
 * gate-cleared stand-ins (and throws for anything else) — never the host's real module loader.
 */
function inertContext(moduleShims?: Readonly<Record<string, unknown>>): Record<string, unknown> {
  // Deliberately MINIMAL: pure-data globals only. No process/fetch/setTimeout/console/global.
  const ctx: Record<string, unknown> = {
    // A module slot the guest writes its export into (read back after the run).
    module: { exports: {} as unknown },
    exports: {} as unknown,
    // Math/JSON are pure + safe; expose them so legitimate declarative output can compute.
    Math,
    JSON,
  };
  if (moduleShims) {
    // A CONTROLLED require: returns the inert cleared shim, or throws for an un-cleared specifier.
    ctx["require"] = (spec: string): unknown => {
      if (Object.prototype.hasOwnProperty.call(moduleShims, spec)) return moduleShims[spec];
      throw new Error(`module not available in the bounded sandbox: ${spec}`);
    };
  }
  // Keep module.exports and exports referring to the SAME object so `exports.X = ...` and
  // `module.exports.X = ...` both populate the readable export (the CJS contract).
  (ctx["module"] as { exports: unknown }).exports = ctx["exports"];
  return ctx;
}

/**
 * Resolve the effective hard WALL-CLOCK timeout (ms) for a bounded run. `limits.timeoutMs`, when set,
 * OVERRIDES `hardTimeoutMs` — so the §58.2 hard timeout maps onto the unified {@link SandboxLimits}
 * (NFR-005 expansion). Floored at 1ms so the `vm` always gets a positive deadline.
 */
function effectiveTimeoutMs(opts: BoundedSandboxOptions): number {
  const raw = opts.limits?.timeoutMs ?? opts.hardTimeoutMs;
  return Math.max(1, Math.floor(raw));
}

/**
 * Measure the byte length (UTF-8) of the guest's export for the `maxOutputBytes` cap. The export is
 * read from the SAME-realm `module.exports` slot (a plain copied-in object), JSON-serialized for a
 * stable byte count; a value that cannot serialize (cyclic / function) falls back to `String(...)`.
 * Returns 0 for an empty/absent export so a run that produced nothing never trips the cap.
 */
function exportByteLength(ctx: Record<string, unknown>): number {
  const moduleSlot = ctx["module"] as { exports?: unknown } | undefined;
  const value = moduleSlot?.exports;
  if (value === undefined || value === null) return 0;
  let text: string;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return Buffer.byteLength(text, "utf8");
}

/**
 * Run already-cleared, already-compiled JS in the bounded `vm` isolate with a hard timeout and no
 * ambient authority. Returns `{ ok, terminated }` — `terminated: true` iff the run hit the hard timeout
 * OR breached a honored {@link SandboxLimits} cap (`maxOutputBytes`); reported, never trusted (§58.2).
 * Throws {@link SandboxNotProvisionedError} when `node:vm` is absent so the caller degrades rather than
 * treating a non-run as a success.
 *
 * @param compiledJs the post-gate, post-transpile JS (a {@link GatePass} proves the gate ran first)
 * @param opts the egress allowlist (recorded for parity; the inert isolate has no network anyway), the
 *   hard timeout in ms, OPTIONAL inert module shims for gate-cleared specifiers, and OPTIONAL
 *   {@link SandboxLimits} (the `node:vm` substrate honors `timeoutMs` + `maxOutputBytes`)
 */
export function runBounded(compiledJs: string, opts: BoundedSandboxOptions): ServerSandboxResult {
  const vm = loadVm();
  if (!vm) throw new SandboxNotProvisionedError();

  // Hold the SAME context object we contextify so we can read the guest's export back after the run
  // (vm.createContext contextifies the object in place and returns it).
  const ctxObject = inertContext(opts.moduleShims);
  const context = vm.createContext(ctxObject, {
    // Allow the guest's own function/closure creation (it is compiled JS), but DENY wasm compilation
    // — a wasm module is an out-of-band capability the gate did not clear.
    codeGeneration: { strings: true, wasm: false },
  });

  try {
    vm.runInContext(compiledJs, context, {
      timeout: effectiveTimeoutMs(opts),
      breakOnSigint: true,
    });
    // OPTIONAL output cap (NFR-005 expansion): a run whose export exceeds `limits.maxOutputBytes` is a
    // TERMINATION — the oversized output is rejected (reported, never trusted), not returned as ok.
    const maxOutputBytes = opts.limits?.maxOutputBytes;
    if (maxOutputBytes !== undefined && exportByteLength(ctxObject) > maxOutputBytes) {
      return { ok: false, terminated: true };
    }
    return { ok: true, terminated: false };
  } catch (err) {
    // A timeout surfaces as an Error whose message mentions the script timeout; classify it as a
    // termination (reported, never trusted). Any other throw is a failed-but-not-terminated run.
    const terminated = isTimeout(err);
    return { ok: false, terminated };
  }
}

/**
 * Whether a thrown value is the `vm` hard-timeout termination (vs an ordinary guest throw). The
 * timeout Error is minted in the vm's own realm, so it is NOT `instanceof` THIS realm's `Error`
 * (cross-realm) — classify by DUCK-TYPING the message string, never by the prototype chain.
 */
function isTimeout(err: unknown): boolean {
  const message =
    err !== null && typeof err === "object" && "message" in err
      ? String((err as { message?: unknown }).message ?? "")
      : String(err);
  const m = message.toLowerCase();
  return m.includes("timed out") || m.includes("execution timed");
}

/**
 * Construct the REAL default {@link ServerSandbox} — the OSS, bounded `node:vm` executor (OSS-only-defaults
 * rule). It satisfies the §58.2 contract: runs only a {@link GatePass}, egress-locked (the inert isolate
 * has no network at all), hard-timed-out, torn down after the run (the context is GC'd when the call
 * returns). The `backend` is reported HONESTLY as {@link DEFAULT_SERVER_SANDBOX_BACKEND} (`"node:vm"`, the
 * re-audit #9 LOCKED OSS default) — the ACTUAL in-process bounded isolate — while a heavier backend (the
 * COMMERCIAL `"vercel-sandbox"` opt-in, or the OSS `isolated-vm` / E2B opt-ins) swaps in via the plugin
 * seam ONLY when provisioned (NFR-005). Throws {@link SandboxNotProvisionedError} at CONSTRUCTION-time read
 * if no backend exists.
 *
 * RESOURCE LIMITS (NFR-005 expansion): `defaultLimits` seed the sandbox's {@link ServerSandbox.limits}; a
 * per-run `opts.limits` passed to `run` takes precedence, falling back to these host defaults. The `node:vm`
 * substrate honors `timeoutMs` (mapped onto the hard timeout) + `maxOutputBytes` (the export cap); see
 * {@link runBounded}.
 *
 * @param clearedJs how to obtain the compiled JS to run from a GatePass. The GatePass carries the
 *   pinned SRI manifest, not the source; the caller supplies the post-transpile JS (the heal loop
 *   already holds it). Defaults to running an empty program (a pure liveness/teardown check).
 * @param defaultLimits OPTIONAL host-level {@link SandboxLimits} applied to a run that does not override
 *   them. Omitting it is byte-for-byte the prior behavior (hard timeout only, no output cap).
 */
export function createDefaultServerSandbox(
  clearedJs: (cleared: GatePass) => string = () => "",
  defaultLimits?: SandboxLimits,
): ServerSandbox {
  // Fail fast at construction if there is no backend at all — never hand back a no-op sandbox.
  if (!loadVm()) throw new SandboxNotProvisionedError();
  return {
    backend: DEFAULT_SERVER_SANDBOX_BACKEND,
    // Expose the host default limits only when supplied (keeps the field genuinely optional).
    ...(defaultLimits ? { limits: defaultLimits } : {}),
    async run(cleared: GatePass, opts): Promise<ServerSandboxResult> {
      const js = clearedJs(cleared);
      // Per-run limits override the host default; absent both, runBounded uses hardTimeoutMs with no cap.
      const limits = opts.limits ?? defaultLimits;
      return runBounded(js, {
        egressAllow: opts.egressAllow,
        hardTimeoutMs: opts.hardTimeoutMs,
        ...(limits ? { limits } : {}),
      });
    },
  };
}

/**
 * The DEFAULT {@link SandboxProvider} (NFR-005 expansion) — the factory that yields the OSS `node:vm`
 * bounded {@link ServerSandbox}. This is the "SandboxProvider" seam the kit-html NFR-005 marker referred
 * to, realized with the OSS default per the OSS-only-defaults rule: `create()` builds the `node:vm`
 * sandbox; a deployment that wants a heavier backend supplies its OWN provider (a QuickJS-WASM/SES OSS
 * opt-in, or the COMMERCIAL `@vercel/sandbox` opt-in) — the commercial one is NEVER this default.
 *
 * @param clearedJs how to obtain the compiled JS from a GatePass (see {@link createDefaultServerSandbox}).
 */
export function createDefaultSandboxProvider(
  clearedJs: (cleared: GatePass) => string = () => "",
): SandboxProvider {
  return {
    backend: DEFAULT_SERVER_SANDBOX_BACKEND,
    create(defaultLimits?: SandboxLimits): ServerSandbox {
      return createDefaultServerSandbox(clearedJs, defaultLimits);
    },
  };
}

/** True iff the bounded `node:vm` backend is available in this runtime (probe, no throw). */
export function isBoundedSandboxAvailable(): boolean {
  return loadVm() !== undefined;
}
