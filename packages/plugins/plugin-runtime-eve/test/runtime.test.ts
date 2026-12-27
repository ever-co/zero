/**
 * @ever-zero/plugin-runtime-eve · test/runtime.test.ts — RED-first over `EveRuntimeProvider ⊨ RuntimeProvider`.
 *
 * Role under test: the runtime the plugin registers behind the 035 `AgentRuntimeRef`. It implements the
 *   LANDED `RuntimeProvider` (capabilities, boot/attach/teardown, `requestFacet`, optional sessions/
 *   channels/schedules facets) AND the contract's additive `EveRuntime` surface (`run`/`stream`/
 *   `dispose`). The run mode is resolved ONCE at boot from `RuntimeCtx.options` and the run path is
 *   identical across modes — `boot` dispatches to `service/supervise` (subprocess) or `service/attach`
 *   (attach/remote). `requestFacet` returns the `eve/client`-backed `AgentProvider` (Untrusted Output).
 *
 * FR/CON: FR-001/FR-008/FR-009/FR-010 (provide the seam; request path + lifecycle + run modes),
 *   FR-013 (honest capabilities per mode), FR-014/P6 (Untrusted output), NFR-008 (idempotent teardown).
 *
 * TDD: these assertions are RED until T030 lands the runtime behavior (the U1 stubs throw
 *   NotImplementedError). Creds-free + offline: every service is driven by the SCRIPTED FAKE
 *   EveClientApi / an INJECTED spawn / by-name fakeSecret — no real `eve start`, no network, no model.
 */

import { describe, expect, it, vi } from "vitest";

import type {
  AgentProvider,
  Delta,
  Output,
  RuntimeCtx,
  RuntimeHandle,
} from "@ever-zero/core";

import { EveRuntimeProvider, createEveRuntime } from "../src/runtime.js";
import type { EveClientApi, EveClientOptions } from "../src/service/eve-client.js";
import {
  createFakeEveClient,
  fakeSecret,
  fakeEveOptions,
} from "./fixtures/eve.js";

// ---------------------------------------------------------------------------
// Helpers: build a creds-free RuntimeCtx whose options carry injected service deps.
// ---------------------------------------------------------------------------

/** A spy spawn that records calls + returns a never-exiting child (the supervised long-lived one). */
function recordingSpawn() {
  const calls: { command: string; args: readonly string[] }[] = [];
  const spawn = (
    command: string,
    args: readonly string[],
  ): { kill: (s?: NodeJS.Signals) => boolean; on: (e: "exit", l: (c: number | null) => void) => void } => {
    calls.push({ command, args });
    let exitListener: ((c: number | null) => void) | undefined;
    // `eve build` must exit 0 so the supervisor proceeds to `eve start`; `eve start`/`eve dev` stay up.
    if (args[0] === "build") {
      queueMicrotask(() => exitListener?.(0));
    }
    return {
      kill: vi.fn(() => true),
      on: (_e, l) => {
        exitListener = l as (c: number | null) => void;
      },
    };
  };
  return { spawn, calls };
}

/**
 * Build a creds-free `RuntimeCtx` for `boot`. The runtime resolves the run mode from `options` and
 * MUST accept INJECTED service deps (spawn + makeClient) so the suite stays offline — the exact
 * injection seam is part of the runtime's contract under build (T030).
 */
function fakeBootCtx(
  overrides: {
    options?: Record<string, unknown>;
    secret?: (name: string) => string | undefined;
    spawn?: ReturnType<typeof recordingSpawn>["spawn"];
    makeClient?: (o: EveClientOptions) => EveClientApi | Promise<EveClientApi>;
    client?: EveClientApi;
    readiness?: { maxAttempts?: number; intervalMs?: number };
  } = {},
): RuntimeCtx {
  const client = overrides.client ?? createFakeEveClient();
  const makeClient = overrides.makeClient ?? (() => client);
  const readiness = overrides.readiness ?? { maxAttempts: 1, intervalMs: 0 };
  const baseOptions = overrides.options ?? { ...fakeEveOptions };
  return {
    options: {
      ...baseOptions,
      // Injected, offline service deps the runtime threads into service/supervise|attach (T030).
      spawn: overrides.spawn ?? recordingSpawn().spawn,
      makeClient,
      readiness,
    },
    secret: overrides.secret ?? fakeSecret(),
  };
}

