/**
 * The creds-free LOCAL durable-job driver (030, §60, FR-005/FR-006/D3).
 *
 * `WaitUntilDriver` (durable-job.ts) is the serverless DEFAULT — honest but degraded: it runs the
 * tail on the after-response hook and reports `durable:false`/`survivesDeploy:false` because a
 * waitUntil host cancels work at the function timeout and persists nothing. THIS module supplies the
 * complementary creds-free answer for a host that DOES survive a request: a Node/Bun/Deno/VPS
 * LOCAL-WORKER driver that owns a small persisted step ledger and actually re-drives unfinished
 * steps across a crash/redeploy — so it can honestly report `durable:true`/`survivesDeploy:true`.
 *
 * It needs NO external service or secret. The durability guarantee rides a swappable `StepStore`
 * seam: the DEFAULT is a process-local in-memory store (durable WITHIN one long-lived worker
 * process); a Node target injects a file-backed store and a VPS/edge target a KV/Redis-backed one —
 * the DRIVER logic is identical, only the store changes. No durable-job vendor enters the runtime
 * (NFR-003): the per-deploy-target durable-WORKFLOW drivers (Vercel Workflows, Temporal, Cloudflare
 * Workflows) remain interface-gated seams in `packages/plugins/background-*`; this driver is the
 * portable, credential-free fallback that gives the tail real resume semantics out of the box.
 *
 * Lifecycle of one step (FR-005):
 *   submit(step)  → persist {pending} → run build with bounded retry → persist {done|abandoned}
 *   resume()      → load every {pending|running} step → re-drive it (idempotent build = safe replay)
 *
 * Replay is safe because the build is idempotent on the §8/§10 cache key (FR-014): a re-run of a
 * completed route is a cache hit, so re-driving a step the process started but did not record as
 * finished cannot double-build (the single-flight + cache absorb it).
 */

import type {
  BackgroundBuild,
  BackgroundBuildCapabilities,
  BuildOutcome,
  BuildStep,
  RenderPipeline,
  SingleFlightRegistry,
} from './contracts.js';
import { buildKeyString } from './idempotency.js';
import { makeBuildStep } from './build-step.js';
import {
  BackgroundBuildAdapter,
  DEFAULT_RETRY_POLICY,
  immediateAfterResponseHook,
  type AfterResponseHook,
  type DurableJobDriver,
  type RetryPolicy,
  type StepObserver,
} from './durable-job.js';

// ---------------------------------------------------------------------------
// The persisted step ledger seam — the ONLY thing that varies per target (D3)
// ---------------------------------------------------------------------------

/** The lifecycle state of one persisted build step (FR-005 durable record). */
export type PersistedStepStatus = 'pending' | 'running' | 'done' | 'abandoned';

/**
 * A durable record of one enqueued step. `intent`/`route`/`key` are enough to RECONSTRUCT the build
 * via the injected re-render pipeline on resume — the step's closure is NOT serialized (functions are
 * not portable across a redeploy). The build is rebuilt from data, exactly like a foreground request.
 */
export interface PersistedStep {
  /** the §8/§10 cache key string — the durable primary key (FR-014). */
  readonly id: string;
  readonly route: string;
  readonly intent: string;
  readonly key: BuildStep['key'];
  status: PersistedStepStatus;
  /** attempts already spent (for bounded retry across a resume). */
  attempts: number;
  /** ISO 8601 timestamps for observability / ordering. */
  enqueuedAt: string;
  updatedAt: string;
}

/**
 * The swappable durability backend. The DEFAULT is in-memory (durable within one worker process);
 * a Node target injects a JSON-file store, a VPS/edge target a KV/Redis store. All are creds-free in
 * spirit — the store is whatever the host already has; NONE is required to compile or test. The
 * driver only ever calls these five methods; it never reaches a vendor SDK (NFR-003).
 */
