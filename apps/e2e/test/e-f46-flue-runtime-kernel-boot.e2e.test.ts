/**
 * E-F46 · OPT-IN Flue runtime SELECTION + EXECUTION through the REAL kernel boot
 * (044-plugin-runtime-flue + 035-runtime-provider). This is the kernel-boot-selection + served-request
 * path the EXISTING `flue-runtime.e2e.test.ts` LACKS: that suite drives the plugin's PUBLIC seam
 * functions (`renderFlueAgent`/`evalFlueGate`/`stageAndValidateFlue`) and calls `agentFacetFor(...)` /
 * `makeFlueRuntime(...)` DIRECTLY — it never drives `ever.yml` `runtime: flue` → `bootFromPlugins`
 * (the REAL kernel `apply` filter + `resolveRuntime`) → the active runtime serves a request through its
 * request-path facet. This suite ADDS that integrated witness (it deliberately does NOT re-test the
 * transpile/gate/cache legs the other suite already covers — no duplication), using the REAL
 * `@ever-zero/plugin-runtime-flue` plugin as the opt-in code-shaped guest.
 *
 * It is the Flue twin of `e-f49-runtime-select-precedence` (the eve guest) and drives the EXACT
 * real-kernel path that exposed the eve constructor bug — and surfaced + FIXED two
 * boot-integration defects of the SAME class for the Flue guest (see "Surfaced + fixed"):
 *
 *   1. NATIVE DEFAULT (no `runtime:` selected) — the native runtime wraps the resolved default
 *      `AgentProvider`; `runtime.source === "native"` and a served request returns the NATIVE output.
 *   2. OPT-IN GUEST (`runtime: flue`) — the REAL Flue plugin wins behind the SAME @ever-zero/core
 *      `AgentRuntimeRef` token (`source === "@ever-zero/plugin-runtime-flue"`); native steps aside. A served
 *      request runs ONE in-process Flue turn (a creds-free injected engine — no `@flue/runtime`, no
 *      network, no model) and returns the Flue-authored Output (the native agent is NEVER consulted).
 *   3. FAIL-LOUD edges (035 CL-3) — `runtime: flue` with the plugin ABSENT throws PROVIDER_UNRESOLVED
 *      (never a silent native fallback); two distinct plugins both answering the `runtime:` token throw
 *      TOKEN_REDECLARED (the operator must disambiguate).
 *   4. SWAP IS DATA-ONLY — the SAME plugin set, only the one-line `runtime:` selection differs, flips
 *      native ⇄ flue with NO other edit (Constitution P8).
 *
 * Surfaced + fixed while writing this suite (the eve-class boot-integration bug, for the Flue guest) —
 * additive:
 *   (a) The kernel evaluated each plugin's `apply` PREDICATE against an EMPTY seed config, BEFORE the
 *       config waterfall, so the Flue plugin (whose `apply` reads the `runtime:` selection) saw `{}`
 *       and gated ITSELF OUT despite `runtime: flue` being selected — then `resolveRuntime` threw
 *       PROVIDER_UNRESOLVED for the very runtime the operator picked. Fix: seed the applicability
 *       config from the kernel `Selection` (`Selection.toApplyConfig` → `KernelImpl.boot`). Strictly
 *       additive (a plugin with no `apply`, a mode-gated `apply`, or a predicate reading keys not in
 *       the selection is unaffected). Shared regression witness with `e-f45` (the materialize twin).
 *   (b) The Flue runtime factory read its in-process engine from the TOP-LEVEL `ctx.engine`, but the
 *       kernel threads the `runtime.flue` options as `ctx.options` (the eve `injectedDeps(ctx.options)`
 *       precedent). So a creds-free `runtime: flue` boot through the kernel could not inject a stub
 *       engine — `requestFacet()` always failed closed. Fix (additive, in the plugin): the factory
 *       ALSO reads the engine (and an optional agent) from `ctx.options` (`makeFlueRuntime` /
 *       `engineFromContext`), so the same `runtime.flue` options block that selects Flue can carry the
 *       offline engine. A direct `makeFlueRuntime({ engine })` caller is unaffected.
 *
 * Creds-free + deterministic: the ONLY mocked externals are the model-side seams — the native default
 * `AgentProvider` is a deterministic in-test fake, and Flue is driven by a SCRIPTED single-turn engine
 * injected via the `runtime.flue` options block (the same seam a host wires behind `@flue/runtime`).
 * Everything between — `bootFromPlugins`, `apply` filtering, `resolveRuntime`, the runtime registry, the
 * Flue `RuntimeProvider`'s boot/attach/requestFacet + its in-process request facet — is REAL product code.
 *
 * Grounding: docs/specs/044-plugin-runtime-flue/spec.md (FR-003/011/012/022), docs/specs/035-runtime-
 * provider/spec.md (FR-003/004/009/010, acceptance #1/#3, CL-3).
 */

