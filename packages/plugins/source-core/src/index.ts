/**
 * @ever-zero/source-core — the shared DataSource base + importer for the source layer (spec 008).
 *
 * This package is the home the five first-party `source-*` adapters (postgres / contentful / keystatic
 * / s3 / typesense) build on. It provides:
 *   - the vendored DataSource TYPE CONTRACT (`./contract`) — query / import / subscribe (FR-011)
 *   - operations advertisement + explicit refusal (`./capability`, FR-011/FR-024)
 *   - by-reference credential resolution (`./auth`, FR-020)
 *   - the facts-only importer (`./importer`) + asset placement (`./assets`) — Markdown+front-matter /
 *     YAML / JSON, `[[links]]`, fetch-vs-object-store assets, the no-code guard (FR-013/FR-014, P1)
 *   - `Untrusted<>` branding helpers so every external row is branded before grounding (FR-031, P5)
 *
 * It depends on `@ever-zero/core` (Untrusted) + `@ever-zero/plugin` (token, types) ONLY — no vendor SDK lives
 * here; each `source-*` package carries its own (NFR-001, Principle 8).
 */

import { brandUntrusted, type Untrusted } from '@ever-zero/core';

import type { Provenance } from './contract.js';

// ─────────────────────────────── the type contract ───────────────────────────────
export type {
  DataSource,
  DataSourceFactory,
  DataSourceOperation,
  ImportOptions,
  ImportResult,
  ImportedFile,
  Provenance,
  QueryRequest,
  QueryResult,
  UpstreamEvent,
} from './contract.js';

// ─────────────────────────────── capability + auth ───────────────────────────────
export { advertise, refuse, supports, UnsupportedOperationError } from './capability.js';
export {
  MissingSecretError,
  optionalSecret,
  requireSecret,
  type SecretResolver,
} from './auth.js';

// ─────────────────────────────── the importer + assets ───────────────────────────────
export {
  assertFactPath,
  CodeFileRejectedError,
  commitImport,
  planImport,
  toImportResult,
  type CommitFile,
  type CommitInput,
  type CommitPort,
  type CommitResult,
  type FieldValue,
  type ImportInput,
  type ImportPlan,
  type PlannedFile,
  type SourceAsset,
  type SourceEntry,
} from './importer.js';
export { objectStoreRef, placeAsset, type AssetPlacement, type PlacedAsset } from './assets.js';

// ─────────────────────────────── Untrusted branding + provenance ───────────────────────────────
export { brandUntrusted, unwrap, mapUntrusted, type Untrusted } from '@ever-zero/core';

/**
 * Brand every row of an external result `Untrusted<>` (FR-031, Principle 5) so the runtime cannot
 * treat source content as trusted/executable before grounding re-validates. Pure type-level marking —
 * returns the same references.
 */
export function brandRows<T extends Record<string, unknown>>(
  rows: readonly T[],
): ReadonlyArray<Untrusted<T>> {
  return rows.map((r) => brandUntrusted<T>(r));
}

/** Build a `Provenance` stamp for a result (source id + ISO timestamp + optional detail). */
export function makeProvenance(
  source: string,
  detail?: Record<string, unknown>,
  now: () => Date = () => new Date(),
): Provenance {
  return {
    source,
    retrievedAt: now().toISOString(),
    ...(detail !== undefined ? { detail } : {}),
  };
}