// ---------------------------------------------------------------------------
// Construction + capabilities (honest per mode; FR-013).
// ---------------------------------------------------------------------------

describe("EveRuntimeProvider — construction + honest capabilities (FR-013)", () => {
  it("createEveRuntime returns an EveRuntimeProvider instance", () => {
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    expect(runtime).toBeInstanceOf(EveRuntimeProvider);
  });

  it("capabilities are request-always; sessions/channels provided; schedules mode-aware (subprocess)", () => {
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    const caps = runtime.capabilities;
    expect(caps.request).toBe(true);
    expect(caps.sessions.provided).toBe(true);
    expect(caps.channels.provided).toBe(true);
    expect(caps.schedules.provided).toBe(true);
    // subprocess fires schedules via the Ever Zero-supervised runner (CL-4).
    if (caps.schedules.provided) {
      expect(caps.schedules.detail?.["firedBy"]).toBe("ever-supervised");
    }
  });

  it("capabilities report host-fired schedules under attach (CL-4)", () => {
    const runtime = createEveRuntime({
      options: { mode: "attach" },
      secret: fakeSecret(),
    });
    const caps = runtime.capabilities;
    if (caps.schedules.provided) {
      expect(caps.schedules.detail?.["firedBy"]).toBe("host");
    }
  });
});

// ---------------------------------------------------------------------------
// Lifecycle: boot/attach/teardown — subprocess + attach modes (FR-008/009/010).
// ---------------------------------------------------------------------------

