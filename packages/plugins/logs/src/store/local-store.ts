/**
 * @ever-zero/plugin-logs — the dependency-free LOCAL log store (050 FR-014/FR-026 shipped default;
 * routed to Governance for retention/ownership — revisable behind the `QueryableSpanExporter`
 * seam without changing the page/CLI).
 *
 * A row-bounded, rolling `ever.output/logs.jsonl` index — the additive sibling of
 * `manifest.json`/the deployments index. It lives under the build output (NEVER committed to the
 * data repo — Principle 1) and is the DEFAULT-ON store when the logs plugin is present and no
 * `observability.exporter` token is set (FR-026), so a fresh `0 ui` → `/logs` shows the project's
 * OWN dev traces with zero config. `observability.exporter: none` stays the explicit opt-out.
 *
 * One object is the store's WRITE + READ side (the `QueryableSpanExporter` widening, FR-014):
 *   - `export(trace)`  — the render path's exporter seam; flattens a structural trace to entries.
 *   - `append(entry)`  — the sink's persist gate; VALIDATES (`isLogEntry` — a malformed entry is
 *                        dropped, never thrown on), MASKS token-shaped values (FR-016, NFR-004),
 *                        bounds rows (drop-OLDEST — the documented back-pressure/retention policy,
 *                        NFR-007), persists the JSONL line, and notifies live subscribers.
 *   - `query`/`querySync` — newest-first, filtered, `[]` for no matches (FR-011/FR-021 —
 *                        cache-first: answers from the persisted index, never a model, NFR-008).
 *   - `subscribe(fn)`  — the live-tail feed the `LogsProvider.tail` rides (append order).
 *
 * Creds-free, network-free, dependency-free (`node:fs` only — OSS-only defaults).
 */

import { capDegradationDetails } from '../log-entry.js';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { filterLogEntries, isLogEntry, withNormalizedDegradation } from '@ever-zero/core';
import type { LogEntry, LogQuery } from '@ever-zero/core';
import { maskLogEntry } from '../log-entry.js';
import { logEntriesFromTrace } from './queryable-exporter.js';
import type { QueryableSpanExporter } from './queryable-exporter.js';

/** The on-disk file name inside the output dir (the FR-026 zero-config location). */
export const LOGS_JSONL_FILE = 'logs.jsonl';

/** The default row bound — retention's shipped default (drop-oldest past this; Governance-gated). */
export const DEFAULT_MAX_ROWS = 2000;

/** Options for {@link LocalJsonlLogStore}. */
export interface LocalLogStoreOptions {
  /** The output directory the JSONL index lives in (conventionally `ever.output/`). */
  readonly dir: string;
  /** Override the file name (default {@link LOGS_JSONL_FILE}). */
  readonly fileName?: string;
  /** Row bound — oldest rows are dropped past this (default {@link DEFAULT_MAX_ROWS}). */
  readonly maxRows?: number;
  /** Clock injection for deterministic exporter timestamps in tests. */
  readonly now?: () => string;
  /** Masking override (default {@link maskLogEntry} — best-effort token masking, FR-016). */
  readonly mask?: (entry: LogEntry) => LogEntry;
}

/**
 * The local JSONL store. See the module header for the seam contract. Synchronous `node:fs` by
 * design: the read side must answer the synchronous 048 dashboard request path (`querySync`), and
 * writes are tiny appended lines (the render path calls `export` off the gate — a failed write is
 * contained and never breaks render, NFR-005).
 */
export class LocalJsonlLogStore implements QueryableSpanExporter {
  readonly #path: string;
  readonly #dir: string;
  readonly #maxRows: number;
  readonly #now: () => string;
  readonly #mask: (entry: LogEntry) => LogEntry;
  readonly #listeners = new Set<(entry: LogEntry) => void>();
  #rows: LogEntry[] | null = null; // lazily loaded from disk on first use

