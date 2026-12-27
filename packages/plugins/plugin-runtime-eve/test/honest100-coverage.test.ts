/**
 * @ever-zero/plugin-runtime-eve · test/honest100-coverage.test.ts — REAL tests closing the last honest
 * coverage gaps. Every test asserts genuine observable behavior; nothing is faked
 * to satisfy a metric. Creds-free + offline (scripted fakes + a REAL trivial node subprocess + a REAL
 * temp-dir write under the OS tmp dir).
 *
 * Closes:
 *   - not-implemented.ts — the typed `NotImplementedError` ctor + `notImplemented` factory (callable).
 *   - service/health.ts — the real `delay` setTimeout path (intervalMs>0), the abort-mid-delay path,
 *     and the non-Error `reasonOf` branch.
 *   - request-facet.ts — `patchOf` (no `patch` key ⇒ passes `data` through) + `toolNameOf` (no string
 *     name ⇒ generic "tool").
 *   - service/supervise.ts — the reap()-on-throwing-kill path + the "child exited" crash message.
 *   - service/attach.ts — the no-route-token branches (empty authHeaders).
 *   - manifest.ts — the enumerable-layout `list()` branch.
 *   - trace.ts — the non-string + has-space early returns of `looksLikeSecretValue`.
 *   - runtime.ts — the production `defaultSpawn` (REAL node subprocess) + `defaultWriteArtifact`
 *     (REAL temp-dir write) + the `loadEveClient` default makeClient arrow.
 */

