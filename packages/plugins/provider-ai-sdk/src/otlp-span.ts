/**
 * @ever-zero/provider-ai-sdk · otlp-span.ts — the `agent.generate` span exported as OTLP/JSON when no
 * host wired a tracer and the environment names a collector.
 *
 * A hosted console (Ever One, its spec 007 decision 9) gives the `0` process
 * `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` and meters each `agent.generate` span's `cost.usd` it receives
 * as AI at cost (Ever One parity R110). No host passes the Agent a `startSpan`, so before this the
 * span went to the no-op sink and console AI spend was never metered. Now, with no host opener:
 *
 *   - `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` (used as is) or `OTEL_EXPORTER_OTLP_ENDPOINT` (plus
 *     `/v1/traces`) names the collector: `http(s)` only, and no credentials in the URL;
 *   - off with `OTEL_SDK_DISABLED=true`, an `OTEL_TRACES_EXPORTER` that does not name `otlp`, or the
 *     `grpc` protocol (JSON over HTTP is what is spoken here; any HTTP protocol is served JSON, which
 *     Ever One reads). A collector named but switched off is warned about once.
 *     `OTEL_EXPORTER_OTLP_HEADERS` (or the traces one) is sent as given;
 *   - each finished span is queued and POSTed as an `ExportTraceServiceRequest` (OTLP/JSON),
 *     batched, off the request path. Every timer is `unref`'d, the queue is bounded (oldest
 *     dropped), and a `5xx`/`429`/network failure is retried a few times with backoff;
 *   - on exit (`beforeExit`, once) what is queued gets ONE attempt within a short budget: a dead
 *     collector holds an exiting process for at most a send already in flight (its request timeout)
 *     plus that budget.
 *
 * Ever One's endpoint needs no headers (it carries its own write-only token). No OpenTelemetry
 * dependency is taken: OTLP/JSON is a stable, documented wire format. Requests go through
 * `node:http(s)`, whose abort also ends a connection still being made (`fetch` let an unreachable
 * collector hold an exiting process for its own connect timeout).
 */

import type { AgentGenerateContext, AgentGenerateEvent, SpanSink } from "./trace.js";

/** The `startSpan` opener the Agent accepts. */
export type AgentSpanOpener = (name: "agent.generate", context: AgentGenerateContext) => SpanSink;

/** The narrow `fetch` the exporter calls (the global `fetch` fits; tests inject a fake). */
export type OtlpFetch = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ status: number; text?(): Promise<string> }>;

/** Options for {@link OtlpSpanExporter}. Everything but `url` has a default. */
export interface OtlpSpanExporterOptions {
  /** The collector's traces endpoint. */
  readonly url: string;
  /** `service.name` on the resource (default `OTEL_SERVICE_NAME`, else `ever-zero`). */
  readonly serviceName?: string;
  readonly fetch?: OtlpFetch;
  /** How long a partial batch waits (default 1 s). */
  readonly flushIntervalMs?: number;
  /** Spans per request (default 100). */
  readonly maxBatch?: number;
  /** Queue bound; the oldest span is dropped past it (default 2 000). */
  readonly maxQueue?: number;
  /** Attempts per batch on a retryable failure (default 3). */
  readonly maxAttempts?: number;
  /** Delay before retry `attempt` (1-based; default 1 s, 2 s, 4 s … capped at 10 s). */
  readonly backoff?: (attempt: number) => number;
  /** Per-request timeout (default 5 s). */
  readonly requestTimeoutMs?: number;
  /** Send what is queued on `beforeExit`, once (default true). */
  readonly drainOnExit?: boolean;
  /** The exit flush's budget (default 3 s). */
  readonly exitBudgetMs?: number;
  /** Where the exporter's one-line warnings go (default `console.warn`). */
  readonly warn?: (message: string) => void;
  /** Extra request headers (`OTEL_EXPORTER_OTLP_HEADERS`). */
  readonly headers?: Readonly<Record<string, string>>;
}

