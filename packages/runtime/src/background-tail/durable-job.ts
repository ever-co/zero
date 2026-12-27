/**
 * The durable-job DRIVER seam + the default waitUntil/after-style driver (030, §60, FR-005/FR-006).
 *
 * `BackgroundBuild` (contracts.ts) is the consumer-facing seam the orchestrator enqueues to. THIS
 * module supplies the layer BELOW it — the swappable `DurableJobDriver` that actually executes the
 * enqueued steps — plus a `BackgroundBuildAdapter` that turns ANY driver into a `BackgroundBuild`.
 * Per D3 (research.md) the *declared work* travels in the repo (the `BuildStep` list the orchestrator
 * builds) while only the DRIVER is target-specific; the per-deploy-target drivers (a durable workflow
 * where available, a local worker on Node/VPS) stay seams in `packages/plugins/background-*`.
 *
 * What is REAL here:
 *   - `DurableJobDriver` — the typed seam every target implements (the retried/resumable step runner).
 *   - `WaitUntilDriver` — the DEFAULT, serverless driver: it executes a step's `build()` on the
 *     platform after-response hook (`waitUntil` / Next `after()`), with bounded in-process retry. It
 *     is HONEST about its limits via the capability flags: `durable: false` (no retry past the
 *     function timeout) and `survivesDeploy: false` (no cross-deploy resume) — exactly the §60 /
 *     research-brief-07 contract for a waitUntil-only host.
 *   - `BackgroundBuildAdapter` — wires a `DurableJobDriver` up to the `BackgroundBuild` seam.
 *   - `createDefaultBackgroundBuild` — the convenience factory the serverless target boots with.
 *
 * What is a SEAM (and why):
 *   - `AfterResponseHook` — the host's actual `waitUntil` / `after()`. Injected, because the concrete
 *     hook is the platform's (Vercel `waitUntil`, Next `after`, Cloudflare `ctx.waitUntil`); the
 *     runtime carries NO platform SDK (NFR-003). A synchronous default (run-immediately) ships for
 *     Node/test so the driver is usable standalone.
 *   - Cross-crash / cross-deploy RESUME (`durable: true`, `survivesDeploy: true`) — left to the
 *     per-target durable-workflow / local-worker drivers. Realizing it requires durable infra (a
 *     workflow engine's deterministic replay, or a persisted job store), so the default driver returns
 *     `false` for both flags rather than faking a guarantee it cannot keep. TODO(infra) below.
 */

import type { BackgroundBuild, BackgroundBuildCapabilities, BuildOutcome, BuildStep } from './contracts.js';
import { buildKeyString } from './idempotency.js';

// ---------------------------------------------------------------------------
// The after-response hook seam — the host's waitUntil / after() (§60, FR-004/FR-005)
// ---------------------------------------------------------------------------

/**
 * The platform after-response hook: register post-response work that the runtime is NOT allowed to
 * await on the request path (Vercel `waitUntil`, Next `after`, Cloudflare `ctx.waitUntil`). The
 * runtime never imports the concrete hook — the host injects it (NFR-003). Bounded by one function's
 * duration and cancelled on function timeout, so it is correct ONLY for the
 * short-work + the (degraded, non-durable) default tail.
 */
export type AfterResponseHook = (work: () => Promise<void>) => void;

/**
 * The default after-response hook for Node / tests / a standalone runtime: run the work now, on a
 * microtask, swallowing rejections (post-response work must never throw into the response path). NOT
 * a real `waitUntil` — it does not detach from the process — but it preserves the "never awaited on
 * the response path, never throws into the response" contract so the default driver is usable without
 * a platform hook.
 */
export const immediateAfterResponseHook: AfterResponseHook = (work) => {
  // Kick on a microtask; isolate failures (a failed post-response unit is non-fatal — FR-004/FR-011).
  void Promise.resolve().then(work).catch(() => {});
};

// ---------------------------------------------------------------------------
// The durable-job DRIVER seam (FR-005, FR-006, NFR-003) — per-target swap point
// ---------------------------------------------------------------------------

/** Bounded retry policy for a step (FR-005 "retried within a bounded budget"). */
export interface RetryPolicy {
  /** Total attempts per step, INCLUDING the first (>= 1). A failing step is retried up to this. */
  readonly maxAttempts: number;
  /** Optional delay (ms) before a retry; the default driver delegates the wait to the host scheduler. */
  readonly backoffMs?: number;
}

/** The conservative default: try a step at most twice (one retry), no artificial backoff. */
export const DEFAULT_RETRY_POLICY: RetryPolicy = { maxAttempts: 2 };