  constructor(options: LocalLogStoreOptions) {
    this.#dir = options.dir;
    this.#path = join(options.dir, options.fileName ?? LOGS_JSONL_FILE);
    this.#maxRows = options.maxRows !== undefined && options.maxRows > 0 ? Math.floor(options.maxRows) : DEFAULT_MAX_ROWS;
    this.#now = options.now ?? (() => new Date().toISOString());
    this.#mask = options.mask ?? maskLogEntry;
  }

  /** The absolute JSONL path (diagnostics + tests). */
  get path(): string {
    return this.#path;
  }

  /** Lazily load + validate the persisted lines (malformed lines are DROPPED, never thrown on). */
  #load(): LogEntry[] {
    if (this.#rows !== null) return this.#rows;
    const rows: LogEntry[] = [];
    try {
      if (existsSync(this.#path)) {
        for (const line of readFileSync(this.#path, 'utf8').split('\n')) {
          const trimmed = line.trim();
          if (trimmed.length === 0) continue;
          try {
            const parsed: unknown = JSON.parse(trimmed);
            if (isLogEntry(parsed)) rows.push(withNormalizedDegradation(parsed));
          } catch {
            /* a malformed JSONL line is dropped (Principle 5 — never act on garbled data). */
          }
        }
      }
    } catch {
      /* an unreadable index degrades to empty — absence never breaks render (NFR-005). */
    }
    this.#rows = rows.length > this.#maxRows ? rows.slice(rows.length - this.#maxRows) : rows;
    return this.#rows;
  }

  /** Persist the current rows (rewrite — used after a trim) or append one line (the common case). */
  #persist(appended: LogEntry | null): void {
    try {
      mkdirSync(this.#dir, { recursive: true });
      if (appended !== null) {
        appendFileSync(this.#path, `${JSON.stringify(appended)}\n`, 'utf8');
      } else {
        const rows = this.#rows ?? [];
        writeFileSync(this.#path, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length > 0 ? '\n' : ''), 'utf8');
      }
    } catch {
      /* a failed persist is contained — the in-memory index still answers; never breaks render. */
    }
  }

  /**
   * Append one entry: validate → mask → bound (drop-OLDEST) → persist → notify tails. A malformed
   * entry is DROPPED (returns false); a throwing subscriber is contained (an observability sink
   * must never fail the producer — NFR-005/NFR-007).
   */
  append(entry: LogEntry): boolean {
    if (!isLogEntry(entry)) return false;
    const rows = this.#load();
    const masked = capDegradationDetails(this.#mask(withNormalizedDegradation(entry)));
    rows.push(masked);
    if (rows.length > this.#maxRows) {
      rows.splice(0, rows.length - this.#maxRows); // drop-oldest (the documented policy)
      this.#persist(null); // rewrite the trimmed index
    } else {
      this.#persist(masked);
    }
    for (const listener of this.#listeners) {
      try {
        listener(masked);
      } catch {
        /* contained — a bad tail consumer never breaks the store. */
      }
    }
    return true;
  }

  /** The exporter seam (FR-014): flatten a structural trace and append each derived entry. */
  export(trace: unknown): void {
    for (const entry of logEntriesFromTrace(trace, this.#now)) this.append(entry);
  }

  /** Newest-first filtered read — the store's SYNCHRONOUS read side (the 048 sync request path). */
  querySync(q: LogQuery = {}): readonly LogEntry[] {
    return filterLogEntries(this.#load(), q);
  }

  /** The `QueryableSpanExporter.query` contract (FR-014): newest-first, `[]` for no matches. */
  query(q: LogQuery = {}): Promise<readonly LogEntry[]> {
    return Promise.resolve(this.querySync(q));
  }

  /** Subscribe to appended entries (the live-tail feed). Returns the unsubscriber (no leak). */
  subscribe(listener: (entry: LogEntry) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** A read-only snapshot of the current rows, in append order (tests/diagnostics). */
  entries(): readonly LogEntry[] {
    return [...this.#load()];
  }
}
