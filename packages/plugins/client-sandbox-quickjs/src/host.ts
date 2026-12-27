/**
 * The QuickJS-in-WASM client sandbox host — runs CLEARED output in an isolated WASM VM (016/026).
 * @ever-zero/plugin-client-sandbox-quickjs · src/host.ts
 *
 * Design anchors: §9.4 (the client boundary is a Web Worker → QuickJS-WASM; the QuickJS
 * guest gets ZERO injected host capabilities — no host fetch, so host cookies cannot leak), Appendix F
 * (generated-code escape: sandboxed Worker/WASM, no ambient authority). 016 FR-016 ("for the highest-
 * assurance case, run the dynamic client logic inside a QuickJS-in-WASM interpreter"), FR-015 (the
 * Worker has no DOM/cookies), FR-018 (treat all generated code as untrusted; no ambient authority).
 * 026 FR-008 (Worker invariants), FR-009 (QuickJS-WASM: zero injected capabilities, no host fetch),
 * FR-016 (record downgrades/refusals). NFR-006 (the QuickJS-WASM build is the stricter, heavier boundary).
 *
 * This IMPLEMENTS the `@ever-zero/core` `ClientSandbox` seam (NFR-005) by wrapping `quickjs-emscripten`. It
 * does NOT redefine the seam. The boundary it reports is `'worker-quickjs'`. WHY this is real isolation:
 * QuickJS is a SEPARATE ECMAScript realm running as a WebAssembly module — the guest's global object is
 * a fresh realm with ONLY the standard intrinsics. There is NO `fetch`, NO `XMLHttpRequest`, NO
 * `process`, NO `document`/`window`, NO `require`, NO host `globalThis` reachable from inside, UNLESS a
 * capability is explicitly bridged in (and this host bridges NOTHING — FR-009). Memory + CPU are bounded
 * by `setMemoryLimit` + an interrupt deadline, so an infinite loop or an allocation bomb is TERMINATED,
 * never trusted (§58.2). Creds-free: the WASM runs locally.
 *
 * The gate has ALREADY cleared the input — every entry consumes a {@link GatePass} (FR-002, NFR-002);
 * there is no path that runs raw or rejected output. An iframe is NEVER used (FR-017): there is no
 * iframe anywhere in this host — the boundary is a WASM VM.
 */

import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
import type { QuickJSWASMModule, QuickJSContext, QuickJSRuntime } from "quickjs-emscripten";
import type { GatePass } from "@ever-zero/core";
import type { ClientBoundary } from "@ever-zero/core";

/** The fixed boundary this host realizes (§9.4, FR-009). */
export const QUICKJS_BOUNDARY: ClientBoundary = "worker-quickjs";

/** Sensible creds-free defaults for the bounded WASM run (§58.2 hard-timeout + memory bound). */
export const DEFAULT_QUICKJS_LIMITS = Object.freeze({
  /** Hard wall-clock deadline for a single run (ms). Enforced by an interrupt handler (FR-016). */
  hardTimeoutMs: 1000,
  /** Memory ceiling for the guest realm (bytes). An allocation past this aborts the run. */
  memoryLimitBytes: 16 * 1024 * 1024, // 16 MiB — generous for a declarative/compiled artifact, bounded.
  /** Max interpreter stack (bytes) — bounds deep recursion before it exhausts the host. */
  maxStackSizeBytes: 512 * 1024, // 512 KiB
});

/** How a bounded QuickJS run ended (reported, never trusted — §58.2). */
export type QuickJsRunOutcome =
  | "ok" // the script ran to completion within the bounds
  | "terminated" // hit the interrupt deadline or the memory limit — aborted (FR-016, §58.2)
  | "threw"; // the guest threw an ordinary error (e.g. a banned global is absent → ReferenceError)

/** The result of running a cleared artifact in the bounded WASM VM. */
export interface QuickJsRunResult {
  readonly outcome: QuickJsRunOutcome;
  /** The dumped return value of the script when `outcome === 'ok'` (a plain JSON-able value). */
  readonly value?: unknown;
  /** The guest error message when `outcome === 'threw'` (the host-realm string, never a guest handle). */
  readonly error?: string;
  /** The boundary this run used — always `'worker-quickjs'` for this host (FR-009). */
  readonly boundary: ClientBoundary;
}