/**
 * The swappable durable-job DRIVER — the layer that EXECUTES the enqueued steps. Each deploy target
 * provides one: the default `WaitUntilDriver` (serverless), a durable-workflow driver (where
 * available), a local-worker driver (Node/Bun/Deno/VPS). The orchestrator never touches a driver
 * directly — it enqueues to `BackgroundBuild`, which delegates here (FR-006, §15.3, Principle 8).
 *
 * A driver advertises its real durability via `capabilities`: a `waitUntil`-only driver is
 * `durable:false`/`survivesDeploy:false`; a workflow driver sets both true. The flags make a degraded
 * target EXPLICIT, not silent (D3).
 */
export interface DurableJobDriver {
  /** Which durability guarantees THIS driver provides on THIS target (D3) — surfaced on the seam. */
  readonly capabilities: BackgroundBuildCapabilities;

  /**
   * Submit ONE step for durable, retried execution. The driver owns the lifecycle: it MUST NOT block
   * the caller (the step is handed off, not held in the request — FR-005), it runs `step.build()`
   * (which is itself idempotent + single-flighted on the §8/§10 cache key — FR-014/15), and it retries
   * a failed build within the bounded budget. A re-run of a completed step is a no-op cache hit.
   */
  submit(step: BuildStep): Promise<void>;

  /**
   * Resume any steps that were enqueued but not yet completed (after a crash / redeploy). Durable
   * drivers re-drive the persisted, unfinished steps; a non-durable driver (waitUntil-only) has
   * nothing persisted to resume and is a no-op (its `survivesDeploy` is false — D3).
   */
  resume(): Promise<void>;
}

// ---------------------------------------------------------------------------
// The DEFAULT driver — waitUntil/after-style, serverless (FR-005 degraded, D3)
// ---------------------------------------------------------------------------

/** Observability hook for a step's terminal result (telemetry / the console build state). */
export interface StepObserver {
  onComplete?(step: BuildStep, outcome: BuildOutcome, attempts: number): void;
  /** Called when a step is abandoned after exhausting its retry budget (FR-005/FR-011). */
  onAbandon?(step: BuildStep, error: unknown, attempts: number): void;
}

export interface WaitUntilDriverDeps {
  /** The platform after-response hook; defaults to the immediate (Node/test) hook. */
  readonly after?: AfterResponseHook;
  /** Bounded retry budget per step (FR-005). Defaults to one retry. */
  readonly retry?: RetryPolicy;
  /** Optional sleep for backoff; defaults to a real timer. Injectable for deterministic tests. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Optional terminal-result observer (telemetry / console). */
  readonly observer?: StepObserver;
}

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * The DEFAULT, serverless background-job driver: execute each step's `build()` on the platform
 * after-response hook (`waitUntil` / `after()`), with bounded in-process retry. This is the honest
 * MVP answer to the §60 / research-brief-07 split for a waitUntil-only host (the open
 * [NEEDS CLARIFICATION] in the spec): it runs the tail WITHOUT cross-crash/deploy resume and SAYS SO
 * via its capabilities (`durable:false`, `survivesDeploy:false`). The declared work is identical to a
 * durable host's; only this driver's guarantees are weaker — `resume()` is a no-op because nothing is
 * persisted (D3). The per-target durable-workflow / local-worker drivers replace it where stronger
 * guarantees are available.
 */
export class WaitUntilDriver implements DurableJobDriver {
  private readonly after: AfterResponseHook;
  private readonly retry: RetryPolicy;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly observer?: StepObserver;

  /**
   * waitUntil-only ⇒ NOT durable (cancelled on function timeout) and NO cross-deploy
   * resume. The flags are deliberately honest so a degraded target is explicit, not silent (D3).
   */
  readonly capabilities: BackgroundBuildCapabilities = { durable: false, survivesDeploy: false };

  constructor(deps: WaitUntilDriverDeps = {}) {
    this.after = deps.after ?? immediateAfterResponseHook;
    this.retry = deps.retry ?? DEFAULT_RETRY_POLICY;
    this.sleep = deps.sleep ?? realSleep;
    this.observer = deps.observer;
  }

  /**
   * Hand the step to the after-response hook (never awaited on the request path — FR-005) and let it
   * run with bounded retry. `submit` itself resolves immediately; the build runs post-response.
   */
  async submit(step: BuildStep): Promise<void> {
    this.after(() => this.runWithRetry(step));
  }

  /**
   * waitUntil-only has nothing persisted to resume across a crash/deploy — a no-op (survivesDeploy is
   * false; D3). The idempotent build key (FR-014) makes a later re-trigger safe, not lossy, but THIS
   * driver does not itself replay.
   */
  async resume(): Promise<void> {
    // intentional no-op — see capabilities.survivesDeploy === false.
  }

