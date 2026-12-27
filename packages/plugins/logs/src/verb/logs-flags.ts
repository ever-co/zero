/**
 * @ever-zero/plugin-logs — the widened `0 logs` flag vocabulary (050 FR-012/FR-015/FR-025).
 *
 * The pure, TOTAL builder that turns the `0 logs` verb's flags into a `LogQuery` — ADDITIVE over
 * the existing `--follow [<deployment>] --json` (kept byte-for-byte in apps/cli): `--level`,
 * `--source`, `--since`, `--until`, `--project`, `--limit` are APPENDED. Parsing is TOTAL
 * (FR-025's vocabulary shared with the page's filter chips): an unknown `level`/`source`, an
 * unparseable ISO bound, or a malformed `limit` is DROPPED — never an error — so the one-shot
 * path stays deterministic + scriptable (Principle 3; no prompt with `--json`).
 *
 * apps/cli vendors this exact builder (`src/ops/log-query.ts`) so the CLI carries no hard
 * dependency on this optional plugin (contracts are vendored, never imported — CLAUDE.md).
 */

import { LOG_LEVELS, LOG_SOURCES } from '@ever-zero/core';
import type { LogLevel, LogQuery, LogSource } from '@ever-zero/core';

/** The widened `0 logs` flag bag (the legacy flags + the appended filter flags — FR-015). */
export interface LogsVerbFlags {
  readonly follow?: boolean;
  readonly deployment?: string;
  readonly project?: string;
  readonly level?: string;
  readonly source?: string;
  readonly since?: string;
  readonly until?: string;
  readonly limit?: number | string;
  readonly json?: boolean;
  /** `--degraded` keeps only degraded entries, `--no-degraded` only clean ones (050 FR-028). */
  readonly degraded?: boolean;
}

/** A trimmed non-empty string, else undefined (TOTAL — a blank flag is "not set"). */
function str(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t !== undefined && t.length > 0 ? t : undefined;
}

/** Keep an ISO bound only when parseable (else DROP — FR-025). */
function isoBound(v: string | undefined): string | undefined {
  const t = str(v);
  return t !== undefined && !Number.isNaN(Date.parse(t)) ? t : undefined;
}

/** Build a `LogQuery` from the widened flags. TOTAL + PURE; invalid dimensions are dropped. */
export function buildLogQuery(flags: LogsVerbFlags): LogQuery {
  const level = str(flags.level);
  const source = str(flags.source);
  const limitNum = flags.limit !== undefined ? Number(flags.limit) : Number.NaN;
  return {
    ...(str(flags.project) !== undefined ? { project: str(flags.project)! } : {}),
    ...(str(flags.deployment) !== undefined ? { deployment: str(flags.deployment)! } : {}),
    ...(level !== undefined && (LOG_LEVELS as readonly string[]).includes(level)
      ? { level: level as LogLevel }
      : {}),
    ...(source !== undefined && (LOG_SOURCES as readonly string[]).includes(source)
      ? { source: source as LogSource }
      : {}),
    ...(isoBound(flags.since) !== undefined ? { since: isoBound(flags.since)! } : {}),
    ...(isoBound(flags.until) !== undefined ? { until: isoBound(flags.until)! } : {}),
    ...(flags.follow === true ? { follow: true } : {}),
    ...(Number.isFinite(limitNum) && limitNum > 0 ? { limit: Math.floor(limitNum) } : {}),
    ...(typeof flags.degraded === 'boolean' ? { degraded: flags.degraded } : {}),
  };
}
