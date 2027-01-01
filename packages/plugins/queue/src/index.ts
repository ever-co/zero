/** 061 · A bounded pull contract shared by web rebakes and agent tasks. */
import { createHash } from "node:crypto";
import type { Untrusted } from "@ever-zero/core";

export interface QueueScope {
  readonly application: string;
  readonly tenant: string;
  readonly principal: string;
  readonly queue: string;
}

export interface QueueGrant {
  readonly scope: QueueScope;
  /** Check live permissions at the trusted host boundary. */
  readonly allow: (scope: QueueScope, action: "publish" | "consume") => boolean | Promise<boolean>;
  readonly maxAttempts?: number;
  readonly retrySeconds?: number;
}

/** References only. Resolve content and named secrets inside the authorized worker. */
export interface QueueJob {
  readonly kind: "task" | "rebake";
  readonly ref: string;
  readonly key: string;
}

export interface Delivery {
  readonly job: Untrusted<QueueJob>;
  readonly operationId: string;
  readonly attempt: number;
}

export type JobHandler = (message: Delivery) => Promise<"ack" | "retry" | "reject">;
export type Failure = "malformed" | "foreign" | "rejected" | "exhausted";
export type Disposition = { status: "ack" | "retry" } | { status: "quarantined"; reason: Failure };
export type Settlement = Disposition["status"] | "duplicate";
export type PollResult = "idle" | Settlement;

export interface JobQueue {
  publish(job: QueueJob): Promise<{ operationId: string }>;
  poll(handle: JobHandler): Promise<PollResult>;
}

/** Carries a scope check without exposing the bound identity on the wire. */
export interface ScopedJobQueue extends JobQueue {
  matchesScope(expected: QueueScope): boolean;
}

export interface Receipt {
  readonly partition: string;
  readonly operationId: string;
  readonly attempt: number;
}

/**
 * Atomically lease once per partition and operation. Busy implies retry. A final receipt
 * implies duplicate. Commit permanent dispositions (including the reason) before returning.
 * Check the lease token on settlement. A journal failure MUST reject, never acknowledge.
 */
export interface DeliveryJournal {
  once(receipt: Receipt, apply: () => Promise<Disposition>): Promise<Settlement>;
}

export interface QueueTransport {
  send(partition: string, operationId: string, body: string): Promise<void>;
  receive(
    partition: string, retrySeconds: number,
    deliver: (body: Uint8Array | string, id: string, attempt: number, storedOperation?: string) => Promise<Settlement>,
  ): Promise<PollResult>;
}

export class QueueError extends Error {
  constructor(readonly code: "configuration" | "permission" | "message" | "lease" | "transport") {
    super(`Queue operation failed (${code}).`);
    this.name = "QueueError";
  }
}

function digest(...parts: string[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function token(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:/-]{1,256}$/.test(value);
}

function jobOf(value: unknown): QueueJob | undefined {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 3 ||
      !Object.hasOwn(value, "key") || !Object.hasOwn(value, "kind") || !Object.hasOwn(value, "ref")) {
    return undefined;
  }
  const { kind, ref, key } = value as Record<string, unknown>;
  return (kind === "rebake" || kind === "task") && token(ref) && token(key)
    ? Object.freeze({ kind, ref, key }) : undefined;
}

function decode(body: Uint8Array | string, partition: string): QueueJob | "malformed" | "foreign" {
  try {
    if (body.length > 4096 || (typeof body === "string" && Buffer.byteLength(body) > 4096)) return "malformed";
    const text = typeof body === "string" ? body : new TextDecoder("utf-8", { fatal: true }).decode(body);
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Object.keys(parsed).length !== 3 ||
        !("v" in parsed) || parsed.v !== 1 || !("partition" in parsed) || !("job" in parsed)) return "malformed";
    if (parsed.partition !== partition) return "foreign";
    return jobOf(parsed.job) ?? "malformed";
  } catch {
    return "malformed";
  }
}

/** Bind only authenticated host configuration. All body fields stay untrusted. */
export function createQueue(
  grant: QueueGrant, transport: QueueTransport, journal: DeliveryJournal,
): ScopedJobQueue {
  const { application, tenant, principal, queue } = grant.scope ?? {};
  const { allow, maxAttempts = 5, retrySeconds = 30 } = grant;
  if (![application, tenant, principal, queue].every(token) || typeof allow !== "function" ||
      !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100 ||
      !Number.isSafeInteger(retrySeconds) || retrySeconds < 1 || retrySeconds > 3600 ||
      typeof journal?.once !== "function") throw new QueueError("configuration");
  const scope = Object.freeze({ application, tenant, principal, queue });
  const partition = digest("queue-v1", application, tenant, principal, queue);
  const operation = (key: string) => digest("operation", partition, key);

  async function authorize(action: "publish" | "consume") {
    if (await allow(scope, action) !== true) throw new QueueError("permission");
  }

  return {
    matchesScope(expected) {
      return application === expected.application && tenant === expected.tenant &&
        principal === expected.principal && queue === expected.queue;
    },
    async publish(input) {
      const job = jobOf(input);
      if (!job) throw new QueueError("message");
      await authorize("publish");
      const operationId = operation(job.key);
      await transport.send(partition, operationId, JSON.stringify({ v: 1, partition, job }));
      return { operationId };
    },
    async poll(handle) {
      if (typeof handle !== "function") throw new QueueError("configuration");
      await authorize("consume");
      return transport.receive(partition, retrySeconds, async (body, id, attempt, storedOperation) => {
        if (!id || !Number.isSafeInteger(attempt) || attempt < 1) throw new QueueError("transport");
        const decoded = decode(body, partition);
        const job = typeof decoded !== "string" && storedOperation !== undefined &&
          operation(decoded.key) !== storedOperation ? "malformed" : decoded;
        const operationId = typeof job === "string" ? digest("poison", partition, id) : operation(job.key);
        return journal.once({ partition, operationId, attempt }, async () => {
          if (typeof job === "string") return { status: "quarantined", reason: job };
          if (attempt > maxAttempts) return { status: "quarantined", reason: "exhausted" };
          await authorize("consume");
          let decision: Awaited<ReturnType<JobHandler>>;
          try {
            // Add the core phantom brand at the transport boundary. No runtime trust is conferred.
            decision = await handle({ job: job as Untrusted<QueueJob>, operationId, attempt });
          } catch {
            decision = "retry";
          }
          if (decision === "ack") return { status: "ack" };
          if (decision === "reject") return { status: "quarantined", reason: "rejected" };
          if (attempt >= maxAttempts) return { status: "quarantined", reason: "exhausted" };
          return { status: "retry" };
        });
      });
    },
  };
}
