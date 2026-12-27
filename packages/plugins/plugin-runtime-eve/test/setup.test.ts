/**
 * @ever-zero/plugin-runtime-eve · test/setup.test.ts — U1 (setup) invariants (T001–T005).
 *
 * This is the setup unit's TDD anchor. It asserts the SCAFFOLD is correct + GREEN:
 *   1. the package resolves + exposes its public surface (default plugin + named exports);
 *   2. the plugin PROVIDES the @ever-zero/core `AgentRuntimeRef` seam, is OPT-IN (mints no token of its
 *      own; `definePlugin` identity), and is ADDITIVE (re-exports the landed token, removes nothing);
 *   3. the vendored contract types resolve (one shared source of types for tests + impl);
 *   4. the seam stubs are RED-by-design — they throw the typed {@link NotImplementedError} (the later
 *      build units make each green); a stub never fabricates a fake result (honest-seams);
 *   5. the creds-free fixtures construct + the FAKE `eve/client` emits the scripted `/eve/v1` stream
 *      + a health response WITHOUT `eve` installed (offline, NFR-009).
 *
 * The deeper FR/edge behavior (parse/needs/manifest/facet/supervise/attach/...) is owned by the
 * Phase B test files authored against these stubs in later units; this file only proves the setup.
 */

import { describe, expect, it } from "vitest";
import { AgentRuntimeRef } from "@ever-zero/core";

import plugin, {
  PLUGIN_NAME,
  VERSION,
  EVE_RUNTIME,
  EVE_NEEDS,
  EVE_TARGET_ID,
  EVE_CHANNEL_NAMES,
  EVE_SPAN_NAMES,
  DEFAULT_BASE_URL_SECRET,
  EveConfigSchema,
  eveRuntimeProvider,
  createEveRuntime,
  EveRuntimeProvider,
  parseEveConfig,
  assertNoInlineSecret,
  needsFor,
  declareEveManifest,
  EVE_REQUIRED_ARTIFACTS,
  eveArtifactStatus,
  capabilitiesFor,
  eveChannelDescriptors,
  bridgeEveChannels,
  eveScheduleDescriptors,
  eveConnectionDescriptors,
  emitRuntimeSpan,
  createSupervisedService,
  createAttachedService,
  waitForHealthy,
  loadEveClient,
} from "../src/index.js";

import {
  createFakeEveClient,
  createLoopbackService,
  createRecordingSpanSink,
  fakeSecret,
  fakeEveSelection,
  fakeEveOptions,
  SCRIPTED_EVE_EVENTS,
} from "./fixtures/eve.js";
import {
  FACTS_DIR,
  createFakeLayout,
  createFakeTargetContext,
  createFakeMaterializationProvider,
} from "./fixtures/materialize.js";
import { existsSync } from "node:fs";

// --- 1. public surface resolves --------------------------------------------------

describe("U1 setup — public surface", () => {
  it("exposes the package identity exports", () => {
    expect(PLUGIN_NAME).toBe("@ever-zero/plugin-runtime-eve");
    expect(typeof VERSION).toBe("string");
    expect(EVE_RUNTIME).toBe(AgentRuntimeRef.id);
    expect(EVE_RUNTIME).toBe("@ever-zero/core:agent-runtime");
    expect(EVE_TARGET_ID).toBe("runtime:eve");
    expect(DEFAULT_BASE_URL_SECRET).toBe("EVE_BASE_URL");
    expect(EveConfigSchema.$id).toContain("plugin-runtime-eve.schema.json");
  });

  it("declares Eve's eight inbound channels + the structural span names", () => {
    expect(EVE_CHANNEL_NAMES).toHaveLength(8);
    expect(EVE_CHANNEL_NAMES).toContain("slack");
    expect(EVE_CHANNEL_NAMES).toContain("github");
    expect(EVE_SPAN_NAMES.boot).toBe("runtime.eve.boot");
  });
});

// --- 2. provides the seam, opt-in + additive ------------------------------------

describe("U1 setup — provides the @ever-zero/core AgentRuntimeRef seam (opt-in, additive)", () => {
  it("the default export is the definePlugin value (identity), named @ever-zero/plugin-runtime-eve", () => {
    expect(plugin.name).toBe("@ever-zero/plugin-runtime-eve");
    expect(plugin.provides).toBeDefined();
  });

  it("PROVIDES the landed @ever-zero/core runtime token (mints nothing of its own)", () => {
    const [registration] = plugin.provides ?? [];
    expect(registration).toBe(eveRuntimeProvider);
    expect(registration?.ref).toBe(AgentRuntimeRef);
    expect(registration?.lifetime).toBe("singleton");
  });

  it("is opt-in: the package exports no default-set registration + binds exactly one ref", () => {
    expect(plugin.provides).toHaveLength(1);
  });

  it("createEveRuntime returns an EveRuntimeProvider instance (the seam under build)", () => {
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    expect(runtime).toBeInstanceOf(EveRuntimeProvider);
  });
});