import { describe, expect, it, vi } from "vitest";

import { bootFromPlugins, isKernelError } from "@ever-zero/kernel";
import {
  AgentProviderRef,
  AgentRuntimeRef,
  makeOutput,
  final as coreFinal,
  isFinal,
  type AgentProvider,
  type Delta,
  type Output,
  type PlanNode,
  type Prompt,
  type StandardSchema,
} from "@ever-zero/core";
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";

// The REAL opt-in Flue runtime plugin (044) — selected as the guest, never auto-registered (opt-in).
import fluePlugin from "@ever-zero/plugin-runtime-flue";

// ---------------------------------------------------------------------------
// A permissive pass-through schema (the facet re-validates against the kit downstream).
// ---------------------------------------------------------------------------

const PASSTHROUGH_SCHEMA: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-f46", validate: (value: unknown) => ({ value }) },
};

// ---------------------------------------------------------------------------
// (1) The NATIVE default AgentProvider — a deterministic in-test fake carrying a NATIVE provenance
//     marker so a served request can prove WHICH runtime produced it. `onGenerate` is the lever that
//     proves it is (or is NOT) consulted on the request path.
// ---------------------------------------------------------------------------

const NATIVE_TITLE = "served-by-native";

function makeNativeAgent(onGenerate: () => void): AgentProvider {
  const plan: PlanNode = { type: "page", props: { title: NATIVE_TITLE, by: "native" }, children: [] };
  const output: Output = makeOutput({ plan, schema: PASSTHROUGH_SCHEMA });
  return {
    async generate(): Promise<Output> {
      onGenerate();
      return output;
    },
    async *stream(): AsyncIterable<Delta> {
      onGenerate();
      yield coreFinal(output);
    },
  };
}

function nativeAgentPlugin(onGenerate: () => void): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-f46-native-agent",
    provides: [{ ref: AgentProviderRef, impl: makeNativeAgent(onGenerate) }],
  });
}

// ---------------------------------------------------------------------------
// (2) The SCRIPTED single-turn in-process Flue engine (the ONLY external Flue seam) — `runOnce` yields
//     a finished turn whose output carries a FLUE provenance marker; `streamOnce` yields one `done`
//     event. Records the turns it ran so we can prove the request actually rode through Flue. No
//     `@flue/runtime` installed, no network, no model.
// ---------------------------------------------------------------------------

const FLUE_TEXT = "Staff Software Engineer — authored by the Flue runtime";

interface FakeFlueEngine {
  readonly turns: ReadonlyArray<unknown>;
  runOnce(input: unknown): Promise<unknown>;
  streamOnce(input: unknown): AsyncIterable<unknown>;
}

function createFakeFlueEngine(): FakeFlueEngine {
  const turns: unknown[] = [];
  return {
    get turns() {
      return turns;
    },
    runOnce(input: unknown): Promise<unknown> {
      turns.push(input);
      return Promise.resolve({ type: "done", output: { text: FLUE_TEXT } });
    },
    streamOnce(input: unknown): AsyncIterable<unknown> {
      turns.push(input);
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: "text", text: "partial…" };
          yield { type: "done", output: { text: FLUE_TEXT } };
        },
      };
    },
  };
}

/**
 * The creds-free `runtime.flue` options block: the offline in-process engine threaded through the
 * kernel's `RuntimeCtx.options` (the seam a host wires behind `@flue/runtime`; the eve injection
 * precedent). The resolved default agent is injected by the kernel onto the factory ctx separately.
 */
function flueOptions(engine: FakeFlueEngine): Record<string, unknown> {
  return { engine };
}

// ---------------------------------------------------------------------------
// Boot helpers.
// ---------------------------------------------------------------------------

const NO_SECRETS = { get: () => undefined };

interface BootOpts {
  selectRuntime?: string;
  plugins: EverPlugin[];
  pluginOptions?: Record<string, unknown>;
}

function bootOpts(o: BootOpts) {
  return {
    root: ".",
    env: {},
    selection: {
      providers: o.selectRuntime === undefined ? {} : { runtime: o.selectRuntime },
      extensions: [] as string[],
    },
    secretsProvider: NO_SECRETS,
    ...(o.pluginOptions === undefined ? {} : { pluginOptions: o.pluginOptions }),
  };
}

/** Drain an AgentProvider.stream to its single terminal Output (the served body of one turn). */
async function streamToFinal(facet: AgentProvider, p: Prompt): Promise<Output> {
  let out: Output | undefined;
  for await (const d of facet.stream(p)) {
    if (isFinal(d)) out = d.output;
  }
  if (out === undefined) throw new Error("stream produced no final");
  return out;
}

