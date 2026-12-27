/**
 * @ever-zero/plugin-logs — the Ever One RUNTIME LOG SINK (050 FR-029; Ever One ever-co/one#70, spec 003
 * §7; parity R78/R79/R106).
 *
 * Ever One's hosting gives every deployed site `EVER_LOGS_URL` (its `POST /v1/logs/ingest`) and
 * `EVER_LOGS_TOKEN` (a per-project, per-environment ingest token). With BOTH set at server start,
 * this sink ships the runtime's log records there:
 *
 *   POST <EVER_LOGS_URL>
 *   Authorization: Bearer <EVER_LOGS_TOKEN>
 *   Content-Type: application/json
 *   {"entries": [LogEntry, …]}          (at most 500 per call — Ever One's MAX_BATCH)
 *
 * Ever One answers 202, stamps the environment from the token, and applies its own retention and
 * residency (R79) rules on store. A 401 means the token was revoked: the sink stops for good.
 *
 *   - ONLY `request`/`runtime`/`system` records ship: console output never (a terminal stream, not a
 *     log — Ever One drops it too), and `build` lines come from Ever One's own runner. `degradation`
 *     rides along (FR-028).
 *   - Every record passes the SAME mask the local store applies (`maskLogEntry`, then the
 *     degradation-detail cap — FR-016) before it leaves the process.
 *   - A full batch flushes at once; anything less on a short interval.
 *   - The queue is BOUNDED and drops the OLDEST record when full, counting each drop.
 *   - 5xx, 408, 429 and network errors retry with exponential backoff (bounded attempts); a 401
 *     stops shipping for good, logged once.
 *   - `push` is O(1) and never awaits: masking, serialising and sending run later, off the request
 *     path, and every timer is `unref`'d so the sink never keeps a process alive (NFR-005).
 *   - On exit (`beforeExit`, once) every batch left gets ONE attempt, all within a short budget: a
 *     dead or failing endpoint never holds an exiting process. (A request already in flight when
 *     the server stops runs to its own timeout first: `beforeExit` comes only after it.)
 *   - Built for long-lived Node servers. A serverless function frozen between invocations, or a
 *     process ended by a signal with no handler (no `beforeExit`), may lose its last records.
 *
 * WHOLE-BATCH REJECTS. Ever One reads the body as ONE `Vec<LogEntry>` (serde, camelCase), so a
 * single record it cannot read refuses the whole call (axum 400/422): a `timestamp` that is not
 * RFC 3339, a `level`/`source` outside its enums, a non-string `requestId`/`route`/`tier`/
 * `deploymentId`/`message`, a non-boolean `cacheHit`, a non-object `provenance`/`attributes`, or a
 * string holding a lone UTF-16 surrogate (serde_json refuses the escape — and a `.slice()` cut can
 * leave one). A body over axum's default 2 MiB limit is refused too (413). So each record is
 * re-projected onto exactly that wire shape here and one that cannot be made valid is dropped ALONE
 * (counted as `rejected`); a batch stays under a byte budget; and if Ever One still refuses a batch
 * (400/413/422) the sink splits it in half and resends each half, so one bad record never takes the
 * others down with it. (`degradation` is never a reason: Ever One reads it leniently.) Refusals that
 * go on (16 in a row) mean Ever One refuses everything, not one record — a contract change, a proxy
 * body limit: a refused batch is then dropped whole, not split, and each next send waits a backoff.
 *
 * Network-only when configured: with either variable unset no sink is built and nothing changes.
 */

import { isLogEvent, logEntryFromEvent, logLevelRank, primitiveAttributes, withNormalizedDegradation } from '@ever-zero/core';
import type { LogEntry, LogLevel } from '@ever-zero/core';

import { capDegradationDetails, maskLogEntry } from './log-entry.js';
import { logEntriesFromTrace } from './store/queryable-exporter.js';
import type { SpanExporter } from './store/queryable-exporter.js';

/** The variable naming Ever One's ingest endpoint (set by Ever One's hosting). */
export const EVER_LOGS_URL_ENV = 'EVER_LOGS_URL';

/** The variable carrying the ingest token (set by Ever One's hosting; a secret, never logged). */
export const EVER_LOGS_TOKEN_ENV = 'EVER_LOGS_TOKEN';

/** The sink's contribution name (attribution on the observability point). */
export const EVER_ONE_LOG_SINK_NAME = '@ever-zero/plugin-logs/ever-one';