import { chmod, copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { describe, expect, it } from "vitest";

import { brandUntrusted, unwrap } from "@ever-zero/core";
import type {
  FactBundle,
  MaterializationProvider,
  MaterializedArtifact,
  MaterializeKey,
  TargetContext,
  TargetRef,
  Untrusted,
} from "@ever-zero/core";

import {
  NotImplementedError,
  notImplemented,
  waitForHealthy,
  emitRuntimeSpan,
  createSupervisedService,
  createAttachedService,
  declareEveManifest,
  createEveRuntime,
  createEveRequestFacet,
} from "../src/index.js";
import type { EveConfig } from "../src/config.js";
import type {
  EveClientApi,
  EveEvent,
  EveHealth,
  EveSession,
} from "../src/service/eve-client.js";
import type { InjectedSpawn, SpawnedChild } from "../src/service/supervise.js";
import {
  createFakeEveClient,
  createRecordingSpanSink,
  fakeSecret,
} from "./fixtures/eve.js";

// ===========================================================================
// not-implemented.ts — the typed setup-stub marker (callable).
// ===========================================================================

describe("not-implemented — NotImplementedError is a typed, named, member-bearing diagnostic", () => {
  it("constructs with the member name embedded in a typed Error", () => {
    const err = new NotImplementedError("config.parseEveConfig");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("NotImplementedError");
    expect(err.message).toContain("config.parseEveConfig");
    expect(err.message).toContain("@ever-zero/plugin-runtime-eve");
    expect(err.message).toContain("not implemented yet");
  });

  it("notImplemented() builds the same typed error for the member", () => {
    const err = notImplemented("runtime.boot");
    expect(err).toBeInstanceOf(NotImplementedError);
    expect(err.name).toBe("NotImplementedError");
    expect(err.message).toContain("runtime.boot");
    // The factory and the ctor agree on the message shape.
    expect(err.message).toBe(new NotImplementedError("runtime.boot").message);
  });

  it("throwing it is catchable as the typed subclass (honest-seams; fails loud)", () => {
    expect(() => {
      throw notImplemented("sessions.openSession");
    }).toThrow(NotImplementedError);
  });
});

// ===========================================================================
// service/health.ts — the real timer delay + abort-mid-delay + non-Error reason.
// ===========================================================================

describe("service/health — the real bounded delay between probes (intervalMs > 0)", () => {
  it("sleeps a real interval between unhealthy probes, then reports ready", async () => {
    // health is unhealthy on the 1st probe, healthy on the 2nd → exactly one real `delay(intervalMs)`.
    let probes = 0;
    const client: EveClientApi = {
      async createSession(): Promise<EveSession> {
        throw new Error("not used");
      },
      async health(): Promise<EveHealth> {
        probes += 1;
        return { ok: probes >= 2 };
      },
    };
    const started = Date.now();
    const readiness = await waitForHealthy(client, {
      baseUrl: "http://127.0.0.1:43117/eve/v1",
      maxAttempts: 5,
      intervalMs: 10, // a REAL setTimeout fires (delay() body runs)
    });
    expect(readiness.state).toBe("ready");
    expect(probes).toBe(2);
    // At least one real interval elapsed (the timer actually fired, not skipped).
    expect(Date.now() - started).toBeGreaterThanOrEqual(8);
  });

  it("aborts MID-delay and reports unreachable without exhausting the budget", async () => {
    const controller = new AbortController();
    // Always unhealthy so the loop must sleep between probes; abort during the first real delay.
    const client = createFakeEveClient({ healthy: false });
    const promise = waitForHealthy(client, {
      baseUrl: "http://127.0.0.1:43117/eve/v1",
      maxAttempts: 50,
      intervalMs: 200, // long enough that abort lands DURING delay()
      signal: controller.signal,
    });
    // Abort shortly after the first probe so the abort fires while the timer is pending (onAbort path).
    setTimeout(() => controller.abort(), 20);
    const readiness = await promise;
    expect(readiness.state).toBe("unreachable");
    if (readiness.state === "unreachable") {
      expect(readiness.reason).toContain("aborted");
    }
    // Far fewer than the 50-attempt budget — the abort short-circuited the poll.
    expect(client.healthChecks).toBeLessThan(50);
  });

  it("reports the stringified non-Error transport reason (reasonOf String() branch)", async () => {
    // health() throws a NON-Error value (a string) → reasonOf falls to String(err).
    const client: EveClientApi = {
      async createSession(): Promise<EveSession> {
        throw new Error("not used");
      },
      async health(): Promise<EveHealth> {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw "raw-transport-string-failure";
      },
    };
    const readiness = await waitForHealthy(client, {
      baseUrl: "http://127.0.0.1:1/eve/v1",
      maxAttempts: 1,
      intervalMs: 0,
    });
    expect(readiness.state).toBe("unreachable");
    if (readiness.state === "unreachable") {
      expect(readiness.reason).toBe("raw-transport-string-failure");
    }
  });
});

// ===========================================================================
// request-facet.ts — patchOf passthrough + toolNameOf generic-label fallbacks.
// ===========================================================================

describe("request-facet — partial/tool event field extraction fallbacks", () => {
  /** A client whose single session streams exactly the supplied events. */
  function clientStreaming(events: readonly EveEvent[]): EveClientApi {
    return {
      async createSession(id?: string): Promise<EveSession> {
        return {
          id: id ?? "s1",
          async *stream(): AsyncIterable<EveEvent> {
            for (const e of events) yield e;
          },
        } as EveSession;
      },
      async health(): Promise<EveHealth> {
        return { ok: true };
      },
    };
  }

  it("passes a partial's raw data through as the patch when there is no `patch` key", async () => {
    const client = clientStreaming([
      // partial WITHOUT a `patch` key → patchOf returns `data` verbatim.
      { type: "partial", data: { plan: { type: "fragment", props: {} } } },
      // tool-call WITHOUT a string name → toolNameOf returns the generic "tool".
      { type: "tool-call", data: { name: 123 } },
      { type: "result", data: { plan: { type: "page", props: {}, children: [] } } },
    ]);
    const facet = createEveRequestFacet(() => client);
    const deltas: Array<{ kind: string; patch?: unknown; name?: string }> = [];
    for await (const d of facet.stream("hello")) {
      deltas.push(d as unknown as { kind: string; patch?: unknown; name?: string });
    }
    const partialDelta = deltas.find((d) => d.kind === "partial");
    expect(partialDelta).toBeDefined();
    // The raw data (no `patch` key) was passed straight through (patchOf fallback).
    expect(partialDelta?.patch).toEqual({ plan: { type: "fragment", props: {} } });
    const tool = deltas.find((d) => d.kind === "tool-call");
    expect(tool).toBeDefined();
    expect(tool?.name).toBe("tool"); // generic label fallback (toolNameOf non-string name)
  });
});

// ===========================================================================
// service/supervise.ts — reap()-on-throwing-kill + the crash message.
// ===========================================================================

const SUBPROCESS_CONFIG: EveConfig = Object.freeze({
  mode: "subprocess",
  sandbox: "just-bash",
  commitGenerated: false,
});

describe("service/supervise — failure paths (reap on throwing kill; crashed-child message)", () => {
  /**
   * Build a spawn where `eve build` exits 0 (the supervisor proceeds to `eve start`), and the long-lived
   * `eve start` child fires an `exit` SYNCHRONOUSLY the moment the supervisor registers its exit listener
   * (so `exited` is recorded BEFORE the readiness check runs). `kill()` behavior is configurable.
   */
  function crashingStartSpawn(opts: {
    startCode: number | null;
    startSignal: NodeJS.Signals | null;
    killThrows?: boolean;
  }): InjectedSpawn {
    return (_command, args): SpawnedChild => {
      const isBuild = args[0] === "build";
      let exitListener: ((c: number | null, s: NodeJS.Signals | null) => void) | undefined;
      if (isBuild) queueMicrotask(() => exitListener?.(0, null)); // build completes (exit 0).
      return {
        pid: isBuild ? 1 : 2,
        kill: (): boolean => {
          if (opts.killThrows === true) throw new Error("ESRCH: child already gone");
          return true;
        },
        on: (_event, listener): void => {
          exitListener = listener;
          // The long-lived `start` child crashes immediately on registration (exited set pre-health).
          if (!isBuild) listener(opts.startCode, opts.startSignal);
        },
      };
    };
  }

  it("reaps even when the child's kill() throws (best-effort; no orphan, never rethrows)", async () => {
    // `eve build` exits 0; the long-lived child crashes (code 1) and reap()'s kill() THROWS — swallowed.
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn: crashingStartSpawn({ startCode: 1, startSignal: null, killThrows: true }),
      makeClient: () => createFakeEveClient({ healthy: false }),
      resolveSecret: fakeSecret(),
      readiness: { maxAttempts: 1, intervalMs: 0 },
    });
    // readiness never ready → throws; reap() ran and swallowed the kill() error (no orphan crash).
    await expect(service.startOrAttach()).rejects.toThrow(/never became.*healthy|code 1/i);
  });

  it("includes the crashed-child exit code in the failure message when the long-lived child exits", async () => {
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn: crashingStartSpawn({ startCode: 7, startSignal: null }),
      makeClient: () => createFakeEveClient({ healthy: false }),
      resolveSecret: fakeSecret(),
      readiness: { maxAttempts: 1, intervalMs: 0 },
    });
    await expect(service.startOrAttach()).rejects.toThrow(/code 7/);
  });

  it("reports the crash via signal when the long-lived child exits with a signal (no code)", async () => {
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn: crashingStartSpawn({ startCode: null, startSignal: "SIGKILL" }),
      makeClient: () => createFakeEveClient({ healthy: false }),
      resolveSecret: fakeSecret(),
      readiness: { maxAttempts: 1, intervalMs: 0 },
    });
    await expect(service.startOrAttach()).rejects.toThrow(/signal SIGKILL/);
  });
});