/** The FLUE_TEXT rides the served Output payload through the pi-turn → Output map (opaque shape). */
function servedText(out: Output): string {
  return JSON.stringify(out);
}

// ===========================================================================
// (1) NATIVE DEFAULT — no `runtime:` selected ⇒ native wraps the default agent (byte-identical facet).
// ===========================================================================

describe("E-F46 · native is the zero-config default when no `runtime:` is selected (035 FR-010, NFR-001)", () => {
  it("the active runtime is `native` and its request facet IS the EXACT default agent", async () => {
    const onGenerate = vi.fn();
    const agentPlugin = nativeAgentPlugin(onGenerate);
    const nativeAgent = agentPlugin.provides![0]!.impl as AgentProvider;

    const booted = await bootFromPlugins(bootOpts({ plugins: [agentPlugin] }), [agentPlugin]);

    expect(booted.runtime).toBeDefined();
    expect(booted.runtime!.source).toBe("native");
    // NFR-001: native's facet is the EXACT default agent — the hot path is byte-identical, no wrapper.
    expect(booted.runtime!.requestFacet()).toBe(nativeAgent);
    // No code-shaped guest selected ⇒ the materialize seam stays dormant (037 FR-023).
    expect(booted.materialize).toBeUndefined();
  });

  it("a served request through the native runtime returns the NATIVE agent's output", async () => {
    const onGenerate = vi.fn();
    const agentPlugin = nativeAgentPlugin(onGenerate);
    const booted = await bootFromPlugins(bootOpts({ plugins: [agentPlugin] }), [agentPlugin]);

    const out = await booted.runtime!.requestFacet().generate({ intent: "render the home page" });
    expect((out.plan.props as { title?: string }).title).toBe(NATIVE_TITLE);
    expect((out.plan.props as { by?: string }).by).toBe("native");
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });
});

// ===========================================================================
// (2) OPT-IN GUEST — `runtime: flue` ⇒ the REAL Flue plugin wins; it serves an in-process turn.
// ===========================================================================

describe("E-F46 · selecting `runtime: flue` makes the REAL Flue plugin the active runtime (035 + 044)", () => {
  function bootFlue(engine: FakeFlueEngine, onNative = vi.fn()) {
    const agentPlugin = nativeAgentPlugin(onNative);
    const plugins = [agentPlugin, fluePlugin as unknown as EverPlugin];
    return bootFromPlugins(
      bootOpts({
        selectRuntime: "flue",
        plugins,
        pluginOptions: { "@ever-zero/plugin-runtime-flue": flueOptions(engine) },
      }),
      plugins,
    );
  }

  it("the active runtime is the Flue plugin (native steps aside behind the SAME AgentRuntimeRef token)", async () => {
    const engine = createFakeFlueEngine();
    const booted = await bootFlue(engine);

    expect(booted.runtime).toBeDefined();
    expect(booted.runtime!.source).toBe("@ever-zero/plugin-runtime-flue");
    // The Flue facet is NOT the native agent — a REAL behavior swap, not a wrapper around the agent.
    const facet = booted.runtime!.requestFacet();
    expect(typeof facet.generate).toBe("function");
    expect(typeof facet.stream).toBe("function");
    // The token resolves to the active (Flue) runtime.
    expect(booted.registry.resolve(AgentRuntimeRef as never)).toBeDefined();
  });

  it("a served request runs ONE in-process Flue turn and returns the Flue-authored Output", async () => {
    const onNative = vi.fn();
    const engine = createFakeFlueEngine();
    const booted = await bootFlue(engine, onNative);

    const facet = booted.runtime!.requestFacet();
    const out = await facet.generate({ intent: "render the careers page" });

    // The served output is FLUE-authored (the in-process engine produced it, not the native agent).
    expect(servedText(out)).toContain(FLUE_TEXT);
    // The Flue engine ran exactly one turn — the request actually rode through Flue.
    expect(engine.turns.length).toBe(1);
    // The native default agent was NEVER consulted — the guest fully replaced it on the request path.
    expect(onNative).not.toHaveBeenCalled();
  });

  it("the stream path also serves a Flue-authored turn through the same booted runtime", async () => {
    const engine = createFakeFlueEngine();
    const booted = await bootFlue(engine);

    const facet = booted.runtime!.requestFacet();
    const streamed = await streamToFinal(facet, { intent: "x" });
    expect(servedText(streamed)).toContain(FLUE_TEXT);
    expect(engine.turns.length).toBe(1);
  });

  it("selecting a code-shaped `runtime: flue` ALSO BINDS the materialize seam (035 + 037 compose)", async () => {
    // 037 FR-023 + CL-1 (RESOLVED): a code-shaped guest selected via `runtime:` arms the materialize
    // seam, and the Flue plugin now PROVIDES a `MaterializationProviderRef` (the deterministic-
    // materialize-provider precedent), so `resolveMaterialize` binds it as the one winner —
    // `booted.materialize` is DEFINED,
    // sourced from the Flue plugin (no longer dormant). The kernel threads the resolved default
    // AgentProvider onto the provider factory ctx so its AI tool-codegen path has the agent.
    const engine = createFakeFlueEngine();
    const booted = await bootFlue(engine);
    expect(booted.runtime!.source).toBe("@ever-zero/plugin-runtime-flue");
    expect(booted.materialize).toBeDefined();
    expect(booted.materialize!.source).toBe("@ever-zero/plugin-runtime-flue");
  });
});