/** The most records one ingest call carries (Ever One's `MAX_BATCH`). */
export const EVER_ONE_MAX_BATCH = 500;

/** The default flush interval for a partial batch. */
export const DEFAULT_EVER_ONE_FLUSH_MS = 2_000;

/** The default queue bound (records); past it the OLDEST is dropped. */
export const DEFAULT_EVER_ONE_QUEUE = 5_000;

/** The default request-body budget — well under axum's default 2 MiB body limit. */
export const DEFAULT_EVER_ONE_BATCH_BYTES = 1024 * 1024;

/** The default number of attempts per batch on retryable failures (the first send included). */
export const DEFAULT_EVER_ONE_MAX_ATTEMPTS = 8;

/** The longest message sent, in UTF-16 units — at least the 8 KiB (UTF-8) Ever One keeps. */
const MAX_MESSAGE_UNITS = 8 * 1024;

/** One ingest call may not hang the queue: each request is aborted after this long. */
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

/** A `Retry-After` is honoured up to this long. */
const MAX_RETRY_AFTER_MS = 60_000;

/** The default budget of the exit flush: every batch gets one attempt, all within it. */
export const DEFAULT_EVER_ONE_EXIT_BUDGET_MS = 5_000;

/**
 * Refused requests in a row past which Ever One is taken to refuse everything. Isolating one bad
 * record in a 500-record batch takes at most 10 in a row (and a few bad ones side by side, 14).
 */
const REFUSAL_STREAK_LIMIT = 16;

/** The JSON envelope's bytes: `{"entries":[` + `]}`. */
const ENVELOPE_BYTES = 14;

/** The sources that ship. `system` is Ever One's platform source (Zero has none today). */
const SHIPPED_SOURCES: ReadonlySet<string> = new Set(['request', 'runtime', 'system']);

/** A lone (unpaired) UTF-16 surrogate — serde_json refuses one, and with it the whole batch. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** One record exactly as Ever One's `LogEntry` reads it (camelCase; `env`/`id` are Ever One's). */
export interface EverOneIngestRecord {
  readonly requestId: string;
  readonly route: string;
  readonly tier: string;
  readonly cacheHit: boolean;
  readonly provenance: { readonly model?: string; readonly version?: string; readonly seed?: number | string };
  /** RFC 3339, UTC. */
  readonly timestamp: string;
  readonly level: LogLevel;
  /** `request` | `runtime` | `system`. */
  readonly source: string;
  readonly deploymentId?: string;
  readonly message?: string;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  readonly replay?: Readonly<Record<string, unknown>>;
  readonly degradation?: ReadonlyArray<{ readonly kind: string; readonly detail?: string }>;
}

/** The narrow `fetch` the sink calls (the global `fetch` fits; tests inject a fake). */
export type EverOneFetch = (
  url: string,
  init: {
    readonly method: 'POST';
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly signal?: AbortSignal;
  },
) => Promise<{
  readonly status: number;
  readonly headers?: { get(name: string): string | null };
  text?(): Promise<string>;
}>;

/** Options for {@link EverOneLogSink}. Everything but `url`/`token` has a shipped default. */
export interface EverOneLogSinkOptions {
  /** The ingest endpoint (`EVER_LOGS_URL`). */
  readonly url: string;
  /** The ingest token (`EVER_LOGS_TOKEN`) — sent as a bearer token, never logged. */
  readonly token: string;
  /** The HTTP client (default `node:http(s)`, whose abort also ends a connection being made). */
  readonly fetch?: EverOneFetch;
  /** Records per call, clamped to 1..{@link EVER_ONE_MAX_BATCH} (default 500). */
  readonly maxBatchSize?: number;
  /** Request-body budget in bytes (default {@link DEFAULT_EVER_ONE_BATCH_BYTES}). */
  readonly maxBatchBytes?: number;
  /** How long a partial batch waits before it is sent (default {@link DEFAULT_EVER_ONE_FLUSH_MS}). */
  readonly flushIntervalMs?: number;
  /** Queue bound; the OLDEST record is dropped past it (default {@link DEFAULT_EVER_ONE_QUEUE}). */
  readonly maxQueue?: number;
  /** Attempts per batch on retryable failures (default {@link DEFAULT_EVER_ONE_MAX_ATTEMPTS}). */
  readonly maxAttempts?: number;
  /** Delay before retry `attempt` (1-based) — default exponential from 1 s, capped at 30 s, jittered. */
  readonly backoff?: (attempt: number) => number;
  /** Per-request timeout (default 10 s). */
  readonly requestTimeoutMs?: number;
  /** Masking override (default {@link maskLogEntry}, the local store's — FR-016). */
  readonly mask?: (entry: LogEntry) => LogEntry;
  /** Where the sink's one-line warnings go (default `console.warn`). */
  readonly warn?: (message: string) => void;
  /**
   * Send what is queued when the process is about to exit (`beforeExit`, once): one attempt per
   * batch, within `exitBudgetMs`. Default false.
   */
  readonly drainOnExit?: boolean;
  /** The exit flush's time budget (default {@link DEFAULT_EVER_ONE_EXIT_BUDGET_MS}). */
  readonly exitBudgetMs?: number;
}

