/**
 * A USER-AUTHORED typed tool (sample-repo fixture). The 044 verbatim-copy path (gen/copy) copies this
 * AS-IS into the materialized tree and NEVER overwrites it or routes it through AI codegen — `copy` is
 * a hard zero-translation guarantee. Authored by a human, not generated; the banner below is part of
 * the fixture content and must survive the copy byte-for-byte.
 */

export interface NowResult {
  readonly iso: string;
}

/** Return the current time as an ISO string. A deterministic, side-effect-light user tool. */
export function now(): NowResult {
  return { iso: new Date(0).toISOString() };
}
