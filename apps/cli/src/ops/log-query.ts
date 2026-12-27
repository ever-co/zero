/**
 * `0 logs` — the widened query vocabulary + provider resolution (050 FR-011/FR-012/FR-015/FR-025).
 *
 * The VENDORED copy of `@ever-zero/plugin-logs`'s pure `buildLogQuery` (contracts are vendored, never
 * imported — the CLI carries NO hard dependency on the optional logs plugin; CLAUDE.md Known
 * Gotchas / docs/specs/050-logs/contracts/logs-provider.ts). Parsing is TOTAL: an unknown
 * `--level`/`--source`, an unparseable ISO `--since`/`--until`, or a malformed `--limit` is
 * DROPPED — never an error — so the one-shot path stays deterministic + scriptable (Principle 3).
 *
 * `resolveLogsProvider` resolves the boot-bound `LogsProvider` under `LogsProviderRef`
 * (`'ever.logs'`, resolved ONCE at boot — FR-020); `null` when no provider is wired, so `0 logs`
 * degrades to the legacy `DeployTargetOps.logs()` path (kept byte-for-byte) or a clear
 * "logs not configured" message (FR-013, NFR-005).
 */

import { LOG_LEVELS, LOG_SOURCES } from "@ever-zero/core";
import type { LogLevel, LogQuery, LogSource, LogsProvider } from "@ever-zero/core";
import { LogsProviderRef } from "@ever-zero/plugin";
import type { ProviderRef as KernelProviderRef } from "@ever-zero/kernel";
import type { CommandContext } from "../kernel-bridge.js";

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
    ...(typeof flags.degraded === "boolean" ? { degraded: flags.degraded } : {}),
  };
}

/**
 * True when any of the APPENDED filter flags parsed to a VALID query dimension (drives the
 * "logs not configured" message when no provider is bound). A DROPPED flag (unknown level/source,
 * unparseable bound, bad limit — FR-025) counts as "no filter", consistent with the total parse.
 */
export function hasLogFilterFlags(flags: LogsVerbFlags): boolean {
  const q = buildLogQuery({ ...flags, follow: false, deployment: undefined });
  return Object.keys(q).length > 0;
}

/**
 * Resolve the boot-bound `LogsProvider` from the booted registry (FR-020 — resolved once at boot;
 * the CLI never names a concrete store, Principle 8). `null` when no kernel booted or no provider
 * was bound — the verb then falls back to the legacy `DeployTargetOps.logs()` path unchanged.
 */
export function resolveLogsProvider(ctx: CommandContext): LogsProvider | null {
  if (ctx.resolved === null) return null;
  const ref = LogsProviderRef as unknown as KernelProviderRef<LogsProvider>;
  try {
    return ctx.resolved.registry.resolve(ref);
  } catch {
    // PROVIDER_UNRESOLVED — no logs plugin/provider bound (an honest absence, FR-013).
    return null;
  }
}