/** Counters for diagnostics and tests. */
export interface EverOneLogSinkStats {
  /** Records waiting in the queue (not counting a batch held for a retry). */
  readonly queued: number;
  /** Records Ever One accepted. */
  readonly sent: number;
  /** Records evicted from a full queue (drop-oldest). */
  readonly dropped: number;
  /** Records that could not be made valid, or that Ever One refused. */
  readonly rejected: number;
  /** Records given up on after the last retry. */
  readonly failed: number;
  /** True once a 401 stopped the sink for good. */
  readonly stopped: boolean;
}

/** A serialised batch: each record's JSON, in order. */
interface Batch {
  readonly records: readonly string[];
  attempts: number;
}

/** A fixed-capacity FIFO ring that evicts its OLDEST item when full. */
class BoundedQueue<T> {
  readonly #items: (T | undefined)[];
  #head = 0;
  #size = 0;

  constructor(readonly capacity: number) {
    this.#items = new Array<T | undefined>(capacity);
  }

  get length(): number {
    return this.#size;
  }

  /** Append; when full the oldest item goes first. True when one was evicted. */
  push(item: T): boolean {
    let evicted = false;
    if (this.#size === this.capacity) {
      this.#items[this.#head] = undefined;
      this.#head = (this.#head + 1) % this.capacity;
      this.#size -= 1;
      evicted = true;
    }
    this.#items[(this.#head + this.#size) % this.capacity] = item;
    this.#size += 1;
    return evicted;
  }

  shift(): T | undefined {
    if (this.#size === 0) return undefined;
    const item = this.#items[this.#head];
    this.#items[this.#head] = undefined;
    this.#head = (this.#head + 1) % this.capacity;
    this.#size -= 1;
    return item;
  }

  /** Put the item just shifted back at the front (there is always a free slot then). */
  unshift(item: T): void {
    if (this.#size === this.capacity) return;
    this.#head = (this.#head - 1 + this.capacity) % this.capacity;
    this.#items[this.#head] = item;
    this.#size += 1;
  }

  clear(): void {
    this.#items.fill(undefined);
    this.#head = 0;
    this.#size = 0;
  }
}

/** Replace every lone surrogate with U+FFFD (a well-formed string is returned as-is). */
function wellFormed(text: string): string {
  return text.replace(LONE_SURROGATE, '�');
}

/** `JSON.stringify` replacer: every string value AND every object key leaves well-formed. */
function wireReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'string') return wellFormed(value);
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.some((k) => wellFormed(k) !== k)) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [wellFormed(k), v]));
    }
  }
  return value;
}

/** An RFC 3339 UTC timestamp for `value`, or `undefined` when it is not a parseable time. */
function rfc3339(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return undefined;
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  return year >= 0 && year <= 9999 ? date.toISOString() : undefined;
}