describe("EveRuntimeProvider — lifecycle (boot/attach/teardown), run mode resolved once at boot", () => {
  it("subprocess boot supervises `eve build`+`eve start` and returns a service handle", async () => {
    const { spawn, calls } = recordingSpawn();
    // The injected deps are resolved ONCE at construction (the run mode/deps are not re-decided).
    const ctx = fakeBootCtx({ spawn });
    const runtime = createEveRuntime(ctx);
    const handle: RuntimeHandle = await runtime.boot(ctx);
    expect(handle.kind).toBe("service");
    expect(handle.baseUrl).toContain("/eve/v1");
    // The supervisor ran `eve build` then `eve start` (the default subprocess path).
    expect(calls.map((c) => c.args[0])).toEqual(["build", "start"]);
  });

  it("attach boot connects to EVE_BASE_URL (by name) and spawns NOTHING", async () => {
    const { spawn, calls } = recordingSpawn();
    const runtime = createEveRuntime(fakeBootCtx({ options: { mode: "attach" }, spawn }));
    const handle = await runtime.boot(
      fakeBootCtx({ options: { mode: "attach" }, spawn }),
    );
    expect(handle.kind).toBe("service");
    // attach reads EVE_BASE_URL from the by-name secret accessor; the fake provides /eve/v1.
    expect(handle.baseUrl).toContain("/eve/v1");
    expect(calls).toHaveLength(0);
  });

  it("attach with an ABSENT EVE_BASE_URL fails LOUD (no fabricated URL, FR-007)", async () => {
    const runtime = createEveRuntime(
      fakeBootCtx({ options: { mode: "attach" }, secret: fakeSecret({ EVE_BASE_URL: "" }) }),
    );
    await expect(
      runtime.boot(
        fakeBootCtx({ options: { mode: "attach" }, secret: fakeSecret({ EVE_BASE_URL: "" }) }),
      ),
    ).rejects.toThrow(/EVE_BASE_URL|absent|fabricate/i);
  });

  it("teardown is idempotent (safe to call twice; NFR-008)", async () => {
    const { spawn } = recordingSpawn();
    const runtime = createEveRuntime(fakeBootCtx({ spawn }));
    const handle = await runtime.boot(fakeBootCtx({ spawn }));
    await expect(runtime.teardown(handle)).resolves.toBeUndefined();
    await expect(runtime.teardown(handle)).resolves.toBeUndefined();
  });

  it("dispose aliases teardown (idempotent)", async () => {
    const { spawn } = recordingSpawn();
    const runtime = createEveRuntime(fakeBootCtx({ spawn }));
    const handle = await runtime.boot(fakeBootCtx({ spawn }));
    await expect(runtime.dispose(handle)).resolves.toBeUndefined();
  });

  it("attach() over a booted handle resolves (wire optional facets)", async () => {
    const { spawn } = recordingSpawn();
    const runtime = createEveRuntime(fakeBootCtx({ spawn }));
    const handle = await runtime.boot(fakeBootCtx({ spawn }));
    await expect(runtime.attach(handle)).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Request path: requestFacet returns an AgentProvider over the running service (Untrusted Output).
// ---------------------------------------------------------------------------

describe("EveRuntimeProvider — request path (requestFacet → AgentProvider; Untrusted Output, P6)", () => {
  it("requestFacet(handle) returns an AgentProvider whose generate yields an Untrusted Output", async () => {
    const client = createFakeEveClient();
    const { spawn } = recordingSpawn();
    const runtime = createEveRuntime(fakeBootCtx({ spawn, client }));
    const handle = await runtime.boot(fakeBootCtx({ spawn, client }));
    const facet: AgentProvider = runtime.requestFacet(handle);
    expect(typeof facet.generate).toBe("function");
    const out: Output = await facet.generate("render the home page");
    // Output is born Untrusted — the brand is a runtime no-op but the contract holds (P6).
    expect(out).toBeDefined();
    expect(out.plan).toBeDefined();
  });

  it("the runtime.run/stream aliases drive ONE Eve turn (same shapes as the facet)", async () => {
    const client = createFakeEveClient();
    const { spawn } = recordingSpawn();
    const runtime = createEveRuntime(fakeBootCtx({ spawn, client }));
    await runtime.boot(fakeBootCtx({ spawn, client }));
    const out = await runtime.run("hello");
    expect(out.plan).toBeDefined();

    const deltas: Delta[] = [];
    for await (const d of runtime.stream("hello")) deltas.push(d);
    expect(deltas.some((d) => d.kind === "final")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Optional facets: channels/schedules surface honest descriptors; requiredArtifacts hands off (037).
// ---------------------------------------------------------------------------

describe("EveRuntimeProvider — optional facets + materialization hand-off", () => {
  it("exposes a channels facet listing Eve's eight inbound channels (035 ChannelFacet)", () => {
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    expect(runtime.channels).toBeDefined();
    expect(runtime.channels?.list()).toHaveLength(8);
  });

  it("exposes a schedules facet (empty when none declared)", () => {
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    expect(runtime.schedules).toBeDefined();
    expect(runtime.schedules?.list()).toHaveLength(0);
  });

  it("exposes a sessions facet (Eve owns durable conversations)", () => {
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    expect(runtime.sessions).toBeDefined();
    expect(typeof runtime.sessions?.openSession).toBe("function");
  });

  it("requiredArtifacts declares the Eve agent/ manifest (035 hand-off; never generates)", () => {
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    // The 035 hand-off shape: an opaque ArtifactTarget in, a RequiredArtifactsManifest out.
    const manifest = runtime.requiredArtifacts?.({ name: "runtime:eve" });
    expect(manifest?.target.name).toBe("runtime:eve");
    expect(manifest?.artifacts.some((a) => a.path === "agent/agent.ts")).toBe(true);
  });
});
