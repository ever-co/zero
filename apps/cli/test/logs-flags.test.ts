/**
 * 050 FR-015 (+ FR-011/FR-013/FR-025): the widened `0 logs` verb — `--level`/`--source`/`--since`/
 * `--until`/`--project`/`--limit` build a `LogQuery` (TOTAL parse — invalid dimensions dropped);
 * the legacy `--follow [<deployment>] --json` DeployTargetOps path is unchanged when no
 * `LogsProvider` is bound; with a bound provider the verb DRAINS it (newest-first entries); an
 * empty result exits 0 with an empty list; a filter flag with no provider reports a clear
 * "logs not configured" message — never a crash.
 */

import { describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import { LogsProviderRef } from "@ever-zero/plugin";
import type { LogEntry, LogQuery, LogsProvider } from "@ever-zero/core";
import { buildLogQuery, hasLogFilterFlags } from "../src/ops/log-query.js";
import { DeployTargetOpsRef } from "../src/ops/deploy-ops.js";
import { makeFakeDeployTarget } from "./fixtures/034/fake-deploy-target.js";
import { TeachingJournalStore } from "../src/journal.js";
import { LocalGitProvider } from "../src/git-bridge.js";
import type { CommandContext } from "../src/kernel-bridge.js";
import type { VerbResult } from "../src/contracts.js";

const dir = process.cwd(); // the verbs under test never touch the fs on these paths

/** A `resolved` runtime whose registry resolves the given ref map (kernel-shaped). */
function resolvedWith(bindings: ReadonlyMap<unknown, unknown>): ResolvedRuntime {
  return {
    registry: {
      boundIds: [],
      resolve: (ref: unknown) => {
        if (bindings.has(ref)) return bindings.get(ref);
        throw new Error("PROVIDER_UNRESOLVED");
      },
      tryResolve: () => null,
    },
    degraded: [],
  } as unknown as ResolvedRuntime;
}

function makeCtx(over: Partial<CommandContext> = {}): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
    },
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(dir),
    git: new LocalGitProvider(dir),
    config: {},
    profile: null,
    log: vi.fn(),
    ...over,
  } as CommandContext;
}