export interface StepStore {
  /** Insert or replace a step record (keyed by `step.id`). */
  put(step: PersistedStep): Promise<void>;
  /** Read one step record, or undefined if unknown. */
  get(id: string): Promise<PersistedStep | undefined>;
  /** All records NOT in a terminal state (`pending`|`running`) — the resume work set. */
  unfinished(): Promise<PersistedStep[]>;
  /** Drop one record (after a terminal transition, to bound the ledger). */
  delete(id: string): Promise<void>;
  /** Every record — for tests / operator inspection. */
  all(): Promise<PersistedStep[]>;
}

/**
 * The DEFAULT process-local store: a `Map` of step records. Durable WITHIN one long-lived worker
 * process (a Node server, a VPS daemon) — it survives the request that enqueued the step (unlike a
 * waitUntil host), so `resume()` after an in-process crash-recovery re-drives the pending set. It is
 * NOT durable across a hard process restart (nothing on disk); a Node/VPS target injects a
 * file/KV-backed `StepStore` for that. Honest, creds-free, zero-dependency.
 */
export class InMemoryStepStore implements StepStore {
  private readonly steps = new Map<string, PersistedStep>();

  async put(step: PersistedStep): Promise<void> {
    // store a copy so external mutation of the record can't corrupt the ledger.
    this.steps.set(step.id, { ...step });
  }

  async get(id: string): Promise<PersistedStep | undefined> {
    const s = this.steps.get(id);
    return s ? { ...s } : undefined;
  }

  async unfinished(): Promise<PersistedStep[]> {
    return [...this.steps.values()]
      .filter((s) => s.status === 'pending' || s.status === 'running')
      .map((s) => ({ ...s }));
  }

  async delete(id: string): Promise<void> {
    this.steps.delete(id);
  }

  async all(): Promise<PersistedStep[]> {
    return [...this.steps.values()].map((s) => ({ ...s }));
  }
}

// ---------------------------------------------------------------------------
// The local durable driver (FR-005, FR-006, NFR-003)
// ---------------------------------------------------------------------------

/**
 * How `resume()` reconstructs a step's `build()` from its persisted record. A redeploy cannot
 * deserialize the original step closure, so the driver rebuilds the route from DATA — exactly as a
 * foreground request would (FR-010, same machinery). The host wires this to the same render pipeline
 * + single-flight `makeBuildStep` uses, so a resumed build is byte-identical to the original.
 */
export type StepRehydrator = (record: PersistedStep) => BuildStep;

export interface LocalDurableDriverDeps {
  /** The persisted step ledger; defaults to the process-local in-memory store. */
  readonly store?: StepStore;
  /**
   * Rebuild a `build()` from a persisted record for resume (FR-005). REQUIRED for true cross-restart
   * resume; if omitted, `resume()` still re-drives the records it can run in-process (it caches the
   * live step on submit) but cannot rehydrate steps enqueued by a previous process. The honest
   * default keeps the live closures from `submit` in memory and rehydrates persisted-only records via
   * this hook when present.
   */
  readonly rehydrate?: StepRehydrator;
  /** Bounded retry budget per step (FR-005). Defaults to one retry. */
  readonly retry?: RetryPolicy;
  /** Optional sleep for backoff; defaults to a real timer. Injectable for deterministic tests. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Optional terminal-result observer (telemetry / console). */
  readonly observer?: StepObserver;
  /**
   * Whether this store persists across a hard process restart (a file/KV store does; the in-memory
   * default does not). Drives the honest `survivesDeploy` capability flag. Defaults to false (the
   * in-memory default). A Node/VPS target passing a file/KV store sets this true.
   */
  readonly survivesDeploy?: boolean;
}

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * The creds-free LOCAL durable-job driver. Unlike `WaitUntilDriver`, it runs steps on the worker
 * process (not the cancelled after-response hook) and PERSISTS each step's lifecycle to a `StepStore`
 * so `resume()` can re-drive the unfinished set after a crash/redeploy. It reports `durable:true`
 * (work survives the request and is retried) and `survivesDeploy` per the store's real guarantee.
 *
 * It is the portable default for any long-lived host (Node/Bun/Deno/VPS) and the credential-free
 * fallback everywhere — the per-target durable-WORKFLOW drivers (Vercel/Temporal/Cloudflare) stay
 * interface-gated seams that swap in stronger replay where a live workflow engine is provisioned.
 */