// --- 3. vendored contract + fixtures resolve ------------------------------------

describe("U1 setup — fixtures construct offline (no eve installed)", () => {
  it("the FAKE eve/client emits the scripted /eve/v1 stream + a health response", async () => {
    const client = createFakeEveClient();
    const health = await client.health();
    expect(health.ok).toBe(true);
    expect(client.healthChecks).toBe(1);

    const session = await client.createSession();
    expect(client.openedSessions).toContain(session.id);

    const seen: string[] = [];
    for await (const event of session.stream({ message: "hello" })) {
      seen.push(event.type);
    }
    expect(seen).toEqual(SCRIPTED_EVE_EVENTS.map((e) => e.type));
    expect(seen.at(-1)).toBe("result");
  });

  it("the unhealthy fake client reports ok:false (honest, never thrown-as-ready)", async () => {
    const client = createFakeEveClient({ healthy: false });
    expect((await client.health()).ok).toBe(false);
  });

  it("the loopback service records lifecycle (no real eve start)", async () => {
    const service = createLoopbackService();
    expect(service.started).toBe(false);
    await service.startOrAttach();
    expect(service.started).toBe(true);
    await service.stop();
    expect(service.stopped).toBe(true);
    expect(service.baseUrl).toContain("/eve/v1");
  });

  it("the recording SpanSink captures emitted spans", () => {
    const sink = createRecordingSpanSink();
    sink.emit("runtime.eve.boot", { mode: "subprocess" });
    expect(sink.spans).toHaveLength(1);
    expect(sink.spans[0]?.name).toBe("runtime.eve.boot");
  });

  it("by-name secrets resolve; absent + blank ⇒ undefined (NFR-002)", () => {
    const secret = fakeSecret({ BLANK_CRED: "   " });
    expect(secret("AI_GATEWAY_API_KEY")).toBe("fake-model-key");
    expect(secret("DOES_NOT_EXIST")).toBeUndefined();
    expect(secret("BLANK_CRED")).toBeUndefined();
  });

  it("fakeEveSelection selects the eve token + carries the eve: options block", () => {
    expect(fakeEveSelection.token).toBe("eve");
    expect(fakeEveSelection.options.mode).toBe("subprocess");
  });

  it("the code-free facts fixture exists on disk (P1 — no code in the data repo)", () => {
    expect(existsSync(`${FACTS_DIR}/instructions.md`)).toBe(true);
    expect(existsSync(`${FACTS_DIR}/tools/search.yaml`)).toBe(true);
    expect(existsSync(`${FACTS_DIR}/skills/triage/SKILL.md`)).toBe(true);
  });

  it("the fake ProjectLayout resolves present facts + reports absent ones", () => {
    const layout = createFakeLayout();
    expect(layout.where("instructions", "instructions")).toContain("instructions");
    expect(layout.where("tool", "search")).toContain("search");
    expect(layout.where("tool", "missing")).toBeUndefined();
  });

  it("the fake MaterializationProvider records a manifest + returns Untrusted stub artifacts", async () => {
    // A trivial deterministic manifest (the Eve target's declareManifest lands in T020).
    const ctx = createFakeTargetContext();
    const provider = createFakeMaterializationProvider(() => ({
      target: "runtime:eve",
      artifacts: [
        {
          path: "agent/instructions.md",
          kind: "instructions",
          generatorHint: "deterministic",
          required: true,
          sourceFacts: [{ source: "instructions", key: "instructions" }],
        },
      ],
    }));
    const manifest = provider.requiredArtifacts("runtime:eve", ctx);
    expect(provider.lastManifest).toBe(manifest);
    expect(provider.requestedTargets).toEqual(["runtime:eve"]);

    const built = await provider.materialize({ entries: new Map() }, "runtime:eve");
    // Untrusted brand is erased at runtime; the value is the array of stub artifacts.
    expect(built).toHaveLength(1);
    expect(built[0]?.path).toBe("agent/instructions.md");
    expect(built[0]?.provenance.status).toBe("Untrusted");
  });
});

// --- 4. seam stubs are RED by design (typed NotImplemented; honest-seams) --------