/** An OTLP/JSON `AnyValue`. */
type AnyValue = { stringValue: string } | { boolValue: boolean } | { intValue: string } | { doubleValue: number };

/** One OTLP/JSON key-value. */
interface KeyValue {
  readonly key: string;
  readonly value: AnyValue;
}

/** One finished span, as OTLP/JSON. */
interface OtlpSpan {
  readonly traceId: string;
  readonly spanId: string;
  readonly name: string;
  readonly kind: 1;
  readonly startTimeUnixNano: string;
  readonly endTimeUnixNano: string;
  readonly attributes: KeyValue[];
  readonly events: Array<{ timeUnixNano: string; name: string; attributes: KeyValue[] }>;
  readonly status: { code: 1 } | { code: 2; message: string };
}

const SCOPE = "@ever-zero/provider-ai-sdk";

/** The longest error message a span carries (provider error text can be long). */
const MAX_STATUS_MESSAGE = 256;

/** `process`, where the runtime has one (an edge runtime may not). */
function nodeProcess(): NodeJS.Process | undefined {
  return typeof process !== "undefined" ? process : undefined;
}

/**
 * POST through `node:http(s)`: its abort ends the request whatever its stage, a connection still
 * being made included, so an unreachable collector costs at most the request timeout. Loaded only
 * when a span is exported, so a runtime without it never loads it.
 */