/** The first `units` UTF-16 units of `text`, never ending on half a surrogate pair. */
function cut(text: string, units: number): string {
  if (text.length <= units) return text;
  const end = /[\uD800-\uDBFF]/.test(text.charAt(units - 1)) ? units - 1 : units;
  return text.slice(0, end);
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/**
 * Project a (masked) `LogEntry` onto exactly the record Ever One's ingest reads, or `undefined`
 * when it cannot be one — an unshipped source, an unknown level, a timestamp that is no time. PURE
 * + total: a wrong-typed optional field is left out rather than sent (it would refuse the batch).
 * `env` is not sent: Ever One stamps it from the token.
 */
export function toEverOneIngestRecord(entry: LogEntry): EverOneIngestRecord | undefined {
  if (entry === null || typeof entry !== 'object') return undefined;
  const e = entry as unknown as Record<string, unknown>;
  const level = e['level'];
  if (typeof level !== 'string' || logLevelRank(level) < 0) return undefined;
  const source = e['source'];
  if (typeof source !== 'string' || !SHIPPED_SOURCES.has(source)) return undefined;
  const timestamp = rfc3339(e['timestamp']);
  if (timestamp === undefined) return undefined;

  const p = e['provenance'];
  const prov = p !== null && typeof p === 'object' ? (p as Record<string, unknown>) : {};
  const seed = prov['seed'];
  const provenance = {
    ...(typeof prov['model'] === 'string' ? { model: prov['model'] } : {}),
    ...(typeof prov['version'] === 'string' ? { version: prov['version'] } : {}),
    ...((typeof seed === 'number' && Number.isFinite(seed)) || typeof seed === 'string' ? { seed } : {}),
  };
  const message = e['message'];
  const attributes = primitiveAttributes(e['attributes']);
  const replay = e['replay'];
  const degradation = Array.isArray(e['degradation'])
    ? (e['degradation'] as unknown[]).flatMap((d) => {
        if (d === null || typeof d !== 'object') return [];
        const { kind, detail } = d as { kind?: unknown; detail?: unknown };
        if (typeof kind !== 'string') return [];
        return [typeof detail === 'string' && detail.length > 0 ? { kind, detail } : { kind }];
      })
    : [];

  return {
    requestId: stringOr(e['requestId'], ''),
    route: stringOr(e['route'], ''),
    tier: stringOr(e['tier'], ''),
    cacheHit: e['cacheHit'] === true,
    provenance,
    timestamp,
    level: level as LogLevel,
    source,
    ...(typeof e['deploymentId'] === 'string' ? { deploymentId: e['deploymentId'] } : {}),
    ...(typeof message === 'string' ? { message: cut(message, MAX_MESSAGE_UNITS) } : {}),
    ...(attributes !== undefined ? { attributes } : {}),
    ...(replay !== null && typeof replay === 'object' && !Array.isArray(replay)
      ? { replay: replay as Record<string, unknown> }
      : {}),
    ...(degradation.length > 0 ? { degradation } : {}),
  };
}

/** The default backoff: 1 s, 2 s, 4 s … capped at 30 s, with jitter (50–100 %). */
function defaultBackoff(attempt: number): number {
  const base = Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.5 + Math.random() / 2));
}

/** A `Retry-After` in whole seconds as milliseconds (capped), else `undefined`. */
function retryAfterMs(header: string | null | undefined): number | undefined {
  if (header === null || header === undefined || !/^\d+$/.test(header.trim())) return undefined;
  return Math.min(MAX_RETRY_AFTER_MS, Number(header.trim()) * 1_000);
}

/** `setTimeout` that never keeps the process alive. */
function unrefTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
  const timer = setTimeout(fn, ms);
  (timer as { unref?: () => void }).unref?.();
  return timer;
}

/**
 * POST through `node:http(s)`: its abort ends the request at any stage, a connection still being
 * made included. A redirect is not followed (the bearer token never goes to another URL; Ever One's
 * hosting gives the exact ingest URL): a 3xx is a refusal, dropped with a warning. With `fetch` an unreachable Ever One held an exiting process for the connect's own
 * timeout (about 10 s per try) past the sink's request timeout. Loaded on first use.
 */