function run<C>(Cmd: C, parsed: { args?: unknown; flags?: unknown } = {}) {
  const inst = new (Cmd as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: parsed.args ?? {}, flags: parsed.flags ?? {}, argv: [] });
  return (ctx: CommandContext) => (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

const entry: LogEntry = {
  requestId: "req_1",
  route: "/jobs",
  tier: "cached",
  cacheHit: true,
  provenance: { model: "offline-dev", version: "v1", seed: 42 },
  timestamp: "2026-01-01T00:01:00.000Z",
  level: "warn",
  source: "console",
  message: "careful",
};

function fakeLogsProvider() {
  const calls: LogQuery[] = [];
  const provider: LogsProvider = {
    query(q) {
      calls.push(q);
      return Promise.resolve(q.level === "error" ? [] : [entry]);
    },
    async *tail(q) {
      calls.push(q);
      yield entry;
    },
  };
  return { provider, calls };
}

describe("buildLogQuery — the widened flag vocabulary (FR-012/FR-015/FR-025)", () => {
  it("parses the appended flags into a LogQuery, keeping the legacy shape a strict subset", () => {
    expect(
      buildLogQuery({
        follow: true,
        deployment: "dpl_1",
        project: "acme",
        level: "warn",
        source: "console",
        since: "2026-01-01T00:00:00Z",
        until: "2026-01-02T00:00:00Z",
        limit: "50",
        json: true,
      }),
    ).toEqual({
      follow: true,
      deployment: "dpl_1",
      project: "acme",
      level: "warn",
      source: "console",
      since: "2026-01-01T00:00:00Z",
      until: "2026-01-02T00:00:00Z",
      limit: 50,
    });
    // The legacy opts shape ⊂ LogQuery (I2 — the old logs(opts) stays assignable).
    expect(buildLogQuery({ follow: false, deployment: "dpl_9", json: false })).toEqual({
      deployment: "dpl_9",
    });
  });

  it("is TOTAL: unknown level/source, bad bounds, bad limit are DROPPED (FR-025)", () => {
    expect(buildLogQuery({ level: "loud", source: "mars", since: "whenever", limit: -1 })).toEqual({});
    expect(hasLogFilterFlags({ level: "loud" })).toBe(false); // a dropped flag is not a filter
    expect(hasLogFilterFlags({ level: "warn" })).toBe(true);
    expect(hasLogFilterFlags({})).toBe(false);
  });
});

describe("buildLogQuery — the degraded filter (050 FR-028)", () => {
  it("--degraded / --no-degraded become the degraded dimension; absent adds none", () => {
    expect(buildLogQuery({ degraded: true })).toEqual({ degraded: true });
    expect(buildLogQuery({ degraded: false })).toEqual({ degraded: false });
    expect(buildLogQuery({})).toEqual({});
    expect(hasLogFilterFlags({ degraded: true })).toBe(true);
  });
});

describe("0 logs — provider-first drain (FR-011)", () => {
  it("drains the bound LogsProvider with the parsed query (one-shot)", async () => {
    const Logs = (await import("../src/commands/logs.js")).default;
    const { provider, calls } = fakeLogsProvider();
    const res = await run(Logs, {
      flags: { follow: false, json: true, level: "warn", source: "console", limit: 10 },
    })(makeCtx({ resolved: resolvedWith(new Map([[LogsProviderRef, provider]])) }));
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; entries: LogEntry[]; query: LogQuery };
    expect(out.phase).toBe("logs");
    expect(out.entries).toEqual([entry]);
    expect(out.query).toEqual({ level: "warn", source: "console", limit: 10 });
    expect(calls).toHaveLength(1);
  });

  it("an empty result exits 0 with an empty list — a usable state, not an error (FR-013)", async () => {
    const Logs = (await import("../src/commands/logs.js")).default;
    const { provider } = fakeLogsProvider();
    const res = await run(Logs, { flags: { follow: false, json: true, level: "error" } })(
      makeCtx({ resolved: resolvedWith(new Map([[LogsProviderRef, provider]])) }),
    );
    expect(res.ok).toBe(true);
    expect((res.output as { entries: unknown[] }).entries).toEqual([]);
  });

  it("--follow drains the tail (append order) through the provider", async () => {
    const Logs = (await import("../src/commands/logs.js")).default;
    const { provider } = fakeLogsProvider();
    const res = await run(Logs, { flags: { follow: true, json: true } })(
      makeCtx({ resolved: resolvedWith(new Map([[LogsProviderRef, provider]])) }),
    );
    expect(res.ok).toBe(true);
    const out = res.output as { follow: boolean; entries: LogEntry[] };
    expect(out.follow).toBe(true);
    expect(out.entries).toEqual([entry]);
  });
});

describe("0 logs — the legacy path is unchanged (FR-015 byte-for-byte)", () => {
  it("no provider bound ⇒ the DeployTargetOps.logs() drain with the legacy output shape", async () => {
    const Logs = (await import("../src/commands/logs.js")).default;
    const res = await run(Logs, { args: { deployment: "rndr_001" }, flags: { follow: false, json: false } })(
      makeCtx({ resolved: resolvedWith(new Map([[DeployTargetOpsRef, makeFakeDeployTarget()]])) }),
    );
    expect(res.ok).toBe(true);
    const out = res.output as { phase: string; deployment: string; traces: unknown[] };
    expect(out.phase).toBe("logs");
    expect(out.deployment).toBe("rndr_001");
    expect(Array.isArray(out.traces)).toBe(true); // the LEGACY key, not `entries`
  });

  it("a filter flag with NO provider reports a clear 'logs not configured' (FR-013), exit 0", async () => {
    const Logs = (await import("../src/commands/logs.js")).default;
    const res = await run(Logs, { flags: { follow: false, json: true, level: "warn" } })(
      makeCtx({ resolved: resolvedWith(new Map([[DeployTargetOpsRef, makeFakeDeployTarget()]])) }),
    );
    expect(res.ok).toBe(true);
    const out = res.output as { notConfigured: boolean; entries: unknown[]; message: string };
    expect(out.notConfigured).toBe(true);
    expect(out.entries).toEqual([]);
    expect(out.message).toContain("logs not configured");
  });

  it("not an ever repo ⇒ the existing exit-2 gate (unchanged)", async () => {
    const Logs = (await import("../src/commands/logs.js")).default;
    const res = await run(Logs, { flags: { follow: false, json: false } })(
      makeCtx({
        isEverRepo: false,
        repo: { cwd: dir, isEverRepo: false, dirState: "empty", detectedApp: null, everYmlPath: null, everDir: null },
      }),
    );
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
  });
});
