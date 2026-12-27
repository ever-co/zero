/**
 * @ever-zero/plugin-logs — the `LogsProvider` over the local store (050 FR-011/FR-012/FR-020/FR-021;
 * NFR-007/NFR-008). Resolved ONCE at boot under `LogsProviderRef = 'ever.logs'` (@ever-zero/plugin);
 * the request path never re-resolves it (Principle 9).
 *
 * `query` is the CACHE-FIRST one-shot drain (newest-first, `[]` for no matches — it reads the
 * persisted store and never touches a model, Principle 4). `tail` is the live async-iterable:
 * matching entries in APPEND order, fed by the store's subscription. BACK-PRESSURE (NFR-007,
 * documented): a slow consumer's pending entries buffer up to `tailBufferSize` and then DROP THE
 * OLDEST (mirroring the relay scrollback's byte-bounded policy) — the buffer never grows
 * unbounded and the producer is never blocked. The subscription ends CLEANLY when the consumer
 * stops iterating (`break`/`return`) — no leak.
 *
 * The provider also carries the ADDITIVE `querySync` facet the 048 synchronous dashboard request
 * path reads (see @ever-zero/plugin-ui `SyncQueryableLogsProvider`) — a superset, never a narrowing.
 */

import { matchesLogQuery } from '@ever-zero/core';
import type { LogEntry, LogQuery, LogsProvider } from '@ever-zero/core';
import type { LocalJsonlLogStore } from './store/local-store.js';

/** The default pending-entry bound for one tail consumer (drop-oldest past this — NFR-007). */
export const DEFAULT_TAIL_BUFFER = 1000;

/** Options for {@link createLogsProvider}. */
export interface CreateLogsProviderOptions {
  /** Per-consumer tail buffer bound (default {@link DEFAULT_TAIL_BUFFER}); oldest drop first. */
  readonly tailBufferSize?: number;
}

/** The shipped provider shape: the 050 `LogsProvider` + the additive sync facet (048 sync path). */
export interface LocalLogsProvider extends LogsProvider {
  querySync(q: LogQuery): readonly LogEntry[];
}

/**
 * Build the read-first provider over the local store. The store is the single source of truth —
 * the provider adds NO state beyond each live tail's bounded pending queue.
 */
export function createLogsProvider(
  store: LocalJsonlLogStore,
  options: CreateLogsProviderOptions = {},
): LocalLogsProvider {
  const bufferSize =
    options.tailBufferSize !== undefined && options.tailBufferSize > 0
      ? Math.floor(options.tailBufferSize)
      : DEFAULT_TAIL_BUFFER;

  return {
    query(q: LogQuery): Promise<readonly LogEntry[]> {
      return store.query(q);
    },

    querySync(q: LogQuery): readonly LogEntry[] {
      return store.querySync(q);
    },

    tail(q: LogQuery): AsyncIterable<LogEntry> {
      return {
        [Symbol.asyncIterator](): AsyncIterator<LogEntry> {
          // The matching BACKLOG first (append order — oldest first), then live entries.
          const pending: LogEntry[] = store
            .entries()
            .filter((e) => matchesLogQuery(e, q));
          let wake: (() => void) | null = null;
          let done = false;

          const unsubscribe = store.subscribe((entry) => {
            if (done || !matchesLogQuery(entry, q)) return;
            pending.push(entry);
            if (pending.length > bufferSize) pending.splice(0, pending.length - bufferSize); // drop-oldest
            wake?.();
          });

          const finish = (): void => {
            if (!done) {
              done = true;
              unsubscribe();
              wake?.();
            }
          };

          return {
            async next(): Promise<IteratorResult<LogEntry>> {
              for (;;) {
                if (done) return { done: true, value: undefined };
                const entry = pending.shift();
                if (entry !== undefined) return { done: false, value: entry };
                await new Promise<void>((resolve) => {
                  wake = resolve;
                });
                wake = null;
              }
            },
            // A consumer `break`/`return` lands here — the subscription ends CLEANLY (NFR-007).
            async return(): Promise<IteratorResult<LogEntry>> {
              finish();
              return { done: true, value: undefined };
            },
            async throw(err?: unknown): Promise<IteratorResult<LogEntry>> {
              finish();
              return Promise.reject(err instanceof Error ? err : new Error(String(err)));
            },
          };
        },
      };
    },
  };
}