const nodePost: EverOneFetch = async (url, init) => {
  const target = new URL(url);
  const { request } = target.protocol === 'https:' ? await import('node:https') : await import('node:http');
  return new Promise((resolve, reject) => {
    const req = request(
      target,
      {
        method: init.method,
        headers: { ...init.headers, 'Content-Length': String(Buffer.byteLength(init.body)) },
        ...(init.signal ? { signal: init.signal } : {}),
      },
      (res) => {
        res.resume(); // the body is not needed
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: {
              get: (name: string) => {
                const value = res.headers[name.toLowerCase()];
                return Array.isArray(value) ? value.join(', ') : (value ?? null);
              },
            },
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(init.body);
  });
};

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/**
 * The sink. It is at once an `ObservabilityPoint` contribution (`{ name, emit }` — `emit` narrows a
 * `LogEvent` like the local sink does), a `SpanExporter` (`export(trace)` flattens a structural
 * trace), and a plain `push(entry)` target (the plugin tails the local store through it).
 */
export class EverOneLogSink implements SpanExporter {
  readonly name = EVER_ONE_LOG_SINK_NAME;

  readonly #url: string;
  readonly #token: string;
  readonly #fetch: EverOneFetch;
  readonly #maxBatch: number;
  readonly #maxBytes: number;
  readonly #flushMs: number;
  readonly #maxAttempts: number;
  readonly #backoff: (attempt: number) => number;
  readonly #timeoutMs: number;
  readonly #mask: (entry: LogEntry) => LogEntry;
  readonly #warn: (message: string) => void;
  readonly #queue: BoundedQueue<LogEntry>;
  /** Batches to send before the queue: split halves and a batch waiting out its backoff (LIFO). */
  readonly #redo: Batch[] = [];
  readonly #warned = new Set<string>();
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #kick: ReturnType<typeof setImmediate> | undefined;
  #loop: Promise<void> | undefined;
  #sendAll = false;
  #stopped = false;
  #closed = false;
  #exitHook: (() => void) | undefined;
  readonly #exitBudgetMs: number;
  /** Set while the exit flush runs: no retries, no waits, nothing past this time. */
  #exitDeadline: number | undefined;
  /** Refused requests in a row (reset by an accepted one). */
  #refusals = 0;
  #sent = 0;
  #dropped = 0;
  #rejected = 0;
  #failed = 0;

  constructor(options: EverOneLogSinkOptions) {
    this.#url = options.url;
    this.#token = options.token;
    this.#fetch = options.fetch ?? nodePost;
    this.#maxBatch = clampInt(options.maxBatchSize, 1, EVER_ONE_MAX_BATCH, EVER_ONE_MAX_BATCH);
    this.#maxBytes = clampInt(options.maxBatchBytes, 1_024, Number.MAX_SAFE_INTEGER, DEFAULT_EVER_ONE_BATCH_BYTES);
    this.#flushMs = clampInt(options.flushIntervalMs, 0, Number.MAX_SAFE_INTEGER, DEFAULT_EVER_ONE_FLUSH_MS);
    this.#maxAttempts = clampInt(options.maxAttempts, 1, Number.MAX_SAFE_INTEGER, DEFAULT_EVER_ONE_MAX_ATTEMPTS);
    this.#backoff = options.backoff ?? defaultBackoff;
    this.#timeoutMs = clampInt(options.requestTimeoutMs, 1, Number.MAX_SAFE_INTEGER, DEFAULT_REQUEST_TIMEOUT_MS);
    this.#mask = options.mask ?? maskLogEntry;
    this.#warn = options.warn ?? ((message) => console.warn(message));
    this.#queue = new BoundedQueue(clampInt(options.maxQueue, 1, Number.MAX_SAFE_INTEGER, DEFAULT_EVER_ONE_QUEUE));
    this.#exitBudgetMs = clampInt(options.exitBudgetMs, 1, Number.MAX_SAFE_INTEGER, DEFAULT_EVER_ONE_EXIT_BUDGET_MS);
    if (options.drainOnExit === true) {
      // Fires once: `beforeExit` comes again after every request (each is new work for the event
      // loop), so a hook left in place would resend at once, with no backoff, for minutes.
      this.#exitHook = () => {
        this.#removeExitHook();
        if (this.#hasWork()) void this.#flushForExit();
      };
      if (typeof process !== 'undefined' && typeof process.on === 'function') {
        process.on('beforeExit', this.#exitHook);
      } else {
        this.#exitHook = undefined;
      }
    }
  }

  /**
   * Queue one entry (O(1); never throws, never awaits). An entry whose source does not ship is
   * ignored; a full queue drops its OLDEST record (counted in `dropped`).
   */
  push(entry: LogEntry): void {
    if (this.#stopped || this.#closed) return;
    if (entry === null || typeof entry !== 'object' || !SHIPPED_SOURCES.has(entry.source)) return;
    if (this.#queue.push(entry)) this.#dropped += 1;
    if (this.#queue.length >= this.#maxBatch) this.#kickSoon();
    else this.#armFlush();
  }

  /**
   * The `ObservabilityPoint` contribution's `emit` (bound — the runtime calls it detached):
   * narrows a `LogEvent` and queues it; any other `Event` is ignored; never throws (NFR-005).
   */
  readonly emit = (event: Record<string, unknown>): void => {
    try {
      if (isLogEvent(event)) this.push(logEntryFromEvent(event));
    } catch {
      /* the observe phase is non-gating — a sink failure never breaks the producer. */
    }
  };

  /** The `SpanExporter` seam: flatten a structural trace (one entry per span) and queue each. */
  export(trace: unknown): void {
    try {
      for (const entry of logEntriesFromTrace(trace)) this.push(entry);
    } catch {
      /* an observability write never fails the render path (NFR-005). */
    }
  }

  /**
   * Send everything queued now (a batch waiting out a backoff included) and resolve when the queue
   * is empty — or when Ever One is failing and a backoff took over, or the sink stopped.
   */
  async flush(): Promise<void> {
    this.#clearRetry();
    while (!this.#stopped && this.#hasWork() && !this.#pastExitDeadline()) {
      await this.#run(true);
      if (this.#retryTimer !== undefined) return;
    }
  }

  /** Flush, then stop: later entries are ignored and anything left unsent is counted `failed`. */
  async close(): Promise<void> {
    if (this.#closed) return;
    await this.flush();
    this.#closed = true;
    this.#failed += this.#pending();
    this.#halt();
  }

  /** Counters (a snapshot). */
  stats(): EverOneLogSinkStats {
    return {
      queued: this.#queue.length,
      sent: this.#sent,
      dropped: this.#dropped,
      rejected: this.#rejected,
      failed: this.#failed,
      stopped: this.#stopped,
    };
  }

  #hasWork(): boolean {
    return this.#queue.length > 0 || this.#redo.length > 0;
  }

  /** Records not sent yet: queued, and in batches held back. */
  #pending(): number {
    return this.#queue.length + this.#redo.reduce((n, b) => n + b.records.length, 0);
  }

  #pastExitDeadline(): boolean {
    return this.#exitDeadline !== undefined && Date.now() >= this.#exitDeadline;
  }

  /**
   * The exit flush: one attempt per batch, within the budget. What it could not send is counted
   * `failed` (the process is going); should the process carry on, the sink works as before.
   */
  async #flushForExit(): Promise<void> {
    this.#exitDeadline = Date.now() + this.#exitBudgetMs;
    try {
      await this.flush();
      // A batch that waits (a refusal backoff) or the budget running out ends it: no more tries.
      const left = this.#pending();
      if (left > 0) {
        this.#failed += left;
        this.#queue.clear();
        this.#redo.length = 0;
        this.#warnOnce(
          'exit',
          `[@ever-zero/plugin-logs] the process exited before ${left} log record(s) reached Ever One; they were dropped.`,
        );
      }
    } finally {
      this.#exitDeadline = undefined;
      this.#clearRetry();
    }
  }

  /** Start (or join) the send loop. `all` also sends a partial batch. */
  #run(all: boolean): Promise<void> {
    if (all) this.#sendAll = true;
    this.#loop ??= this.#drain()
      .catch(() => {
        /* #send/#take contain their own failures; nothing escapes into the host. */
      })
      .finally(() => {
        this.#loop = undefined;
        this.#sendAll = false;
        this.#arm();
      });
    return this.#loop;
  }

  async #drain(): Promise<void> {
    for (;;) {
      if (this.#stopped || this.#retryTimer !== undefined || this.#pastExitDeadline()) return;
      const ready =
        this.#redo.length > 0 ||
        this.#queue.length >= this.#maxBatch ||
        (this.#sendAll && this.#queue.length > 0);
      if (!ready) return;
      const batch = this.#redo.pop() ?? this.#take();
      if (batch !== undefined) await this.#send(batch);
    }
  }

  /** After a loop: a full batch goes at once, a partial one waits for the interval. */
  #arm(): void {
    if (this.#stopped || this.#closed || this.#retryTimer !== undefined) return;
    if (this.#redo.length > 0 || this.#queue.length >= this.#maxBatch) this.#kickSoon();
    else if (this.#queue.length > 0) this.#armFlush();
  }

  /** Size flush: run on the next turn (`setImmediate`), never inside the caller's stack. */
  #kickSoon(): void {
    if (this.#kick !== undefined || this.#loop !== undefined) return;
    this.#kick = setImmediate(() => {
      this.#kick = undefined;
      void this.#run(false);
    });
  }

  /** Interval flush: the first record into an idle sink starts the clock. */
  #armFlush(): void {
    if (this.#flushTimer !== undefined || this.#loop !== undefined || this.#retryTimer !== undefined) return;
    this.#flushTimer = unrefTimeout(() => {
      this.#flushTimer = undefined;
      void this.#run(true);
    }, this.#flushMs);
  }

  #clearRetry(): void {
    if (this.#retryTimer !== undefined) clearTimeout(this.#retryTimer);
    this.#retryTimer = undefined;
  }

  /** Mask + project + serialise one entry; `undefined` when it cannot be a valid record. */
  #serialize(entry: LogEntry): string | undefined {
    try {
      const masked = capDegradationDetails(this.#mask(withNormalizedDegradation(entry)));
      const record = toEverOneIngestRecord(masked);
      return record === undefined ? undefined : JSON.stringify(record, wireReplacer);
    } catch {
      return undefined; // e.g. a BigInt somewhere in `replay` — this record alone is dropped
    }
  }

  /** Take up to one batch off the queue, within the record and byte limits. */
  #take(): Batch | undefined {
    const records: string[] = [];
    let bytes = ENVELOPE_BYTES;
    while (records.length < this.#maxBatch) {
      const entry = this.#queue.shift();
      if (entry === undefined) break;
      const json = this.#serialize(entry);
      const size = json === undefined ? 0 : Buffer.byteLength(json, 'utf8') + 1; // + the comma
      if (json === undefined || ENVELOPE_BYTES + size > this.#maxBytes) {
        this.#rejected += 1; // invalid, or too big to ever send — dropped alone
        continue;
      }
      if (bytes + size > this.#maxBytes) {
        this.#queue.unshift(entry); // it opens the next batch
        break;
      }
      records.push(json);
      bytes += size;
    }
    return records.length > 0 ? { records, attempts: 0 } : undefined;
  }

  async #send(batch: Batch): Promise<void> {
    let status: number;
    let retryAfter: string | null | undefined;
    // On exit, no request outlives the exit budget.
    const timeoutMs =
      this.#exitDeadline === undefined
        ? this.#timeoutMs
        : Math.max(1, Math.min(this.#timeoutMs, this.#exitDeadline - Date.now()));
    try {
      const res = await this.#fetch(this.#url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.#token}`, 'Content-Type': 'application/json' },
        body: `{"entries":[${batch.records.join(',')}]}`,
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = res.status;
      retryAfter = res.headers?.get('retry-after');
      try {
        await res.text?.(); // release the connection
      } catch {
        /* the body is not needed */
      }
    } catch {
      this.#retry(batch); // a network error or a timeout
      return;
    }
    if (this.#stopped) return;
    if (status >= 200 && status < 300) {
      this.#sent += batch.records.length;
      this.#refusals = 0;
      this.#warned.delete('refusing'); // a later run of refusals is a new outage: say so again
      return;
    }
    if (status === 401) {
      this.#stop();
      return;
    }
    if (status === 408 || status === 429 || status >= 500) {
      this.#retry(batch, retryAfterMs(retryAfter));
      return;
    }
    this.#refusals += 1;
    if (this.#refusals >= REFUSAL_STREAK_LIMIT) {
      // Ever One refuses everything, not one record: splitting would cost two requests per record.
      this.#rejected += batch.records.length;
      this.#warnOnce(
        'refusing',
        `[@ever-zero/plugin-logs] Ever One refused ${this.#refusals} log batches in a row (last: HTTP ${status}); records are dropped until it accepts one.`,
      );
      this.#wait(this.#refusals - REFUSAL_STREAK_LIMIT + 1);
      return;
    }
    if ((status === 400 || status === 413 || status === 422) && batch.records.length > 1) {
      // Ever One refused the batch as a whole: split it so the bad record is isolated.
      const mid = Math.ceil(batch.records.length / 2);
      this.#redo.push(
        { records: batch.records.slice(mid), attempts: 0 },
        { records: batch.records.slice(0, mid), attempts: 0 },
      );
      return;
    }
    this.#rejected += batch.records.length;
    this.#warnOnce(
      `status-${status}`,
      `[@ever-zero/plugin-logs] Ever One refused ${batch.records.length} log record(s) with HTTP ${status}; they were dropped.`,
    );
  }

  #retry(batch: Batch, afterMs?: number): void {
    batch.attempts += 1;
    if (this.#exitDeadline !== undefined) {
      this.#failed += batch.records.length; // the exit flush tries each batch once
      this.#warnOnce(
        'exit',
        `[@ever-zero/plugin-logs] the process exited before ${batch.records.length} log record(s) reached Ever One; they were dropped.`,
      );
      return;
    }
    if (batch.attempts >= this.#maxAttempts) {
      this.#failed += batch.records.length;
      this.#warnOnce(
        'gave-up',
        `[@ever-zero/plugin-logs] Ever One log ingest kept failing; ${batch.records.length} record(s) were dropped after ${batch.attempts} attempts.`,
      );
      return;
    }
    this.#redo.push(batch);
    this.#wait(batch.attempts, afterMs);
  }

  /** Hold every send for backoff `attempt` (or `afterMs`); the exit flush never waits. */
  #wait(attempt: number, afterMs?: number): void {
    if (this.#exitDeadline !== undefined) return;
    this.#retryTimer = unrefTimeout(() => {
      this.#retryTimer = undefined;
      void this.#run(false);
    }, afterMs ?? Math.max(0, this.#backoff(attempt)));
  }

  /** 401: the token was revoked — stop for good, drop what is queued, say so once. */
  #stop(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#queue.clear();
    this.#redo.length = 0;
    this.#halt();
    this.#warn(
      `[@ever-zero/plugin-logs] Ever One refused the logs token (HTTP 401 — revoked); runtime log shipping is stopped for this process.`,
    );
  }

  /** Cancel every timer and the exit hook. */
  #halt(): void {
    if (this.#flushTimer !== undefined) clearTimeout(this.#flushTimer);
    if (this.#kick !== undefined) clearImmediate(this.#kick);
    this.#flushTimer = undefined;
    this.#kick = undefined;
    this.#clearRetry();
    this.#removeExitHook();
  }

  #removeExitHook(): void {
    if (this.#exitHook !== undefined && typeof process !== 'undefined') process.off('beforeExit', this.#exitHook);
    this.#exitHook = undefined;
  }

  #warnOnce(key: string, message: string): void {
    if (this.#warned.has(key)) return;
    this.#warned.add(key);
    try {
      this.#warn(message);
    } catch {
      /* a broken logger never breaks the sink */
    }
  }
}