  /** Run a step's idempotent build with the bounded retry budget (FR-005/FR-011). */
  private async runWithRetry(step: BuildStep): Promise<void> {
    const max = Math.max(1, this.retry.maxAttempts);
    let lastError: unknown;
    for (let attempt = 1; attempt <= max; attempt++) {
      try {
        const outcome = await step.build();
        this.observer?.onComplete?.(step, outcome, attempt);
        return; // success — the idempotent build cached its result (FR-014)
      } catch (error) {
        lastError = error;
        if (attempt < max && this.retry.backoffMs) {
          await this.sleep(this.retry.backoffMs);
        }
      }
    }
    // Budget exhausted: abandon THIS step without poisoning the rest of the tail (FR-005/FR-011).
    this.observer?.onAbandon?.(step, lastError, max);
  }
}

// ---------------------------------------------------------------------------
// The adapter: a DurableJobDriver → the BackgroundBuild seam (FR-004/FR-005/FR-006)
// ---------------------------------------------------------------------------

export interface BackgroundBuildAdapterDeps {
  /** The durable-job driver that executes the enqueued tail (per-target seam). */
  readonly driver: DurableJobDriver;
  /** The after-response hook for SHORT work (warm cache / telemetry — FR-004). Defaults to immediate. */
  readonly after?: AfterResponseHook;
}

/**
 * Adapt a `DurableJobDriver` to the `BackgroundBuild` seam the orchestrator enqueues to. SHORT work
 * (FR-004) rides the after-response hook directly; the DURABLE tail (FR-005) is handed to the driver;
 * `capabilities` is surfaced from the driver so the seam reports the TRUE durability of the target
 * (D3). This is the one place `BackgroundBuild` is constructed for the serverless default — the
 * per-target plugins construct their own with their own driver.
 */
export class BackgroundBuildAdapter implements BackgroundBuild {
  private readonly driver: DurableJobDriver;
  private readonly after: AfterResponseHook;

  constructor(deps: BackgroundBuildAdapterDeps) {
    this.driver = deps.driver;
    this.after = deps.after ?? immediateAfterResponseHook;
  }

  /** The driver's true durability — never overstated (D3). */
  get capabilities(): BackgroundBuildCapabilities {
    return this.driver.capabilities;
  }

  /** Short, bounded post-response work on the after-response hook — never the route tail (FR-004). */
  runShortWork(work: () => Promise<void>): void {
    this.after(work);
  }

  /** Hand the durable, retried, resumable step to the driver — not held in the request (FR-005). */
  async enqueue(step: BuildStep): Promise<void> {
    await this.driver.submit(step);
  }

  /** Resume unfinished steps after a crash/redeploy via the driver (no-op for non-durable drivers). */
  async resume(): Promise<void> {
    await this.driver.resume();
  }
}

/**
 * The serverless DEFAULT `BackgroundBuild`: a `WaitUntilDriver` behind a `BackgroundBuildAdapter`.
 * This is what a Vercel/serverless target boots with out of the box (FR-006 default). A durable-
 * workflow or local-worker target swaps the `driver` for its own and keeps the rest.
 *
 * For a CREDS-FREE driver that actually provides `durable:true` (and `survivesDeploy:true` with a
 * persisted store), use `LocalDurableDriver` / `createLocalDurableBackgroundBuild` (local-durable-
 * driver.ts): a Node/Bun/Deno/VPS local worker that persists each step to a swappable `StepStore`
 * and re-drives the unfinished set on `resume()` — no external service or secret. The per-deploy-
 * target durable-WORKFLOW drivers (Vercel Workflows / Temporal / Cloudflare Workflows) require a
 * live workflow engine and stay interface-gated seams in `packages/plugins/background-*`; they swap
 * in stronger deterministic-replay where provisioned (D3). The waitUntil default below is honest: it
 * runs the tail and reports `durable:false`/`survivesDeploy:false` rather than faking a guarantee.
 */
export function createDefaultBackgroundBuild(
  deps: { after?: AfterResponseHook; retry?: RetryPolicy; observer?: StepObserver } = {},
): BackgroundBuild {
  const driver = new WaitUntilDriver({ after: deps.after, retry: deps.retry, observer: deps.observer });
  return new BackgroundBuildAdapter({ driver, after: deps.after });
}

/** The string id of the step a driver is about to run — for de-dup / structured logging (§8/§10). */
export function stepIdempotencyKey(step: BuildStep): string {
  return buildKeyString(step.key);
}