export class LocalDurableDriver implements DurableJobDriver {
  private readonly store: StepStore;
  private readonly rehydrate?: StepRehydrator;
  private readonly retry: RetryPolicy;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly observer?: StepObserver;
  /** live step closures by id, so an in-process resume can re-drive without a rehydrator. */
  private readonly live = new Map<string, BuildStep>();
  /** the currently-driving builds, so a worker can drain before shutdown (`whenIdle`). */
  private readonly inflight = new Set<Promise<void>>();

  readonly capabilities: BackgroundBuildCapabilities;

  constructor(deps: LocalDurableDriverDeps = {}) {
    this.store = deps.store ?? new InMemoryStepStore();
    this.rehydrate = deps.rehydrate;
    this.retry = deps.retry ?? DEFAULT_RETRY_POLICY;
    this.sleep = deps.sleep ?? realSleep;
    this.observer = deps.observer;
    // durable:true — the work outlives the request and is retried within a bounded budget (FR-005).
    // survivesDeploy reflects the STORE's real persistence (in-memory:false, file/KV:true) — D3 honesty.
    this.capabilities = { durable: true, survivesDeploy: deps.survivesDeploy ?? false };
  }

  /**
   * Persist the step as `pending`, then run it on the worker (NOT awaited by the caller — the build
   * is handed off, FR-005). The lifecycle is recorded so a crash mid-build leaves a `running` record
   * that `resume()` will re-drive. `submit` resolves once the record is durably written.
   */
  async submit(step: BuildStep): Promise<void> {
    const id = buildKeyString(step.key);
    this.live.set(id, step);
    const now = new Date().toISOString();
    await this.store.put({
      id,
      route: step.route,
      intent: stepIntent(step),
      key: step.key,
      status: 'pending',
      attempts: 0,
      enqueuedAt: now,
      updatedAt: now,
    });
    // Run on the worker, off the caller's stack — never await on the request path (FR-005).
    this.track(this.drive(id, step));
  }

  /**
   * Resolve once no build is currently in flight. NOT part of the request path — a graceful-drain
   * hook for a worker shutting down (run the persisted tail to quiescence before exit) and the
   * deterministic await point for tests. Re-checks because a drive can enqueue follow-on work.
   */
  async whenIdle(): Promise<void> {
    while (this.inflight.size > 0) {
      await Promise.all([...this.inflight]);
    }
  }

  /** Track an in-flight drive so `whenIdle` can await it; self-removing, never rejects to the caller. */
  private track(p: Promise<void>): void {
    const wrapped = p.catch(() => {}).finally(() => {
      this.inflight.delete(wrapped);
    });
    this.inflight.add(wrapped);
  }

  /**
   * Re-drive every unfinished step after a crash/redeploy (FR-005). For each `pending`/`running`
   * record, prefer the live closure (in-process recovery); otherwise rehydrate from data (cross-
   * restart). Replay is safe because the build is idempotent on the cache key (FR-014) — a completed
   * route re-builds as a cache hit. A non-durable store simply has no records to resume.
   */
  async resume(): Promise<void> {
    const pending = await this.store.unfinished();
    for (const record of pending) {
      const step = this.live.get(record.id) ?? this.rehydrate?.(record);
      if (!step) continue; // cannot reconstruct (no live closure, no rehydrator) — leave for operator.
      await this.drive(record.id, step);
    }
  }

  /** Run a step's idempotent build with the bounded retry budget, recording the lifecycle (FR-005/11). */
  private async drive(id: string, step: BuildStep): Promise<void> {
    const max = Math.max(1, this.retry.maxAttempts);
    const existing = await this.store.get(id);
    let attempts = existing?.attempts ?? 0;
    let lastError: unknown;

    while (attempts < max) {
      attempts++;
      await this.mark(id, 'running', attempts);
      try {
        const outcome = await step.build();
        await this.finish(id, 'done');
        this.live.delete(id);
        this.observer?.onComplete?.(step, outcome, attempts);
        return; // success — the idempotent build cached its result (FR-014)
      } catch (error) {
        lastError = error;
        if (attempts < max && this.retry.backoffMs) {
          await this.sleep(this.retry.backoffMs);
        }
      }
    }
    // Budget exhausted: record the abandonment without poisoning the rest of the tail (FR-005/FR-011).
    await this.finish(id, 'abandoned');
    this.live.delete(id);
    this.observer?.onAbandon?.(step, lastError, attempts);
  }