/** Is `hostname` loopback (as @ever-zero/ever-one's rule)? */
function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127(?:\.\d{1,3}){3}$/.test(h);
}

/**
 * Is `hostname` a Kubernetes service name (`<service>.<namespace>.svc`, or with the default
 * `.cluster.local` domain)? Ever One's hosting may point a site at the platform's in-cluster
 * service (its `logs_ingest_url`), which traffic reaches without leaving the cluster network.
 */
function isClusterServiceHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return /^[a-z0-9-]+\.[a-z0-9-]+\.svc(?:\.cluster\.local)?$/.test(h);
}

/** The ingest URL when it is usable: https (http only for loopback or a cluster service), no credentials in it. */
function ingestUrl(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.username !== '' || url.password !== '') return undefined;
  if (url.protocol === 'https:') return url.href;
  if (url.protocol === 'http:' && (isLoopbackHostname(url.hostname) || isClusterServiceHostname(url.hostname))) {
    return url.href;
  }
  return undefined;
}

/**
 * Build the sink from the environment Ever One's hosting sets — ONLY when both
 * {@link EVER_LOGS_URL_ENV} and {@link EVER_LOGS_TOKEN_ENV} are non-empty (else `undefined`, and
 * nothing ships). A URL that is not https (loopback and a cluster service name may use http) or a
 * token that cannot be an HTTP header value leaves the sink off with one warning naming the
 * variable, never its value.
 * `drainOnExit` defaults to true here (a server's last records go out before it exits).
 */