describe("U1 setup — seam stubs throw NotImplementedError (RED until later units; honest-seams)", () => {
  const ctx = createFakeTargetContext();

  it("config is IMPLEMENTED (U2 landed config.ts; covered by config.test.ts)", () => {
    // U2 retired the config stubs; parse/validate now lands a typed config (no NotImplemented).
    expect(parseEveConfig({}).mode).toBe("subprocess");
    expect(() => assertNoInlineSecret("AI_GATEWAY_API_KEY")).not.toThrow();
  });

  it("needs + capabilities are IMPLEMENTED (U2 landed needs.ts; U3 landed capabilities.ts)", () => {
    const config = { mode: "subprocess", sandbox: "just-bash", commitGenerated: false } as const;
    // U2 retired the needs stub; the per-mode grant is real now (covered by needs.test.ts).
    expect(needsFor(config).secrets ?? []).toContain("AI_GATEWAY_API_KEY");
    // U3 retired the capabilities stub; the per-mode honest descriptor is real (capabilities.test.ts).
    expect(capabilitiesFor(config).request).toBe(true);
  });

  it("manifest + the 037 hand-off are IMPLEMENTED (U2 manifest.ts; U3 materialize-handoff.ts)", () => {
    // U2 retired the manifest stubs; declareEveManifest/EVE_REQUIRED_ARTIFACTS now build the
    // real manifest. U3 retired the hand-off stub; eveArtifactStatus reports typed pending
    // (covered by manifest.test.ts + materialize-handoff.test.ts).
    expect(declareEveManifest(ctx).target).toBe("runtime:eve");
    expect(EVE_REQUIRED_ARTIFACTS(ctx).target).toBe("runtime:eve");
    expect(eveArtifactStatus({ ctx }).state).toBe("pending");
  });

  it("channels / schedules / connections + trace are IMPLEMENTED (U6 + U8 landed)", () => {
    const config = { mode: "subprocess", sandbox: "just-bash", commitGenerated: false } as const;
    // U6 retired the channels/schedules/connections stubs (covered by channels.test.ts): the facets
    // now derive honest descriptors PURE over the resolved config.
    expect(eveChannelDescriptors(config)).toHaveLength(8);
    expect(() => bridgeEveChannels(config, { register: () => undefined })).not.toThrow();
    expect(eveScheduleDescriptors(config)).toHaveLength(0);
    expect(eveConnectionDescriptors(config)).toHaveLength(0);
    // U8 retired the trace stub (covered by trace.test.ts): emit is a no-op against an undefined sink,
    // and records a structural span against a wired sink. No longer NotImplemented.
    expect(() => emitRuntimeSpan(undefined, EVE_SPAN_NAMES.boot)).not.toThrow();
  });

  it("the service supervisors + health probe are implemented (U4 landed)", async () => {
    const noopClient = () => createFakeEveClient();
    // U4 retired the supervise/attach/health stubs: the factories now return live supervisors and
    // waitForHealthy gates ready on the real /eve/v1 health (covered by supervise/attach/health.test).
    const supervisor = createSupervisedService({
      config: { mode: "subprocess", sandbox: "just-bash", commitGenerated: false },
      projectDir: ".ever-build/eve",
      spawn: () => ({ kill: () => true, on: () => undefined }),
      makeClient: noopClient,
      resolveSecret: fakeSecret(),
    });
    expect(typeof supervisor.startOrAttach).toBe("function");

    const attached = createAttachedService({
      config: { mode: "attach", sandbox: "just-bash", commitGenerated: false },
      makeClient: noopClient,
      resolveSecret: fakeSecret(),
    });
    expect(typeof attached.startOrAttach).toBe("function");

    const readiness = await waitForHealthy(createFakeEveClient(), {
      baseUrl: "http://x/eve/v1",
      maxAttempts: 1,
      intervalMs: 0,
    });
    expect(readiness.state).toBe("ready");

    // loadEveClient lazy-loads the OPTIONAL `eve/client`: it either adapts the real client to the
    // narrow EveClientApi (when the dep resolves) or surfaces a typed EveClientUnavailableError
    // (NFR-006) — never a generic crash, never an Eve shim.
    try {
      const adapted = await loadEveClient({ baseUrl: "http://x/eve/v1" });
      expect(typeof adapted.health).toBe("function");
      expect(typeof adapted.createSession).toBe("function");
    } catch (err) {
      expect((err as Error).name).toBe("EveClientUnavailableError");
      expect((err as Error).message).toMatch(/eve\/client/i);
    }
  });

  it("the EveRuntimeProvider lifecycle members are IMPLEMENTED (U7 landed runtime.ts)", () => {
    // U7 retired the runtime stubs: capabilities/boot/teardown/requestFacet + the facets are real now
    // (covered by runtime.test.ts). The capabilities getter returns the honest per-mode descriptor.
    const runtime = createEveRuntime({ options: { ...fakeEveOptions }, secret: fakeSecret() });
    expect(runtime.capabilities.request).toBe(true);
    expect(runtime.capabilities.sessions.provided).toBe(true);
  });
});

void EVE_NEEDS;
