/**
 * @ever-zero/source-core — operations advertisement + explicit refusal (FR-011).
 *
 * A DataSource advertises exactly the operations it supports; the runtime calls ONLY advertised ops
 * (FR-011). A non-advertised op is refused EXPLICITLY (a typed rejection), never a silent no-op
 * (FR-024, matching `GitHubDataSource`). Adapters build their `operations` set with `advertise()` and
 * implement the three optional methods, delegating the not-supported ones to `refuse()`.
 */

import type { DataSourceOperation, ImportResult, QueryResult } from './contract.js';

/** Build the immutable operations set an adapter advertises (FR-011). */
export function advertise(...ops: readonly DataSourceOperation[]): ReadonlySet<DataSourceOperation> {
  return new Set<DataSourceOperation>(ops);
}

/** Error thrown when a caller invokes an operation a source does not advertise. */
export class UnsupportedOperationError extends Error {
  readonly source: string;
  readonly operation: DataSourceOperation;
  constructor(source: string, operation: DataSourceOperation) {
    super(`DataSource '${source}' does not advertise operation '${operation}'`);
    this.name = 'UnsupportedOperationError';
    this.source = source;
    this.operation = operation;
  }
}

/**
 * Refuse a non-advertised operation EXPLICITLY (never a silent no-op). Returns a rejected Promise
 * typed as whichever result the stubbed method would return, so an adapter can wire it as the body of
 * an `import?`/`subscribe?`/`query?` it does not support (contract totality).
 */
export function refuse(source: string, operation: 'query'): Promise<QueryResult>;
export function refuse(source: string, operation: 'import' | 'subscribe'): Promise<ImportResult>;
export function refuse(source: string, operation: DataSourceOperation): Promise<never> {
  return Promise.reject(new UnsupportedOperationError(source, operation));
}

/** Whether `op` is in the advertised set — callers SHOULD check before invoking (FR-011). */
export function supports(
  operations: ReadonlySet<DataSourceOperation>,
  op: DataSourceOperation,
): boolean {
  return operations.has(op);
}