const nodePost: OtlpFetch = async (url, init) => {
  const target = new URL(url);
  const { request } = target.protocol === "https:" ? await import("node:https") : await import("node:http");
  return new Promise((resolve, reject) => {
    const req = request(
      target,
      {
        method: init.method,
        headers: { ...init.headers, "Content-Length": String(Buffer.byteLength(init.body)) },
        ...(init.signal ? { signal: init.signal } : {}),
      },
      (res) => {
        res.resume(); // the body is not needed
        res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(init.body);
  });
};

function anyValue(value: unknown): AnyValue | undefined {
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  }
  return undefined;
}

function keyValues(attrs: Readonly<Record<string, unknown>>): KeyValue[] {
  return Object.entries(attrs).flatMap(([key, v]) => {
    const value = anyValue(v);
    return value === undefined ? [] : [{ key, value }];
  });
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Now, in Unix nanoseconds (a decimal string: OTLP/JSON's fixed64). */
function nowNanos(): string {
  return (BigInt(Date.now()) * 1_000_000n).toString();
}

function clampInt(value: number | undefined, min: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.floor(value));
}

function unrefTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
  const timer = setTimeout(fn, ms);
  (timer as { unref?: () => void }).unref?.();
  return timer;
}

/** A batch of spans, as sent, with its attempts. */
interface Batch {
  readonly spans: OtlpSpan[];
  attempts: number;
}

/**
 * Queues finished spans and POSTs them to the collector as OTLP/JSON. `push` never throws or
 * awaits; failures are counted and warned about once, never thrown into the Agent.
 */
export class OtlpSpanExporter {
  readonly #url: string;
  readonly #service: string;
  readonly #fetch: OtlpFetch;
  readonly #flushMs: number;
  readonly #maxBatch: number;
  readonly #maxQueue: number;
  readonly #maxAttempts: number;
  readonly #backoff: (attempt: number) => number;
  readonly #timeoutMs: number;
  readonly #exitBudgetMs: number;
  readonly #warn: (message: string) => void;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #queue: OtlpSpan[] = [];
  readonly #warned = new Set<string>();
  #retry: Batch | undefined;
  /** A partial batch waiting for the interval. */
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  /** A failed batch waiting out its backoff. */
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #sending: Promise<void> | undefined;
  #exitHook: (() => void) | undefined;
  #exitDeadline: number | undefined;
  #sent = 0;
  #dropped = 0;
  #failed = 0;

  constructor(options: OtlpSpanExporterOptions) {
    this.#url = options.url;
    this.#service = options.serviceName ?? "ever-zero";
    this.#fetch = options.fetch ?? nodePost;
    this.#headers = options.headers ?? {};
    this.#flushMs = clampInt(options.flushIntervalMs, 0, 1_000);
    this.#maxBatch = clampInt(options.maxBatch, 1, 100);
    this.#maxQueue = clampInt(options.maxQueue, 1, 2_000);
    this.#maxAttempts = clampInt(options.maxAttempts, 1, 3);
    this.#backoff = options.backoff ?? ((attempt) => Math.min(10_000, 1_000 * 2 ** (attempt - 1)));
    this.#timeoutMs = clampInt(options.requestTimeoutMs, 1, 5_000);
    this.#exitBudgetMs = clampInt(options.exitBudgetMs, 1, 3_000);
    this.#warn = options.warn ?? ((message) => console.warn(message));
    const proc = nodeProcess();
    if ((options.drainOnExit ?? true) && typeof proc?.on === "function") {
      // Once: `beforeExit` comes again after every request, so a hook left in place would resend.
      this.#exitHook = () => {
        if (this.#exitHook !== undefined) proc.off("beforeExit", this.#exitHook);
        this.#exitHook = undefined;
        void this.#flushForExit();
      };
      proc.on("beforeExit", this.#exitHook);
    }
  }

  /** Queue one finished span (O(1) amortized; never throws). */
  push(span: OtlpSpan): void {
    this.#queue.push(span);
    if (this.#queue.length > this.#maxQueue) {
      this.#queue.shift();
      this.#dropped += 1;
    }
    // A full batch goes at once, unless a failing collector's backoff is running.
    if (this.#queue.length >= this.#maxBatch && this.#retryTimer === undefined) void this.flush();
    else this.#arm();
  }

  /**
   * Send everything queued now (a batch waiting out a backoff included); resolves when the queue is
   * empty, or when a failing collector's backoff took over again.
   */
  async flush(): Promise<void> {
    this.#clearTimers();
    for (;;) {
      if (this.#sending !== undefined) {
        await this.#sending;
        continue;
      }
      if (this.#retryTimer !== undefined) return;
      if (this.#exitDeadline !== undefined && Date.now() >= this.#exitDeadline) return;
      const batch =
        this.#retry ?? (this.#queue.length > 0 ? { spans: this.#queue.splice(0, this.#maxBatch), attempts: 0 } : undefined);
      if (batch === undefined) return;
      this.#retry = undefined;
      this.#sending = this.#send(batch).finally(() => {
        this.#sending = undefined;
      });
    }
  }

  #clearTimers(): void {
    if (this.#flushTimer !== undefined) clearTimeout(this.#flushTimer);
    if (this.#retryTimer !== undefined) clearTimeout(this.#retryTimer);
    this.#flushTimer = undefined;
    this.#retryTimer = undefined;
  }

  /** Counters (a snapshot). */
  stats(): { queued: number; sent: number; dropped: number; failed: number } {
    return { queued: this.#queue.length, sent: this.#sent, dropped: this.#dropped, failed: this.#failed };
  }

  #arm(): void {
    if (this.#flushTimer !== undefined || this.#retryTimer !== undefined) return;
    this.#flushTimer = unrefTimeout(() => {
      this.#flushTimer = undefined;
      void this.flush();
    }, this.#flushMs);
  }

  async #send(batch: Batch): Promise<void> {
    const body = JSON.stringify({
      resourceSpans: [
        {
          resource: { attributes: keyValues({ "service.name": this.#service }) },
          scopeSpans: [{ scope: { name: SCOPE }, spans: batch.spans }],
        },
      ],
    });
    const timeout =
      this.#exitDeadline === undefined
        ? this.#timeoutMs
        : Math.max(1, Math.min(this.#timeoutMs, this.#exitDeadline - Date.now()));
    let status: number;
    try {
      const res = await this.#fetch(this.#url, {
        method: "POST",
        headers: { ...this.#headers, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(timeout),
      });
      status = res.status;
      try {
        await res.text?.();
      } catch {
        /* the body is not needed */
      }
    } catch {
      this.#retryLater(batch);
      return;
    }
    if (status >= 200 && status < 300) {
      this.#sent += batch.spans.length;
      return;
    }
    if (status === 429 || status >= 500) {
      this.#retryLater(batch);
      return;
    }
    this.#failed += batch.spans.length;
    this.#warnOnce(`status-${status}`, `[@ever-zero/provider-ai-sdk] the OTLP collector refused ${batch.spans.length} span(s) with HTTP ${status}.`);
  }

  #retryLater(batch: Batch): void {
    batch.attempts += 1;
    if (batch.attempts >= this.#maxAttempts || this.#exitDeadline !== undefined) {
      this.#failed += batch.spans.length;
      this.#warnOnce("gave-up", `[@ever-zero/provider-ai-sdk] the OTLP collector kept failing; ${batch.spans.length} span(s) were dropped.`);
      return;
    }
    this.#retry = batch;
    this.#clearTimers();
    this.#retryTimer = unrefTimeout(() => {
      this.#retryTimer = undefined;
      void this.flush();
    }, Math.max(0, this.#backoff(batch.attempts)));
  }

  /** The exit flush: one attempt per batch, within the budget; what is left is counted failed. */
  async #flushForExit(): Promise<void> {
    this.#exitDeadline = Date.now() + this.#exitBudgetMs;
    try {
      await this.flush();
      const left = this.#queue.length + (this.#retry?.spans.length ?? 0);
      if (left > 0) {
        this.#failed += left;
        this.#queue.length = 0;
        this.#retry = undefined;
      }
    } finally {
      this.#exitDeadline = undefined;
    }
  }

  #warnOnce(key: string, message: string): void {
    if (this.#warned.has(key)) return;
    this.#warned.add(key);
    try {
      this.#warn(message);
    } catch {
      /* a broken logger never breaks the exporter */
    }
  }
}

/** A span that records what the Agent reports, then hands itself to `exporter` when it ends. */
export function otlpSpan(name: string, exporter: Pick<OtlpSpanExporter, "push">): SpanSink {
  const start = nowNanos();
  const traceId = randomHex(16);
  const spanId = randomHex(8);
  const attrs: Record<string, unknown> = {};
  const events: OtlpSpan["events"] = [];
  let error: { code: string; message: string } | undefined;
  let ended = false;
  return {
    setAttributes(a) {
      Object.assign(attrs, a);
    },
    addEvent(e: AgentGenerateEvent) {
      const { name: eventName, ...rest } = e;
      events.push({ timeUnixNano: nowNanos(), name: eventName, attributes: keyValues(rest) });
    },
    recordError(code, message) {
      error = { code, message };
    },
    end() {
      if (ended) return;
      ended = true;
      exporter.push({
        traceId,
        spanId,
        name,
        kind: 1,
        startTimeUnixNano: start,
        endTimeUnixNano: nowNanos(),
        attributes: keyValues(error === undefined ? attrs : { ...attrs, "error.type": error.code }),
        events,
        status: error === undefined ? { code: 1 } : { code: 2, message: error.message.slice(0, MAX_STATUS_MESSAGE) },
      });
    },
  };
}

/**
 * Where the environment sends traces: `{ url }`, `{ off }` (a collector is named but the
 * environment switches it off, or its URL is unusable: the reason, without the URL, which may carry
 * a token), or `undefined` when no collector is named.
 */
export function otlpTracesTarget(
  env: Readonly<Record<string, string | undefined>>,
): { url: string } | { off: string; quiet?: boolean } | undefined {
  const signal = env["OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"]?.trim();
  const base = env["OTEL_EXPORTER_OTLP_ENDPOINT"]?.trim();
  const raw = signal ? signal : base ? `${base.replace(/\/+$/, "")}/v1/traces` : undefined;
  if (raw === undefined) return undefined;
  if (env["OTEL_SDK_DISABLED"]?.trim().toLowerCase() === "true") return { off: "OTEL_SDK_DISABLED=true", quiet: true };
  const exporters = env["OTEL_TRACES_EXPORTER"]?.trim().toLowerCase();
  if (exporters && !exporters.split(",").some((e) => e.trim() === "otlp")) {
    return { off: `OTEL_TRACES_EXPORTER=${exporters}`, quiet: exporters === "none" };
  }
  // The traces protocol, else the general one, but only for the general endpoint: a traces endpoint
  // set on its own (as Ever One sets it) is not switched off by a project's general setting.
  const tracesProtocol = env["OTEL_EXPORTER_OTLP_TRACES_PROTOCOL"]?.trim().toLowerCase();
  const protocol = tracesProtocol || (signal ? undefined : env["OTEL_EXPORTER_OTLP_PROTOCOL"]?.trim().toLowerCase());
  if (protocol === "grpc") return { off: "the grpc protocol (only JSON over HTTP is spoken here)" };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { off: "the endpoint is not a URL" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { off: "the endpoint is not http(s)" };
  if (url.username !== "" || url.password !== "") return { off: "the endpoint carries credentials" };
  return { url: url.href };
}

/** The collector's traces URL the environment names, or `undefined` (off, unset or unusable). */
export function otlpTracesUrl(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const target = otlpTracesTarget(env);
  return target !== undefined && "url" in target ? target.url : undefined;
}

/** `OTEL_EXPORTER_OTLP_(TRACES_)HEADERS`: `key=value` pairs, comma-separated, values URL-encoded. */
export function otlpHeaders(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const raw = env["OTEL_EXPORTER_OTLP_TRACES_HEADERS"]?.trim() || env["OTEL_EXPORTER_OTLP_HEADERS"]?.trim() || "";
  const headers: Record<string, string> = {};
  for (const pair of raw.split(",")) {
    const at = pair.indexOf("=");
    if (at <= 0) continue;
    const key = pair.slice(0, at).trim();
    let value = pair.slice(at + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      /* kept as given */
    }
    // A token key and a value Node will send (no CR/LF, no character past Latin-1).
    if (/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) && /^[\t\x20-\x7e\x80-\xff]*$/.test(value)) headers[key] = value;
  }
  return headers;
}

/**
 * The `agent.generate` opener the environment asks for: an OTLP/JSON exporter when it names a
 * collector, else `undefined` (the Agent then uses its no-op sink).
 */
export function agentSpanOpenerFromEnv(
  env: Readonly<Record<string, string | undefined>> = nodeProcess()?.env ?? {},
  options: Omit<OtlpSpanExporterOptions, "url"> = {},
): AgentSpanOpener | undefined {
  const target = otlpTracesTarget(env);
  if (target === undefined) return undefined;
  if ("off" in target) {
    // A collector was named (a hosted console meters AI cost from it): say why nothing goes there,
    // unless tracing was switched off on purpose.
    if (target.quiet !== true) {
      (options.warn ?? ((m: string) => console.warn(m)))(
        `[@ever-zero/provider-ai-sdk] an OTLP traces collector is named but agent spans are not exported: ${target.off}.`,
      );
    }
    return undefined;
  }
  const url = target.url;
  if (options.fetch === undefined && nodeProcess()?.versions?.node === undefined) return undefined;
  const serviceName = options.serviceName ?? env["OTEL_SERVICE_NAME"]?.trim();
  const headers = options.headers ?? otlpHeaders(env);
  const exporter = new OtlpSpanExporter({ ...options, url, headers, ...(serviceName ? { serviceName } : {}) });
  return (name) => otlpSpan(name, exporter);
}

let processOpener: { opener: AgentSpanOpener | undefined } | undefined;

/** The process-wide default opener, read from `process.env` once (one exporter per process). */
export function defaultAgentSpanOpener(): AgentSpanOpener | undefined {
  processOpener ??= { opener: agentSpanOpenerFromEnv() };
  return processOpener.opener;
}

/** Forget the process-wide opener, so the next call reads the environment again (tests). */
export function resetDefaultAgentSpanOpener(): void {
  processOpener = undefined;
}
