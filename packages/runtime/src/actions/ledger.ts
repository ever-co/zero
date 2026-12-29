/**
 * Server action receipts (§10, spec 058 FR-004). An explicit, bounded single-process adapter.
 * A shared durable host must supply its own atomic store and business transaction.
 */
export interface ActionRecord {
  readonly status: number;
  readonly body: string;
  /** True until the host has invalidated every affected view. */
  readonly invalidate: boolean;
}

export interface ActionOperation {
  /** A collision-free tuple of endpoint, action, tenant, principal and idempotency key. */
  readonly scope: string;
  readonly fingerprint: string;
  /** Called at most once in the retention window. */
  readonly mutate: () => Promise<ActionRecord>;
  /** Must be safe to repeat after a failed attempt. */
  readonly invalidate: () => Promise<void>;
}

export interface ActionLedger {
  run(operation: ActionOperation): Promise<ActionRecord>;
}

export function failure(status: number, error: string): ActionRecord {
  return { status, body: JSON.stringify({ error }), invalidate: false };
}

interface Entry {
  fingerprint: string;
  record?: ActionRecord;
  pending?: Promise<ActionRecord>;
  expires: number;
}

/**
 * The admission lock is taken synchronously, before the first await. Never evict a live entry to
 * make room. A failed invalidation retains the completed command so a retry only invalidates.
 */
export function createMemoryActionLedger(
  { maxEntries = 256, retentionMs = 900_000 }: { maxEntries?: number; retentionMs?: number } = {},
): ActionLedger {
  if (![maxEntries, retentionMs].every((n) => Number.isSafeInteger(n) && n > 0)) {
    throw new RangeError("Action receipt limits must be positive integers");
  }
  const entries = new Map<string, Entry>();

  async function settle(entry: Entry, operation: ActionOperation): Promise<ActionRecord> {
    try {
      if (!entry.record) {
        try {
          entry.record = await operation.mutate();
        } catch {
          entry.record = { ...failure(500, "mutation-indeterminate"), invalidate: true };
        }
      }
      if (entry.record.invalidate) {
        try {
          await operation.invalidate();
        } catch {
          return failure(503, "invalidation-pending");
        }
        entry.record = { ...entry.record, invalidate: false };
      }
      return entry.record;
    } finally {
      entry.pending = undefined;
      entry.expires = Date.now() + retentionMs;
    }
  }

  return {
    async run(operation) {
      const now = Date.now();
      for (const [scope, entry] of entries) {
        if (!entry.pending && !entry.record?.invalidate && entry.expires <= now) entries.delete(scope);
      }
      let entry = entries.get(operation.scope);
      if (entry) {
        if (entry.fingerprint !== operation.fingerprint) return failure(409, "idempotency-conflict");
        if (entry.pending) return entry.pending;
        if (entry.record && !entry.record.invalidate) return entry.record;
      } else {
        if (entries.size >= maxEntries) return failure(503, "receipt-capacity");
        entry = { fingerprint: operation.fingerprint, expires: Infinity };
        entries.set(operation.scope, entry);
      }
      const selected = entry;
      selected.pending = Promise.resolve().then(() => settle(selected, operation));
      return selected.pending;
    },
  };
}