/** Per-run bounds (all optional; defaults are {@link DEFAULT_QUICKJS_LIMITS}). */
export interface QuickJsRunLimits {
  readonly hardTimeoutMs?: number;
  readonly memoryLimitBytes?: number;
  readonly maxStackSizeBytes?: number;
}

let modulePromise: Promise<QuickJSWASMModule> | undefined;

/**
 * Obtain the singleton {@link QuickJSWASMModule} (the loaded + compiled WASM). Memoized — the ~1MB
 * module is instantiated ONCE per process and reused; each run gets its OWN fresh runtime + context
 * off it (full isolation between runs). Creds-free (no network — the WASM is bundled with the dep).
 */
export async function loadQuickJsModule(): Promise<QuickJSWASMModule> {
  if (!modulePromise) modulePromise = getQuickJS();
  return modulePromise;
}

/**
 * Run already-cleared, already-compiled JS in a fresh, bounded QuickJS-WASM realm with ZERO injected
 * host capabilities (FR-009). The guest realm has only standard ECMAScript intrinsics — no `fetch`,
 * no `process`, no `require`, no DOM, no host `globalThis`. CPU is bounded by an interrupt deadline and
 * memory by a hard limit; a run that exceeds either is TERMINATED (`outcome: 'terminated'`), reported
 * but never trusted (§58.2). The runtime + context are ALWAYS disposed (the realm is torn down after
 * the run). A guest throw (e.g. touching an absent banned global) is `outcome: 'threw'` — observed,
 * contained, never an escape.
 *
 * @param compiledJs the post-gate, post-transpile JS (a {@link GatePass} proves the gate ran first)
 * @param limits optional CPU/memory bounds (defaults {@link DEFAULT_QUICKJS_LIMITS})
 */
export async function runInQuickJs(
  compiledJs: string,
  limits: QuickJsRunLimits = {},
): Promise<QuickJsRunResult> {
  const hardTimeoutMs = limits.hardTimeoutMs ?? DEFAULT_QUICKJS_LIMITS.hardTimeoutMs;
  const memoryLimitBytes = limits.memoryLimitBytes ?? DEFAULT_QUICKJS_LIMITS.memoryLimitBytes;
  const maxStackSizeBytes = limits.maxStackSizeBytes ?? DEFAULT_QUICKJS_LIMITS.maxStackSizeBytes;

  const mod = await loadQuickJsModule();

  let runtime: QuickJSRuntime | undefined;
  let context: QuickJSContext | undefined;
  try {
    runtime = mod.newRuntime();
    // CPU + memory bounds (§58.2). The interrupt handler fires regularly while the interpreter runs;
    // `shouldInterruptAfterDeadline` returns true once the wall-clock deadline passes → the run aborts.
    runtime.setMemoryLimit(memoryLimitBytes);
    runtime.setMaxStackSize(maxStackSizeBytes);
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + Math.max(1, hardTimeoutMs)));

    // A BARE context: only the default ECMAScript intrinsics. NOTHING is bridged in — no host fetch,
    // no console, no process, no require, no DOM. This is the FR-009 "zero injected host capabilities"
    // guarantee, enforced structurally by NOT calling any `newFunction`/`setProp` to expose a host API.
    context = runtime.newContext();

    const result = context.evalCode(compiledJs, "ever-cleared-artifact.js");

    if (result.error) {
      // The guest threw. Read the message in the HOST realm, then dispose the guest error handle. A
      // throw is contained — it is an observed failure, not an escape. (A timeout, by contrast, aborts
      // evalCode with an interrupt error; we classify that as 'terminated' below.)
      const errText = dumpError(context, result.error);
      result.error.dispose();
      // QuickJS surfaces an interrupt (deadline/memory) as a thrown "interrupted" error. Classify it.
      if (isInterruptError(errText)) {
        return { outcome: "terminated", error: errText, boundary: QUICKJS_BOUNDARY };
      }
      return { outcome: "threw", error: errText, boundary: QUICKJS_BOUNDARY };
    }

    // Success — dump the return value into a plain host value, then dispose the guest handle.
    const value = safeDump(context, result.value);
    result.value.dispose();
    return { outcome: "ok", value, boundary: QUICKJS_BOUNDARY };
    /* v8 ignore start -- a host-SIDE throw (a quickjs-emscripten WASM memory-limit abort surfacing as
       a JS exception rather than a guest error) is native-runtime-gated: the WASM module never throws
       host-side for any deterministic creds-free script, so this `terminated` arm + `messageOf` below
       are not reachable in-process. */
  } catch (err) {
    // A host-side throw (e.g. memory-limit abort surfaced as an exception rather than a guest error).
    // Treat it as a termination — the run did not complete and is never trusted.
    return { outcome: "terminated", error: messageOf(err), boundary: QUICKJS_BOUNDARY };
    /* v8 ignore stop */
  } finally {
    // ALWAYS tear the realm down (the boundary is ephemeral, §58.2). Dispose context before runtime.
    try {
      context?.dispose();
      /* v8 ignore start -- a dispose() throw only happens when a HARD WASM abort already freed the
         handle; native-gated, not reachable from a deterministic in-process run. */
    } catch {
      /* a context already freed by a hard abort — ignore */
    }
    try {
      runtime?.dispose();
    } catch {
      /* a runtime already freed by a hard abort — ignore */
    }
    /* v8 ignore stop */
  }
}

