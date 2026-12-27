/**
 * Data-repo conventions — facts, never code.
 * @ever-zero/core · packages/core/src/data-repo.ts
 *
 * Constitution Principle 1: the data repo holds FACTS, never executable code. The grounding seam
 * retrieves over it (the built-in default retriever, FR-009; §75.3 GROUND), and every grounded
 * fact carries the `dataVersion` it was read at, which feeds the deterministic cache key
 * (§10; §75.3). These are the lightweight, vendor-free conventions every adapter agrees on —
 * pure types + path/version helpers, NO git/vector/SDK import (FR-016).
 */

import type { SourceRef } from "./grounding/source-ref.js";

/**
 * A content-addressed data-version stamp: the hash of the data-repo state a fact was read at.
 * Opaque string (the GitProvider, §75.3, decides the hashing scheme — commit SHA, tree hash, …).
 */
export type DataVersion = string;

/**
 * A reference into the data repo by relative path. The repo root is resolved by the runtime;
 * `path` is always repo-relative and POSIX-style (forward slashes), independent of host OS.
 */
export interface DataRepoRef {
  /** Repo-relative, POSIX-style path to the fact file (e.g. "jobs/2026/ever.md"). */
  readonly path: string;
  /** The data-version the fact was read at; ties provenance to a reproducible repo state. */
  readonly dataVersion?: DataVersion;
}

/** The conventional URI scheme for data-repo `SourceRef.uri` values. */
export const DATA_REPO_URI_SCHEME = "datarepo" as const;

/** The literal prefix (`"datarepo:"`) every data-repo URI starts with. */
export const DATA_REPO_URI_PREFIX = `${DATA_REPO_URI_SCHEME}:` as const;

/** Does this string use the data-repo URI scheme? Pure prefix check — no parsing, no I/O. */
export function isDataRepoUri(uri: string): boolean {
  return uri.startsWith(DATA_REPO_URI_PREFIX);
}

/**
 * Compose the conventional `SourceRef.uri` for a data-repo fact:
 *   `datarepo:<path>` or, when a version is known, `datarepo:<path>@<dataVersion>`.
 * Pure string composition — no I/O.
 */
export function dataRepoUri(ref: DataRepoRef): string {
  const base = `${DATA_REPO_URI_PREFIX}${normalizeRepoPath(ref.path)}`;
  return ref.dataVersion ? `${base}@${ref.dataVersion}` : base;
}

/**
 * Parse a `datarepo:` URI back into a {@link DataRepoRef}. Returns `undefined` for any URI that
 * does not use the data-repo scheme. Pure string parsing — no I/O.
 */
export function parseDataRepoUri(uri: string): DataRepoRef | undefined {
  if (!isDataRepoUri(uri)) return undefined;
  const rest = uri.slice(DATA_REPO_URI_PREFIX.length);
  const at = rest.lastIndexOf("@");
  if (at === -1) {
    return { path: normalizeRepoPath(rest) };
  }
  return {
    path: normalizeRepoPath(rest.slice(0, at)),
    dataVersion: rest.slice(at + 1),
  };
}

/**
 * Normalise a path to the repo convention: backslashes → forward slashes, collapse repeated
 * slashes, and strip ALL leading "./" / "/" prefixes (not just the first). Defensively drops any
 * leading "../" segments too, so a path can never escape the repo root via the URI convention.
 * Does NOT touch the filesystem.
 *
 * Backward-compatible: every previously-normalised input maps to the same output; this only
 * tightens previously-unhandled edge cases (repeated "./", a leading "..", mixed separators).
 */
export function normalizeRepoPath(path: string): string {
  let p = path.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  // Strip any run of leading "./" or "/" or "../" prefixes (path-traversal hardening).
  let prev: string;
  do {
    prev = p;
    p = p.replace(/^(?:\.\.?\/|\/)/, "");
  } while (p !== prev);
  return p;
}

/**
 * Build the conventional `datarepo:` provenance fields for a fact, ready to spread into a
 * `SourceRefPayload` (see {@link "./grounding/source-ref".makeSourceRef}). Keeps adapters from
 * re-deriving the URI/version convention by hand. Returns only the data-repo-specific fields.
 */
export function dataRepoProvenance(
  ref: DataRepoRef,
): Pick<SourceRef, "uri" | "dataVersion"> {
  const base: { uri: string; dataVersion?: DataVersion } = {
    uri: dataRepoUri(ref),
  };
  if (ref.dataVersion !== undefined) base.dataVersion = ref.dataVersion;
  return base as Pick<SourceRef, "uri" | "dataVersion">;
}