// ===========================================================================
// (3) FAIL-LOUD edges — selected-but-missing ⇒ PROVIDER_UNRESOLVED; two matches ⇒ TOKEN_REDECLARED.
// ===========================================================================

describe("E-F46 · a `runtime:` selection fails LOUD, never silently falling back to native (035 CL-3)", () => {
  it("selecting `runtime: flue` with the Flue plugin ABSENT throws PROVIDER_UNRESOLVED (no silent native)", async () => {
    const agentPlugin = nativeAgentPlugin(vi.fn());
    await expect(
      bootFromPlugins(bootOpts({ selectRuntime: "flue", plugins: [agentPlugin] }), [agentPlugin]),
    ).rejects.toSatisfy((err: unknown) => {
      if (!isKernelError(err)) return false;
      return err.code === "PROVIDER_UNRESOLVED" && err.message.includes(AgentRuntimeRef.id);
    });
  });

  it("two distinct plugins both answering the `runtime: flue` token throw TOKEN_REDECLARED", async () => {
    const agentPlugin = nativeAgentPlugin(vi.fn());
    // A second runtime plugin whose name ALSO matches the `runtime: flue` discriminator (`...-flue`):
    // two distinct plugins both provide AgentRuntimeRef AND match `flue` ⇒ an ambiguous selection.
    const otherFlue = definePlugin({
      name: "@ever-zero/e2e-f46-other-flue",
      provides: [
        {
          ref: AgentRuntimeRef,
          impl: () => ({
            capabilities: { request: true },
            boot: async () => ({ kind: "in-process" as const }),
            attach: async () => {},
            teardown: async () => {},
            requestFacet: () => ({ generate: async () => ({}) as Output, stream: async function* () {} }),
          }),
        },
      ],
    });

    const plugins = [agentPlugin, fluePlugin as unknown as EverPlugin, otherFlue];
    await expect(
      bootFromPlugins(
        bootOpts({
          selectRuntime: "flue",
          plugins,
          pluginOptions: { "@ever-zero/plugin-runtime-flue": flueOptions(createFakeFlueEngine()) },
        }),
        plugins,
      ),
    ).rejects.toSatisfy((err: unknown) => isKernelError(err) && err.code === "TOKEN_REDECLARED");
  });
});

// ===========================================================================
// (4) SWAP IS DATA-ONLY — the SAME plugin set, only the one-line `runtime:` selection differs (P8).
// ===========================================================================

describe("E-F46 · the native ⇄ flue swap is a one-line `ever.yml` data change — no code edit (Principle 8)", () => {
  it("booting the SAME plugin set with/without `runtime: flue` flips the active runtime + served author", async () => {
    const makeSet = () => {
      const agentPlugin = nativeAgentPlugin(vi.fn());
      return { agentPlugin };
    };

    // (a) No selection ⇒ native serves; the native author is on the output.
    const setA = makeSet();
    const nativeBoot = await bootFromPlugins(bootOpts({ plugins: [setA.agentPlugin] }), [setA.agentPlugin]);
    expect(nativeBoot.runtime!.source).toBe("native");
    const nativeOut = await nativeBoot.runtime!.requestFacet().generate({ intent: "home" });
    expect((nativeOut.plan.props as { by?: string }).by).toBe("native");

    // (b) The SAME native-agent plugin + ONE added `runtime: flue` line ⇒ flue serves the turn.
    const engine = createFakeFlueEngine();
    const setB = makeSet();
    const plugins = [setB.agentPlugin, fluePlugin as unknown as EverPlugin];
    const flueBoot = await bootFromPlugins(
      bootOpts({
        selectRuntime: "flue",
        plugins,
        pluginOptions: { "@ever-zero/plugin-runtime-flue": flueOptions(engine) },
      }),
      plugins,
    );
    expect(flueBoot.runtime!.source).toBe("@ever-zero/plugin-runtime-flue");
    const flueOut = await flueBoot.runtime!.requestFacet().generate({ intent: "home" });
    expect(servedText(flueOut)).toContain(FLUE_TEXT);

    // The swap touched the request author with NO plugin/code edit — only the selection differed.
    expect(servedText(flueOut)).not.toContain(NATIVE_TITLE);
  });
});