export function everOneLogSinkFromEnv(
  env: Readonly<Record<string, string | undefined>> = typeof process !== 'undefined' ? process.env : {},
  options: Omit<EverOneLogSinkOptions, 'url' | 'token'> = {},
): EverOneLogSink | undefined {
  const rawUrl = env[EVER_LOGS_URL_ENV]?.trim() ?? '';
  const token = env[EVER_LOGS_TOKEN_ENV]?.trim() ?? '';
  if (rawUrl.length === 0 || token.length === 0) return undefined;
  const warn = options.warn ?? ((message: string) => console.warn(message));
  const url = ingestUrl(rawUrl);
  if (url === undefined) {
    warn(
      `[@ever-zero/plugin-logs] ${EVER_LOGS_URL_ENV} is not an https URL (only loopback or a cluster service name like logs-api.example.svc may use http); runtime logs are not shipped.`,
    );
    return undefined;
  }
  if (!/^[\x21-\x7e]+$/.test(token)) {
    warn(`[@ever-zero/plugin-logs] ${EVER_LOGS_TOKEN_ENV} is not a valid bearer token; runtime logs are not shipped.`);
    return undefined;
  }
  // The default sender is node:http(s): without Node (and no injected `fetch`) nothing can ship.
  if (options.fetch === undefined && (typeof process === 'undefined' || process.versions?.node === undefined)) {
    return undefined;
  }
  return new EverOneLogSink({ ...options, url, token, drainOnExit: options.drainOnExit ?? true });
}