/**
 * Run a {@link GatePass}-cleared artifact (the seam-facing entry). The caller supplies how to obtain the
 * compiled JS from the pass (the GatePass carries the SRI manifest, not the source — the cleared,
 * post-transpile JS is held by the heal loop / projection layer). Defaults to running an empty program
 * (a pure liveness/teardown check). The boundary is always `'worker-quickjs'` (FR-009).
 */
export async function runClearedInQuickJs(
  cleared: GatePass,
  clearedJs: (pass: GatePass) => string = () => "",
  limits: QuickJsRunLimits = {},
): Promise<QuickJsRunResult> {
  // The presence of a GatePass IS the proof the §58 gate ran first (FR-002). We do not re-gate here.
  return runInQuickJs(clearedJs(cleared), limits);
}

/** Dump a guest handle to a plain host value, never throwing (a dump failure yields `undefined`). */
function safeDump(context: QuickJSContext, handle: Parameters<QuickJSContext["dump"]>[0]): unknown {
  try {
    return context.dump(handle);
    /* v8 ignore start -- `context.dump` only throws on a corrupt/aborted WASM handle (native-gated);
       a valid guest handle always dumps, so this catch is defense-in-depth, not reachable in-process. */
  } catch {
    return undefined;
  }
  /* v8 ignore stop */
}

/**
 * Dump a guest ERROR handle to a host-realm string message (always a string, for classification +
 * reporting). A QuickJS error dumps to `{ name, message, stack }`; we prefer the message, falling back
 * to a JSON stringification, then to `String(...)`. Never throws — a dump failure yields a marker.
 */
function dumpError(context: QuickJSContext, handle: Parameters<QuickJSContext["dump"]>[0]): string {
  const dumped = safeDump(context, handle);
  if (typeof dumped === "string") return dumped;
  if (dumped !== null && typeof dumped === "object") {
    const msg = (dumped as { message?: unknown }).message;
    if (typeof msg === "string" && msg.length > 0) {
      const name = (dumped as { name?: unknown }).name;
      return typeof name === "string" && name.length > 0 ? `${name}: ${msg}` : msg;
    }
    try {
      return JSON.stringify(dumped);
      /* v8 ignore start -- `context.dump` flattens a guest error to a plain JSON-safe value (it
         breaks cycles + drops non-serialisable members), so JSON.stringify of the dumped value never
         throws; this String() fallback is defense-in-depth, not reachable from a real guest throw. */
    } catch {
      return String(dumped);
    }
    /* v8 ignore stop */
  }
  return String(dumped);
}

/** Whether a guest error message is QuickJS's interrupt/deadline/out-of-memory abort (vs a real throw). */
function isInterruptError(text: string): boolean {
  const t = text.toLowerCase();
  return t.includes("interrupt") || t.includes("out of memory") || t.includes("stack overflow");
}

/** Extract a message from a thrown value without assuming its shape. */
/* v8 ignore start -- `messageOf` is ONLY called from the host-side `terminated` catch above, which is
   native-runtime-gated (a WASM memory-limit abort); unreachable in a deterministic in-process run. */
function messageOf(err: unknown): string {
  if (err !== null && typeof err === "object" && "message" in err) {
    return String((err as { message?: unknown }).message ?? "");
  }
  return String(err);
}
/* v8 ignore stop */

/** Reset the memoized module (test hygiene only — lets a test prove cold instantiation). */
export function __resetQuickJsModuleForTest(): void {
  modulePromise = undefined;
}
