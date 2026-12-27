/**
 * `0 logs [--follow] [<deployment>]` — stream provenance-rich render traces from a deployment
 * (FR-009; §15.2, NFR-003). Each `RenderTrace` carries generation provenance (model/version/seed +
 * cacheHit) — strictly richer than `vercel logs` (Principle 5). Read-only.
 *
 * `--follow` holds the stream open; the one-shot path drains the recent buffer and exits with a
 * status code + machine-readable output (FR-013, §70.3).
 *
 * WIDENED (050 FR-015, additive — the flags above are kept byte-for-byte): `--level`, `--source`,
 * `--since`, `--until`, `--project`, `--limit` build a `LogQuery` drained from the boot-resolved
 * `LogsProvider` (`LogsProviderRef = 'ever.logs'` — FR-011/FR-020) when one is bound (e.g. the
 * `@ever-zero/plugin-logs` local `ever.output/logs.jsonl` store, DEFAULT-ON per 050 FR-026). With NO
 * provider bound the legacy `DeployTargetOps.logs()` path runs UNCHANGED; a filter flag with no
 * provider reports a clear "logs not configured" message (050 FR-013) — never an opaque crash. An
 * empty result exits 0 with an empty list (a usable state, not an error). Parsing is TOTAL: an
 * unknown level/source or unparseable bound is DROPPED (050 FR-025); deterministic + scriptable on
 * the one-shot path (no prompt with --json).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import { resolveEverOneHosted, resolveDeployOpsWithNodeFallback, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import type { RenderTrace } from "../ops/contracts.js";
import type { LogEntry } from "@ever-zero/core";
import { buildLogQuery, hasLogFilterFlags, resolveLogsProvider } from "../ops/log-query.js";

export default class Logs extends EverCommand {
  static override summary = "Stream provenance-rich render traces from a deployment.";
  static override description =
    "Streams RenderTraces — each carries generation provenance (model/version/seed + cacheHit), " +
    "strictly richer than `vercel logs` (Principle 5). `--follow` holds the stream open; the " +
    "one-shot path drains the recent buffer and exits (FR-013). Read-only. With a logs provider " +
    "wired (e.g. @ever-zero/plugin-logs), --level/--source/--since/--until/--project/--limit filter the " +
    "queryable log store (050 FR-015), and --degraded / --no-degraded keep only degraded / clean " +
    "entries (050 FR-028).";
  static override examples = [
    "0 logs                 # drain recent traces for production",
    "0 logs --follow        # stream live",
    "0 logs dpl_abc123",
    "0 logs --level=warn --source=console --since=2026-01-01T00:00:00Z --json",
    "0 logs --degraded --json   # only entries served below their normal path",
  ];
  static override args = {
    deployment: Args.string({ description: "the deployment id (default: production)", required: false }),
  };
  static override flags = {
    follow: Flags.boolean({ char: "f", description: "follow the log stream live", default: false }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
    // 050 FR-015 — the APPENDED filter flags (the legacy flags above are unchanged, byte-for-byte).
    level: Flags.string({ description: "minimum severity (debug|info|warn|error)", required: false }),
    source: Flags.string({ description: "producer (request|build|runtime|console)", required: false }),
    since: Flags.string({ description: "inclusive lower ISO-8601 time bound", required: false }),
    until: Flags.string({ description: "inclusive upper ISO-8601 time bound", required: false }),
    project: Flags.string({ description: "restrict to one project", required: false }),
    limit: Flags.integer({ description: "page size (newest-first)", required: false }),
    // 050 FR-028 — `--degraded` keeps only entries served below their normal path (the safe
    // template, a heal fallback, the building skeleton, …); `--no-degraded` only clean ones.
    degraded: Flags.boolean({
      description: "only degraded entries (--no-degraded: only clean ones)",
      allowNo: true,
      required: false,
    }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Logs);
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo" }, 2);
    }

    // 050: PROVIDER-FIRST when a LogsProvider is boot-bound (FR-011/FR-020) — the queryable store
    // path. The legacy DeployTargetOps path below stays byte-for-byte when none is bound.
    // A boot-bound provider wins; a repo linked to Ever One reads its HOSTED logs (`GET /v1/logs`,
    // Ever One parity R78/R108) with the same filters; else the legacy target path below.
    const provider = resolveLogsProvider(ctx) ?? (await resolveEverOneHosted(ctx))?.logs ?? null;
    const query = buildLogQuery({
      follow: flags.follow,
      ...(args.deployment !== undefined ? { deployment: args.deployment } : {}),
      ...(flags.level !== undefined ? { level: flags.level } : {}),
      ...(flags.source !== undefined ? { source: flags.source } : {}),
      ...(flags.since !== undefined ? { since: flags.since } : {}),
      ...(flags.until !== undefined ? { until: flags.until } : {}),
      ...(flags.project !== undefined ? { project: flags.project } : {}),
      ...(flags.limit !== undefined ? { limit: flags.limit } : {}),
      ...(flags.degraded !== undefined ? { degraded: flags.degraded } : {}),
      json: flags.json,
    });
    if (provider !== null) {
      try {
        if (flags.follow) {
          // Live: drain the tail (backlog + live entries, append order). The stream stays open
          // like the legacy --follow path; the cap below mirrors the legacy one-shot bound so a
          // scripted run still terminates.
          const entries: LogEntry[] = [];
          for await (const entry of provider.tail(query)) {
            entries.push(entry);
            if (entries.length >= (query.limit ?? 200)) break;
          }
          return this.ok({ phase: "logs", follow: true, deployment: args.deployment ?? null, query, entries });
        }
        // One-shot: newest-first, [] for no matches — exit 0 with an empty list (FR-013).
        const entries = await provider.query(query);
        return this.ok({ phase: "logs", follow: false, deployment: args.deployment ?? null, query, entries });
      } catch (err) {
        return this.fail({ error: "logs-failed", message: String(err) }, 1);
      }
    }
    if (hasLogFilterFlags(flags)) {
      // A filter flag was asked for but no queryable provider is wired — a clear, typed
      // "logs not configured" degradation (050 FR-013), never an opaque crash.
      return this.ok({
        phase: "logs",
        follow: flags.follow,
        deployment: args.deployment ?? null,
        query,
        entries: [],
        notConfigured: true,
        message:
          "logs not configured: no logs provider is bound (install @ever-zero/plugin-logs or set " +
          "observability.exporter to a queryable store); the filter flags need one.",
      });
    }

    // Legacy `DeployTargetOps.logs()` path (no queryable LogsProvider bound): wire the OSS creds-free
    // node fallback so `0 logs` drains the local deploy's provenance traces OUT-OF-BOX (like
    // `0 deploy`); the fallback is used ONLY when the registry binds no target.
    const ops = await resolveDeployOpsWithNodeFallback(ctx);
    try {
      const traces: RenderTrace[] = [];
      // The one-shot path drains the buffered traces; --follow holds the iterator open in the live
      // path (the runtime keeps the stream alive). Both read provenance, never invent it (NFR-003).
      for await (const trace of ops.logs({
        follow: flags.follow,
        ...(args.deployment !== undefined ? { deployment: args.deployment } : {}),
        json: flags.json,
      })) {
        traces.push(trace);
        if (!flags.follow && traces.length >= 200) break;
      }
      return this.ok({ phase: "logs", follow: flags.follow, deployment: args.deployment ?? null, traces });
    } catch (err) {
      return this.fail({ error: "logs-failed", message: String(err) }, 1);
    }
  }
}