  /** Persist a non-terminal status + attempt count (the record stays in the resume work set). */
  private async mark(id: string, status: PersistedStepStatus, attempts: number): Promise<void> {
    const record = await this.store.get(id);
    if (!record) return;
    record.status = status;
    record.attempts = attempts;
    record.updatedAt = new Date().toISOString();
    await this.store.put(record);
  }

  /** Drop a terminal record from the ledger (bounds the store; the cache holds the built result). */
  private async finish(id: string, status: 'done' | 'abandoned'): Promise<void> {
    // record the terminal state for any synchronous observer of the store, then prune it.
    const record = await this.store.get(id);
    if (record) {
      record.status = status;
      record.updatedAt = new Date().toISOString();
      await this.store.put(record);
    }
    await this.store.delete(id);
  }
}

/** Recover a step's intent for the persisted record; fall back to the route when absent (FR-005). */
function stepIntent(step: BuildStep): string {
  // `makeBuildStep` carries `intent` on the step (contracts.ts); a hand-built step may omit it, in
  // which case the route is a stable, scrub-safe stand-in for the persisted record's `intent`.
  return step.intent ?? step.route;
}

/** The string id of a persisted step — the §8/§10 cache key (for logs / de-dup). */
export function persistedStepId(step: BuildStep): string {
  return buildKeyString(step.key);
}

/**
 * Build a {@link StepRehydrator} from the SAME render pipeline + single-flight the foreground tail
 * uses (`makeBuildStep`). On resume after a hard restart, a persisted record is rebuilt into a real
 * `BuildStep` from its data (`route`/`intent`/`key`) — the rebuilt build is byte-identical to the
 * original (FR-010, same machinery) and idempotent on the cache key (FR-014), so replay is safe.
 * This is what makes the local durable driver's cross-restart resume creds-free and real.
 */
export function makeStepRehydrator(deps: {
  pipeline: RenderPipeline;
  singleFlight: SingleFlightRegistry;
}): StepRehydrator {
  return (record: PersistedStep): BuildStep =>
    makeBuildStep({
      route: record.route,
      intent: record.intent,
      key: record.key,
      pipeline: deps.pipeline,
      singleFlight: deps.singleFlight,
    });
}

// ---------------------------------------------------------------------------
// The convenience factory: a local-durable BackgroundBuild out of the box
// ---------------------------------------------------------------------------

/**
 * The LOCAL durable `BackgroundBuild`: a `LocalDurableDriver` behind a `BackgroundBuildAdapter`. This
 * is what a Node/Bun/Deno/VPS target boots with for a tail that actually survives the request and
 * resumes — the creds-free counterpart to `createDefaultBackgroundBuild` (which is the serverless,
 * non-durable waitUntil default). Short work still rides the after-response hook (FR-004); the
 * durable tail is persisted + retried by the driver (FR-005); `capabilities` reports the TRUE
 * durability (D3). No external service or secret is required.
 */
export function createLocalDurableBackgroundBuild(
  deps: {
    store?: StepStore;
    rehydrate?: StepRehydrator;
    retry?: RetryPolicy;
    observer?: StepObserver;
    survivesDeploy?: boolean;
    /** the after-response hook for SHORT work (FR-004); defaults to immediate (Node/test). */
    after?: AfterResponseHook;
  } = {},
): BackgroundBuild {
  const driver = new LocalDurableDriver({
    store: deps.store,
    rehydrate: deps.rehydrate,
    retry: deps.retry,
    observer: deps.observer,
    survivesDeploy: deps.survivesDeploy,
  });
  return new BackgroundBuildAdapter({ driver, after: deps.after ?? immediateAfterResponseHook });
}