// ===========================================================================
// service/attach.ts — the no-route-token branches (empty authHeaders).
// ===========================================================================

const ATTACH_CONFIG: EveConfig = Object.freeze({
  mode: "attach",
  sandbox: "just-bash",
  commitGenerated: false,
  baseUrlSecretName: "EVE_BASE_URL",
});

describe("service/attach — connects WITHOUT a route token (empty bearer header branches)", () => {
  it("presents no Authorization header and passes no authHeaders to makeClient when the token is absent", async () => {
    let seenAuthHeaders: Record<string, string> | undefined;
    let sawAuthHeadersKey = false;
    const service = createAttachedService({
      config: ATTACH_CONFIG,
      makeClient: (o) => {
        sawAuthHeadersKey = "authHeaders" in o;
        seenAuthHeaders = o.authHeaders;
        return createFakeEveClient({ healthy: true });
      },
      // Base URL present; route bearer deliberately blank ⇒ absent (routeToken() → undefined).
      resolveSecret: fakeSecret({ EVE_ROUTE_AUTH_TOKEN: "" }),
    });
    await service.startOrAttach();
    // The empty-headers branch: makeClient was called WITHOUT an authHeaders key.
    expect(sawAuthHeadersKey).toBe(false);
    expect(seenAuthHeaders).toBeUndefined();
    // authHeaders() returns {} (the token === undefined branch).
    expect(service.authHeaders()).toEqual({});
  });
});

// ===========================================================================
// manifest.ts — the enumerable-layout list() branch.
// ===========================================================================

describe("manifest — enumerates per-concept fact keys when the layout provides list()", () => {
  it("declares per-concept slots from an enumerable layout (the list() branch is taken)", () => {
    // A layout view exposing the additive `list()` enumerator → listFacts uses probe.list(source).
    let listedSources: string[] = [];
    const layout = {
      where: () => undefined,
      list: (source: unknown): readonly string[] => {
        listedSources.push(String(source));
        // Return real keys for the `tool` FactSource so per-tool descriptors are produced.
        return String(source) === "tool" ? ["search", "fetch"] : [];
      },
    };
    const ctx = {
      layout: layout as unknown,
      config: {},
      // `schedules` capability so the schedule enumerator branch is also reached.
      capabilities: new Set<string>(["schedules"]),
    } as Parameters<typeof declareEveManifest>[0];
    const manifest = declareEveManifest(ctx);
    // The manifest target is the canonical string id.
    expect(manifest.target).toBe("runtime:eve");
    expect(Array.isArray(manifest.artifacts)).toBe(true);
    // The list() enumerator was actually consulted (the branch was taken, not the [] fallback).
    expect(listedSources).toContain("tool");
    // Per-tool module slots were produced from the enumerated keys.
    expect(manifest.artifacts.some((a) => a.path === "agent/tools/search.ts")).toBe(true);
    expect(manifest.artifacts.some((a) => a.path === "agent/tools/fetch.ts")).toBe(true);
    // The always-on root slots are present regardless.
    expect(manifest.artifacts.some((a) => a.path === "agent/agent.ts")).toBe(true);
  });
});

// ===========================================================================
// trace.ts — looksLikeSecretValue early-returns for non-string + has-space.
// ===========================================================================

describe("trace — looksLikeSecretValue passes through non-secret-shaped values verbatim", () => {
  it("does not redact a NON-string attr value (non-string early return) nor a value with spaces", () => {
    const sink = createRecordingSpanSink();
    emitRuntimeSpan(sink, "eve.test", {
      // non-string value → looksLikeSecretValue returns false at the typeof guard.
      attempts: 3,
      enabled: true,
      // a long-ish string WITH a space → returns false at the includes(" ") guard (prose, not a token).
      detail: "this is a benign human readable diagnostic message",
    });
    expect(sink.spans).toHaveLength(1);
    const attrs = sink.spans[0]?.attrs ?? {};
    // Verbatim pass-through — none of these tripped the redactor.
    expect(attrs.attempts).toBe(3);
    expect(attrs.enabled).toBe(true);
    expect(attrs.detail).toBe("this is a benign human readable diagnostic message");
  });
});

// ===========================================================================
// runtime.ts — the production lazy defaults: REAL node:child_process spawn + REAL
// node:fs write + the loadEveClient default makeClient arrow.
// ===========================================================================

