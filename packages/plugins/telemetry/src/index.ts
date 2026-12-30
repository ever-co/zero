/** 071 FR-001–002. Optional adapter for the host telemetry and session span interfaces. */
const operations = [
  "stage.ingress", "stage.resolve", "stage.ground", "stage.generate", "stage.validate", "stage.project",
  "stage.persist", "stage.cache", "cache.lookup", "cache.write", "runtime.active", "runtime.boot",
  "runtime.request", "runtime.teardown", "conversation.send", "conversation.sendFiles", "conversation.respond",
  "conversation.withdraw", "conversation.cancel", "conversation.inspect", "conversation.progress",
  "conversation.recover", "conversation.clear", "conversation.compact", "conversation.prewarm",
] as const;
const outcomes = ["ok", "completed", "cancelled", "failed", "awaiting-input", "unknown", "missing", "error"] as const;
const latencies = ["under_100ms", "100ms_to_1s", "1s_to_10s", "at_least_10s"] as const;
export type Operation = typeof operations[number];
export type Outcome = typeof outcomes[number];
export interface Observation {
  readonly operation: Operation;
  readonly outcome: Outcome;
  readonly latency: typeof latencies[number];
}
export type Writer = (event: Observation) => void | Promise<void>;
export type Trace = (operation: Operation) => (event: Observation) => void;
export interface Measurements {
  readonly write?: Writer;
  readonly trace?: Trace;
  /** In-flight submissions. Drop new events instead of growing a backlog. */
  readonly capacity?: number;
}

/** Rebuild records at transport boundaries, including after a worker handoff. */
export function observation({operation, outcome, latency}: Observation): Observation {
  if (!operations.includes(operation) || !outcomes.includes(outcome) || !latencies.includes(latency))
    throw new TypeError("Invalid observation");
  return Object.freeze({ operation, outcome, latency });
}

export function measure(operation: Operation, outcome: Outcome, ms: number) {
  if (!Number.isFinite(ms) || ms < 0) throw new RangeError("Invalid elapsed time");
  return observation({ operation, outcome,
    latency: ms < 100 ? "under_100ms" : ms < 1000 ? "100ms_to_1s" : ms < 10000 ? "1s_to_10s" : "at_least_10s" });
}

function known(name: string): Operation | undefined {
  return operations.find(value => name === value);
}

export function createTelemetry({ write, trace, capacity = 32 }: Measurements = {}) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 1024) throw new RangeError("Invalid capacity");
  const pending = new Set<Promise<void>>();
  let dropped = 0;
  let failed = 0;
  function submit(event: Observation) {
    if (!write) return;
    if (pending.size >= capacity) { dropped++; return; }
    const job = Promise.resolve().then(() => write(event)).catch(() => { failed++; }).finally(() => pending.delete(job));
    pending.add(job);
  }
  function startSpan(name: string, attributes?: Record<string, unknown>) {
    const operation = known(name);
    let status: Outcome = "ok";
    let ended = false;
    let close: ReturnType<Trace> | undefined;
    const began = performance.now();
    function setAttribute(key: string, value: unknown) {
      if (!ended && key === "outcome" && status !== "error")
        status = outcomes.find(allowed => allowed === value) ?? "unknown";
    }
    if (operation) {
      try {
        if (attributes && Object.hasOwn(attributes,"outcome")) setAttribute("outcome", attributes.outcome);
        close = trace?.(operation);
      } catch { failed++; }
    }
    return {
      setAttribute,
      recordException(_error: unknown) { if (!ended) status = "error"; },
      end() {
        if (ended || !operation) return;
        ended = true;
        const event = measure(operation, status, performance.now() - began);
        try { close?.(event); } catch { failed++; }
        submit(event);
      },
    };
  }
  const stats = () => ({ pending: pending.size, dropped, failed });
  return {
    startSpan,
    emit(name: string, attributes?: Record<string, unknown>) {
      startSpan(name, attributes).end();
    },
    stats,
    /** Wait for currently admitted work. Expiration never replays or re-admits a pending write. */
    async flush(timeoutMs = 1000) {
      if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) throw new RangeError("Invalid deadline");
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([Promise.all([...pending]), new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
      } finally { clearTimeout(timer); }
      return stats();
    },
  };
}