/** Make a temp `eve` binary (a copy of the current node executable) discoverable on PATH. */
async function withRealEveBinary(): Promise<{ binDir: string; cleanup: () => Promise<void> }> {
  const binDir = await mkdtemp(join(tmpdir(), "eve-bin-"));
  // On Windows the bare `eve` resolves to `eve.exe`/`eve.cmd`; elsewhere an executable `eve` script.
  const isWin = process.platform === "win32";
  const evePath = join(binDir, isWin ? "eve.exe" : "eve");
  await copyFile(process.execPath, evePath);
  if (!isWin) await chmod(evePath, 0o755);
  const prevPath = process.env.PATH ?? "";
  process.env.PATH = `${binDir}${delimiter}${prevPath}`;
  return {
    binDir,
    cleanup: async (): Promise<void> => {
      process.env.PATH = prevPath;
      // The reaped `eve start` (a copy of node) may briefly keep the exe handle open on Windows; retry
      // the temp-dir removal a few times before giving up (best-effort — it is an OS tmp dir either way).
      for (let attempt = 0; attempt < 10; attempt += 1) {
        try {
          await rm(binDir, { recursive: true, force: true });
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    },
  };
}

describe("runtime — production defaults exercise REAL node:child_process spawn + REAL node:fs write", () => {
  it("subprocess boot runs REAL `eve build`/`eve start` node subprocesses via the default spawn + persists via the default fs writer", async () => {
    // Drive the PRODUCTION path: NO injected `spawn`, NO injected `writeArtifact`. We make `eve` resolve
    // to a copy of the current node binary on PATH; the supervised `eve build` runs a REAL node `build`
    // script (exits 0) and `eve start` runs a REAL long-lived node `start` script. A fake materialization
    // engine + the REAL default node:fs writer persist a produced artifact into a REAL temp codegen dir.
    // We inject only the CLIENT (creds-free) so health is ready without a real eve service.
    const proj = await mkdtemp(join(tmpdir(), "eve-proj-"));
    const eve = await withRealEveBinary();
    try {
      // The supervisor spawns `eve build` / `eve start` with cwd = projectDir; `eve` is node, so its
      // first arg is treated as a script path → REAL trivial node subprocesses run from these files.
      await writeFile(join(proj, "build"), "process.exit(0);\n");
      // The long-lived `start` stays up but exits PROMPTLY on SIGTERM so dispose() releases the exe handle.
      await writeFile(
        join(proj, "start"),
        "const t = setInterval(() => {}, 1000);\nprocess.on('SIGTERM', () => { clearInterval(t); process.exit(0); });\n",
      );

      const producedPath = "agent/agent.ts";
      const materialization: MaterializationProvider = {
        requiredArtifacts(_target: TargetRef, _ctx: TargetContext) {
          return { target: "runtime:eve" as TargetRef, artifacts: [] };
        },
        async materialize(_facts: FactBundle, target: TargetRef): Promise<Untrusted<MaterializedArtifact[]>> {
          return brandUntrusted([
            {
              path: producedPath,
              bytes: new TextEncoder().encode("// real materialized bytes\n"),
              provenance: {
                target,
                artifact: producedPath,
                dataVersion: "v",
                seed: 0,
                path: "det",
                generator: "fake",
                sourceFacts: [],
                validators: [],
                status: "Untrusted",
                timestamp: "1970-01-01T00:00:00.000Z",
              },
            },
          ]);
        },
        cacheKey(target: TargetRef, dataVersion: string, seed: number): MaterializeKey {
          return { target, dataVersion, seed, artifactPath: "*" };
        },
      };

      const runtime = createEveRuntime({
        options: {
          mode: "subprocess",
          sandbox: "just-bash",
          codegen: { outDir: proj },
          // PRODUCTION defaults: NO `spawn`, NO `writeArtifact`. Inject only the client (creds-free).
          makeClient: () => createFakeEveClient({ healthy: true }),
          materialization,
          readiness: { maxAttempts: 5, intervalMs: 0 },
        },
        secret: fakeSecret(), // EVE_ROUTE_AUTH_TOKEN present ⇒ supervisor authHeaders is non-empty (268).
        trace: undefined,
      } as unknown as Parameters<typeof createEveRuntime>[0]);

      const handle = await runtime.boot({} as never);
      expect(handle.kind).toBe("service");
      expect((handle as { baseUrl: string }).baseUrl).toContain("/eve/v1");
      // The REAL default node:fs writer persisted the produced artifact under the temp codegen dir.
      const written = await readFile(join(proj, producedPath), "utf8");
      expect(written).toContain("real materialized bytes");
      // dispose() reaps the REAL long-lived `eve start` child via the default adapter's kill().
      await runtime.dispose(handle);
      // Give the reaped child a moment to exit + release the exe handle before tmp cleanup (Windows).
      await new Promise((r) => setTimeout(r, 150));
    } finally {
      await eve.cleanup();
      await rm(proj, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 30000);

  it("boots with the DEFAULT makeClient (the real loadEveClient arrow) when none is injected", async () => {
    // No `makeClient` injected → boot uses the default arrow `(o) => loadEveClient(o)` (runtime.ts:231),
    // which loads the REAL installed eve/client and constructs a Client at the loopback origin. We inject
    // only a trivial spawn (no real eve binary needed). The real client's health probe against an
    // unroutable loopback honestly returns not-ok, so readiness fails and boot fails LOUD — but the
    // default makeClient arrow + loadEveClient ran for real (no fabricated ready).
    const spawn: InjectedSpawn = (_command, args): SpawnedChild => {
      const isBuild = args[0] === "build";
      return {
        pid: 1,
        kill: (): boolean => true,
        on: (event, listener): void => {
          if (isBuild && event === "exit") setTimeout(() => listener(0, null), 0);
        },
      };
    };
    const runtime = createEveRuntime({
      options: {
        mode: "subprocess",
        sandbox: "just-bash",
        codegen: { outDir: ".ever-build/eve" },
        spawn, // trivial injected spawn (build exits 0; start never exits)
        // makeClient deliberately OMITTED → the real default arrow + loadEveClient run.
        readiness: { maxAttempts: 1, intervalMs: 0 },
      },
      secret: fakeSecret(),
      trace: undefined,
    } as unknown as Parameters<typeof createEveRuntime>[0]);

    await expect(runtime.boot({} as never)).rejects.toThrow(/never became.*healthy|unhealthy|unreachable/i);
  }, 30000);
});

// ===========================================================================
// Residual branch arms — each is a real, distinct, observable behavior.
// ===========================================================================

describe("request-facet — non-string intent is JSON-stringified into the turn message (frame branch)", () => {
  it("stringifies a STRUCTURED (non-string) intent as the turn message (never re-injected as a prompt)", async () => {
    let recordedMessage: string | undefined;
    const client: EveClientApi = {
      async createSession(): Promise<EveSession> {
        return {
          id: "s1",
          async *stream(opts): AsyncIterable<EveEvent> {
            recordedMessage = (opts as { message?: string }).message;
            yield { type: "result", data: { plan: { type: "page", props: {}, children: [] } } };
          },
        } as EveSession;
      },
      async health(): Promise<EveHealth> {
        return { ok: true };
      },
    };
    const facet = createEveRequestFacet(() => client);
    // A non-string intent (an object) → framePrompt takes the JSON.stringify branch.
    const intentObject = { goal: "render", section: "dashboard" };
    await facet.generate({ intent: intentObject as unknown as string });
    expect(recordedMessage).toBe(JSON.stringify(intentObject));
  });
});

describe("request-facet — aborting MID-stream surfaces no fabricated final (post-loop abort branch)", () => {
  it("returns without a `final` when the signal aborts AFTER an event but before the terminal", async () => {
    const controller = new AbortController();
    const client: EveClientApi = {
      async createSession(): Promise<EveSession> {
        return {
          id: "s1",
          async *stream(): AsyncIterable<EveEvent> {
            // First a partial; then abort BEFORE the terminal result is yielded.
            yield { type: "partial", data: { patch: { plan: { type: "fragment", props: {} } } } };
            controller.abort();
            yield { type: "result", data: { plan: { type: "page", props: {}, children: [] } } };
          },
        } as EveSession;
      },
      async health(): Promise<EveHealth> {
        return { ok: true };
      },
    };
    const facet = createEveRequestFacet(() => client);
    const kinds: string[] = [];
    for await (const d of facet.stream({ intent: "x" }, { signal: controller.signal })) {
      kinds.push((d as { kind: string }).kind);
    }
    // The partial may or may not have been observed before abort, but NO final is ever surfaced.
    expect(kinds).not.toContain("final");
  });
});

describe("runtime — boot passes NO authHeaders when the supervisor has none (empty-headers branch, 268)", () => {
  it("omits authHeaders from the resolved client when the route token is absent", async () => {
    let sawAuthHeadersKey = true;
    const spawn: InjectedSpawn = (_command, args): SpawnedChild => {
      const isBuild = args[0] === "build";
      return {
        pid: 1,
        kill: (): boolean => true,
        on: (_event, listener): void => {
          if (isBuild) queueMicrotask(() => listener(0, null));
        },
      };
    };
    const runtime = createEveRuntime({
      options: {
        mode: "subprocess",
        sandbox: "just-bash",
        codegen: { outDir: ".ever-build/eve" },
        spawn,
        makeClient: (o: { authHeaders?: Record<string, string> }) => {
          sawAuthHeadersKey = "authHeaders" in o;
          return createFakeEveClient({ healthy: true });
        },
        readiness: { maxAttempts: 1, intervalMs: 0 },
      },
      // Route token blank ⇒ supervisor.authHeaders() is {} ⇒ boot takes the empty-headers arm (268).
      secret: fakeSecret({ EVE_ROUTE_AUTH_TOKEN: "" }),
      trace: undefined,
    } as unknown as Parameters<typeof createEveRuntime>[0]);

    const handle = await runtime.boot({} as never);
    expect(handle.kind).toBe("service");
    // The resolved client was constructed WITHOUT an authHeaders key (the === 0 branch).
    expect(sawAuthHeadersKey).toBe(false);
    await runtime.dispose(handle);
  });
});

describe("supervise — residual failure-path branches (build-signal exit; dev-mode target; empty bearer)", () => {
  it("rejects with the build-step SIGNAL when `eve build` exits via a signal (runToCompletion signal arm)", async () => {
    // `eve build` exits with a signal (code null) → runToCompletion rejects with `signal <sig>` (99).
    const spawn: InjectedSpawn = (_command, args): SpawnedChild => {
      const isBuild = args[0] === "build";
      let exitListener: ((c: number | null, s: NodeJS.Signals | null) => void) | undefined;
      if (isBuild) queueMicrotask(() => exitListener?.(null, "SIGTERM"));
      return {
        pid: 1,
        kill: (): boolean => true,
        on: (_event, listener): void => {
          exitListener = listener;
        },
      };
    };
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn,
      makeClient: () => createFakeEveClient({ healthy: true }),
      resolveSecret: fakeSecret(),
      readiness: { maxAttempts: 1, intervalMs: 0 },
    });
    await expect(service.startOrAttach()).rejects.toThrow(/signal SIGTERM/);
  });

  it("names the `dev` spawn target in the failure message when a dev-mode service never becomes healthy (188)", async () => {
    // dev mode spawns a single long-lived `eve dev`; with health never ready, the spawn target is `eve dev`.
    const spawn: InjectedSpawn = (): SpawnedChild => ({
      pid: 1,
      kill: (): boolean => true,
      on: (): void => {
        // the `eve dev` watch never exits and never becomes healthy.
      },
    });
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn,
      makeClient: () => createFakeEveClient({ healthy: false }),
      resolveSecret: fakeSecret(),
      dev: true,
      readiness: { maxAttempts: 1, intervalMs: 0 },
    });
    await expect(service.startOrAttach()).rejects.toThrow(/eve dev/);
  });

  it("authHeaders() returns {} when the route token is absent (supervise empty-bearer branch, 205)", async () => {
    const spawn: InjectedSpawn = (_command, args): SpawnedChild => {
      const isBuild = args[0] === "build";
      let exitListener: ((c: number | null, s: NodeJS.Signals | null) => void) | undefined;
      if (isBuild) queueMicrotask(() => exitListener?.(0, null));
      return {
        pid: 1,
        kill: (): boolean => true,
        on: (_event, listener): void => {
          exitListener = listener;
        },
      };
    };
    const service = createSupervisedService({
      config: SUBPROCESS_CONFIG,
      projectDir: ".ever-build/eve",
      spawn,
      makeClient: () => createFakeEveClient({ healthy: true }),
      // Route token blank ⇒ absent ⇒ authHeaders() returns {} (the token === undefined arm).
      resolveSecret: fakeSecret({ EVE_ROUTE_AUTH_TOKEN: "" }),
      readiness: { maxAttempts: 1, intervalMs: 0 },
    });
    await service.startOrAttach();
    expect(service.authHeaders()).toEqual({});
  });
});

describe("health — the bounded delay handles a present vs absent abort signal cleanly (line 48 arms)", () => {
  it("completes the real interval delay with NO signal (signal?.removeEventListener short-circuits)", async () => {
    // intervalMs>0 + NO signal → delay() runs the timer and the `signal?.` optional-chains are skipped.
    let probes = 0;
    const client: EveClientApi = {
      async createSession(): Promise<EveSession> {
        throw new Error("not used");
      },
      async health(): Promise<EveHealth> {
        probes += 1;
        return { ok: probes >= 2 };
      },
    };
    const readiness = await waitForHealthy(client, {
      baseUrl: "http://127.0.0.1:43117/eve/v1",
      maxAttempts: 3,
      intervalMs: 12,
      // signal deliberately omitted → the `signal !== undefined` guard (line 55) takes its false arm.
    });
    expect(readiness.state).toBe("ready");
    expect(probes).toBe(2);
  });

  it("removes the abort listener after a real interval fires with a PRESENT (non-aborted) signal (48 truthy arm)", async () => {
    // intervalMs>0 + a PRESENT signal that is NEVER aborted → the timer fires and
    // `signal?.removeEventListener("abort", onAbort)` runs (the signal-present arm of line 48).
    const controller = new AbortController();
    let probes = 0;
    const client: EveClientApi = {
      async createSession(): Promise<EveSession> {
        throw new Error("not used");
      },
      async health(): Promise<EveHealth> {
        probes += 1;
        return { ok: probes >= 2 }; // one real delay between probe 1 and probe 2.
      },
    };
    const readiness = await waitForHealthy(client, {
      baseUrl: "http://127.0.0.1:43117/eve/v1",
      maxAttempts: 3,
      intervalMs: 12,
      signal: controller.signal, // present, never aborted → removeEventListener path runs on timer fire.
    });
    expect(readiness.state).toBe("ready");
    expect(probes).toBe(2);
  });
});

describe("manifest — a layout WITHOUT a list() enumerator declares only the root slots (false arm, 54)", () => {
  it("falls back to [] (no per-concept slots) when the layout cannot enumerate (list absent)", () => {
    // A layout view with NO `list` method → listFacts takes the `: []` arm and no tool/skill slots appear.
    const ctx = {
      layout: { where: () => undefined } as unknown,
      config: {},
      capabilities: new Set<string>(["schedules"]),
    } as Parameters<typeof declareEveManifest>[0];
    const manifest = declareEveManifest(ctx);
    // Only the always-on root artifacts — never a fabricated per-concept slot (P1).
    expect(manifest.artifacts.some((a) => a.path === "agent/agent.ts")).toBe(true);
    expect(manifest.artifacts.some((a) => a.path.startsWith("agent/tools/"))).toBe(false);
    expect(manifest.artifacts.some((a) => a.path.startsWith("agent/skills/"))).toBe(false);
  });
});

describe("request-facet — a normally-completing stream WITH a (non-aborted) signal yields a final (184 arm)", () => {
  it("reaches the post-loop terminal with a PRESENT signal that never aborts (no early return)", async () => {
    const controller = new AbortController(); // present but never aborted
    const client: EveClientApi = {
      async createSession(): Promise<EveSession> {
        return {
          id: "s1",
          async *stream(): AsyncIterable<EveEvent> {
            yield { type: "partial", data: { patch: { plan: { type: "fragment", props: {} } } } };
            yield { type: "result", data: { plan: { type: "page", props: {}, children: [] } } };
          },
        } as EveSession;
      },
      async health(): Promise<EveHealth> {
        return { ok: true };
      },
    };
    const facet = createEveRequestFacet(() => client);
    const kinds: string[] = [];
    for await (const d of facet.stream({ intent: "x" }, { signal: controller.signal })) {
      kinds.push((d as { kind: string }).kind);
    }
    // The post-loop `if (signal?.aborted) return` took the NOT-aborted arm ⇒ a final WAS surfaced.
    expect(kinds).toContain("final");
  });

  it("surfaces NO final when the signal aborts AFTER the terminal event but before the post-loop emit (184 aborted arm)", async () => {
    const controller = new AbortController();
    const client: EveClientApi = {
      async createSession(): Promise<EveSession> {
        return {
          id: "s1",
          async *stream(): AsyncIterable<EveEvent> {
            // Yield the terminal result, THEN abort, THEN end the stream. The loop records the terminal,
            // exhausts the iterator, and the POST-loop `if (signal?.aborted) return` (184) now sees true.
            yield { type: "result", data: { plan: { type: "page", props: {}, children: [] } } };
            controller.abort();
          },
        } as EveSession;
      },
      async health(): Promise<EveHealth> {
        return { ok: true };
      },
    };
    const facet = createEveRequestFacet(() => client);
    const kinds: string[] = [];
    for await (const d of facet.stream({ intent: "x" }, { signal: controller.signal })) {
      kinds.push((d as { kind: string }).kind);
    }
    // The terminal was recorded but the post-loop abort check suppressed the final (C1 honest-seam).
    expect(kinds).not.toContain("final");
  });

  it("the passthrough output schema validator returns the value verbatim (PASSTHROUGH_SCHEMA.validate)", async () => {
    // With no provider outputSchema, the facet stamps the permissive PASSTHROUGH_SCHEMA on the Output.
    // Calling its Standard-Schema validate() returns `{ value }` unchanged — the real passthrough behavior.
    const client = createFakeEveClient({ healthy: true });
    const facet = createEveRequestFacet(() => client);
    const output = await facet.generate({ intent: "x" });
    const payload = unwrap(output) as { schema: { ["~standard"]: { validate: (v: unknown) => unknown } } };
    const probe = { any: "value" };
    const result = payload.schema["~standard"].validate(probe);
    expect(result).toEqual({ value: probe });
  });
});

describe("runtime — boot default-config branches (attach default readiness; default projectDir)", () => {
  it("attach boots with the DEFAULT readiness budget when none is injected (238 arm)", async () => {
    // attach mode, NO readiness injected → boot spreads no readiness override (the === undefined arm).
    const runtime = createEveRuntime({
      options: {
        mode: "attach",
        baseUrlSecretName: "EVE_BASE_URL",
        makeClient: () => createFakeEveClient({ healthy: true }),
        // readiness deliberately OMITTED → default-budget arm (238).
      },
      secret: fakeSecret(),
      trace: undefined,
    } as unknown as Parameters<typeof createEveRuntime>[0]);
    const handle = await runtime.boot({} as never);
    expect(handle.kind).toBe("service");
    expect((handle as { baseUrl: string }).baseUrl).toContain("/eve/v1");
    await runtime.dispose(handle);
  });

  it("subprocess boots with the DEFAULT projectDir when no codegen.outDir is configured (244 arm)", async () => {
    // No codegen config → projectDir defaults to `ever.output/eve` (the ?? default arm, 244). We inject a
    // trivial spawn + fake client so no real eve binary or disk write is needed.
    const spawn: InjectedSpawn = (_command, args): SpawnedChild => {
      const isBuild = args[0] === "build";
      let exitListener: ((c: number | null, s: NodeJS.Signals | null) => void) | undefined;
      if (isBuild) queueMicrotask(() => exitListener?.(0, null));
      return {
        pid: 1,
        kill: (): boolean => true,
        on: (_event, listener): void => {
          exitListener = listener;
        },
      };
    };
    const runtime = createEveRuntime({
      options: {
        mode: "subprocess",
        sandbox: "just-bash",
        // codegen deliberately OMITTED → projectDir = "ever.output/eve" (244).
        spawn,
        makeClient: () => createFakeEveClient({ healthy: true }),
        readiness: { maxAttempts: 1, intervalMs: 0 },
      },
      secret: fakeSecret(),
      trace: undefined,
    } as unknown as Parameters<typeof createEveRuntime>[0]);
    const handle = await runtime.boot({} as never);
    expect(handle.kind).toBe("service");
    await runtime.dispose(handle);
  });

  it("subprocess boots with the DEFAULT readiness budget when none is injected (258 default arm)", async () => {
    // No `readiness` injected in subprocess mode → boot spreads no readiness override (the === undefined
    // arm at 258); the supervisor uses its default budget. The fake healthy client resolves immediately.
    const spawn: InjectedSpawn = (_command, args): SpawnedChild => {
      const isBuild = args[0] === "build";
      let exitListener: ((c: number | null, s: NodeJS.Signals | null) => void) | undefined;
      if (isBuild) queueMicrotask(() => exitListener?.(0, null));
      return {
        pid: 1,
        kill: (): boolean => true,
        on: (_event, listener): void => {
          exitListener = listener;
        },
      };
    };
    const runtime = createEveRuntime({
      options: {
        mode: "subprocess",
        sandbox: "just-bash",
        codegen: { outDir: ".ever-build/eve" },
        spawn,
        makeClient: () => createFakeEveClient({ healthy: true }),
        // readiness deliberately OMITTED → the default-budget arm (258).
      },
      secret: fakeSecret(),
      trace: undefined,
    } as unknown as Parameters<typeof createEveRuntime>[0]);
    const handle = await runtime.boot({} as never);
    expect(handle.kind).toBe("service");
    await runtime.dispose(handle);
  });

  it("subprocess boots in DEV mode (the deps.dev defined arm is spread into the supervisor, 258)", async () => {
    // `dev: true` injected → boot spreads `{ dev: true }` into the supervisor (the dev-defined arm of 258),
    // which runs a single long-lived `eve dev` watch. A fake healthy client lets boot complete.
    let sawDevCommand = false;
    const spawn: InjectedSpawn = (_command, args): SpawnedChild => {
      if (args[0] === "dev") sawDevCommand = true;
      return {
        pid: 1,
        kill: (): boolean => true,
        on: (): void => {
          // the `eve dev` watch stays up (no exit); health is gated by the fake client.
        },
      };
    };
    const runtime = createEveRuntime({
      options: {
        mode: "subprocess",
        sandbox: "just-bash",
        codegen: { outDir: ".ever-build/eve" },
        spawn,
        makeClient: () => createFakeEveClient({ healthy: true }),
        dev: true, // ⇒ the deps.dev !== undefined arm (258) + the `eve dev` watch path.
        readiness: { maxAttempts: 1, intervalMs: 0 },
      },
      secret: fakeSecret(),
      trace: undefined,
    } as unknown as Parameters<typeof createEveRuntime>[0]);
    const handle = await runtime.boot({} as never);
    expect(handle.kind).toBe("service");
    expect(sawDevCommand).toBe(true);
    await runtime.dispose(handle);
  });

  it("invokes the synthetic default TargetContext's layout.where during materialization (where@L415)", async () => {
    // Materialization ON with NO injected targetContext → the runtime synthesizes a default TargetContext
    // whose `layout.where()` returns undefined. A real materialization target queries the layout, so our
    // provider calls ctx.layout.where(...) — invoking the synthetic `where` function (covering it).
    let whereReturn: unknown = "untouched";
    const spawn: InjectedSpawn = (_command, args): SpawnedChild => {
      const isBuild = args[0] === "build";
      let exitListener: ((c: number | null, s: NodeJS.Signals | null) => void) | undefined;
      if (isBuild) queueMicrotask(() => exitListener?.(0, null));
      return {
        pid: 1,
        kill: (): boolean => true,
        on: (_event, listener): void => {
          exitListener = listener;
        },
      };
    };
    const materialization: MaterializationProvider = {
      requiredArtifacts(_target: TargetRef, ctx: TargetContext) {
        // A real target consults the layout — this invokes the synthetic default `where` (runtime.ts:415).
        whereReturn = (ctx.layout as { where: (s: unknown) => unknown }).where("agent");
        return { target: "runtime:eve" as TargetRef, artifacts: [] };
      },
      async materialize(_facts: FactBundle, _target: TargetRef): Promise<Untrusted<MaterializedArtifact[]>> {
        return brandUntrusted([]);
      },
      cacheKey(target: TargetRef, dataVersion: string, seed: number): MaterializeKey {
        return { target, dataVersion, seed, artifactPath: "*" };
      },
    };
    const runtime = createEveRuntime({
      options: {
        mode: "subprocess",
        sandbox: "just-bash",
        codegen: { outDir: ".ever-build/eve" },
        spawn,
        makeClient: () => createFakeEveClient({ healthy: true }),
        materialization,
        // targetContext OMITTED → the runtime synthesizes the default TargetContext (with the `where` fn).
        readiness: { maxAttempts: 1, intervalMs: 0 },
      },
      secret: fakeSecret(),
      trace: undefined,
    } as unknown as Parameters<typeof createEveRuntime>[0]);
    const handle = await runtime.boot({} as never);
    expect(handle.kind).toBe("service");
    // The synthetic `where` ran and returned undefined (its honest no-op result).
    expect(whereReturn).toBeUndefined();
    await runtime.dispose(handle);
  });
});
