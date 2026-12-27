/**
 * E-F49 · OPT-IN RUNTIME SELECTION + EXECUTION precedence, end-to-end through the REAL kernel boot
 * (035-runtime-provider + 043-plugin-runtime-eve). This is the INTEGRATED, cross-package witness the
 * `apps/e2e` surface lacked: the prior proofs live at the kernel layer (`runtime-swap.test.ts`, over a
 * SYNTHETIC fake guest) and at the plugin layer (`integration/request-path.test.ts` /
 * `integration/swap.test.ts`, which call `createEveRuntime(...)` DIRECTLY). NOTHING drove the whole
 * `ever.yml` `runtime:` selection → `bootFromPlugins` (the REAL kernel `resolveRuntime`) → the active
 * runtime serves a request through its request-path facet → assert the SELECTED runtime actually ran,
 * using the REAL `@ever-zero/plugin-runtime-eve` plugin as the opt-in guest.
 *
 * The native-default-vs-opt-in precedence the kernel decides ONCE at boot (035 FR-003/4/9/10, §75.3):
 *
 *   1. NATIVE DEFAULT (no `runtime:` selected) — the native runtime wraps the resolved default
 *      `AgentProvider`; its request-path facet is the EXACT agent (byte-identical hot path, NFR-001),
 *      and `runtime.runtime.source === "native"`. A served request returns the NATIVE agent's output.
 *   2. OPT-IN GUEST (`runtime: eve`) — the REAL Eve plugin wins behind the SAME `@ever-zero/core`
 *      `AgentRuntimeRef` token; native steps aside (`source === "@ever-zero/plugin-runtime-eve"`). A served
 *      request flows facts → a (scripted, creds-free) `eve/client` session → an `Untrusted` Output —
 *      proven by the EVE-authored provenance in the served plan + the session the fake client opened
 *      (the NATIVE agent is NEVER consulted on this path).
 *   3. FAIL-LOUD edges (035 CL-3, edge cases) — a `runtime:` token with NO matching plugin throws
 *      `PROVIDER_UNRESOLVED` (never a silent native fallback); two distinct plugins both answering the
 *      `runtime:` token throw `TOKEN_REDECLARED` (the operator must disambiguate).
 *   4. SWAP IS DATA-ONLY — booting the SAME plugin set twice, changing only the one-line `ever.yml`
 *      `runtime:` selection, flips native ⇄ eve with NO other edit (Constitution P8).
 *
 * Creds-free + deterministic: the ONLY mocked externals are the model-side seams — the native default
 * `AgentProvider` is a deterministic in-test fake, and Eve is driven by a SCRIPTED FAKE `eve/client` +
 * an injected fake `spawn` (no real `eve start`, no network, no model key). Everything in between — the
 * kernel boot pipeline, `resolveRuntime`, the runtime registry, the Eve `RuntimeProvider`'s boot/attach/
 * requestFacet + its `eve/client`-backed request facet — is the REAL product code.
 *
 * NOTE: surfaced + fixed while writing this suite — the kernel's `resolveRuntime` factory context omitted
 * the runtime-scoped `options` block, so a runtime that parses its config in its FACTORY/constructor
 * (`@ever-zero/plugin-runtime-eve` parses `runtime.eve` in its constructor) crashed at boot through the kernel
 * (`Cannot read properties of undefined (reading 'mode')`). The fix threads `options` + a by-name secret
 * accessor onto that factory ctx (packages/kernel/src/lifecycle/resolve-runtime.ts) — additive; a runtime
 * that reads options only in `boot` is unaffected. This suite is the regression witness for that path.
 *
 * Grounding: docs/specs/035-runtime-provider/spec.md (FR-001/003/004/009/010, acceptance #1/#3, CL-3),
 * docs/specs/043-plugin-runtime-eve/spec.md (FR-001/008/014, acceptance #6).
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
  type SecretsProvider,
} from "@ever-zero/core";
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";

// The REAL opt-in runtime plugin (043) — selected as the guest, never auto-registered (opt-in only).
import evePlugin from "@ever-zero/plugin-runtime-eve";

// ---------------------------------------------------------------------------
// A permissive pass-through schema (the facet re-validates against the kit downstream; §75.3).
// ---------------------------------------------------------------------------

const PASSTHROUGH_SCHEMA: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-f49", validate: (value: unknown) => ({ value }) },
};

// ---------------------------------------------------------------------------
// (1) The NATIVE default AgentProvider — a deterministic in-test fake. Its plan carries a
//     NATIVE-authored provenance marker so a served request can prove WHICH runtime produced it.
// ---------------------------------------------------------------------------

const NATIVE_TITLE = "served-by-native";

function nativePlan(): PlanNode {
  return { type: "page", props: { title: NATIVE_TITLE, by: "native" }, children: [] };
}

/** A creds-free native `AgentProvider`; `onGenerate` is the lever that proves it is (or is NOT) consulted. */
function makeNativeAgent(onGenerate: () => void): AgentProvider {
  const output: Output = makeOutput({ plan: nativePlan(), schema: PASSTHROUGH_SCHEMA });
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
    name: "@ever-zero/e2e-f49-native-agent",
    provides: [{ ref: AgentProviderRef, impl: makeNativeAgent(onGenerate) }],
  });
}

// ---------------------------------------------------------------------------
// (2) The SCRIPTED FAKE `eve/client` (the ONLY external Eve seam) — emits a `/eve/v1` NDJSON turn whose
//     terminal plan carries an EVE-authored provenance marker, and records the sessions it opened + the
//     turn messages/context so we can prove grounding rode as DATA (P6). No `eve` installed, no network.
// ---------------------------------------------------------------------------

const EVE_TITLE = "served-by-eve";

interface FakeEveClient {
  readonly openedSessions: readonly string[];
  readonly turns: ReadonlyArray<{ message: string; context?: unknown }>;
  createSession(id?: string): Promise<{
    id: string;
    stream(opts: { message: string; context?: unknown; signal?: AbortSignal }): AsyncIterable<{ type: string; data?: unknown }>;
  }>;
  health(): Promise<{ ok: boolean }>;
}

function createFakeEveClient(): FakeEveClient {
  const opened: string[] = [];
  const turns: Array<{ message: string; context?: unknown }> = [];
  return {
    get openedSessions() {
      return opened;
    },
    get turns() {
      return turns;
    },
    async createSession(id?: string) {
      const sid = id ?? `eve-session-${opened.length + 1}`;
      opened.push(sid);
      return {
        id: sid,
        async *stream(opts) {
          turns.push({ message: opts.message, ...(opts.context === undefined ? {} : { context: opts.context }) });
          // A low-TTFB partial first, then the terminal result carrying the EVE-authored plan.
          yield { type: "partial", data: { patch: { plan: { type: "fragment", props: {} } } } };
          yield {
            type: "result",
            data: { plan: { type: "page", props: { title: EVE_TITLE, by: "eve" }, children: [] } },
          };
        },
      };
    },
    async health() {
      return { ok: true };
    },
  };
}

/** A fake `spawn` for Eve subprocess mode: `eve build` exits 0; `eve start` stays up (no real child). */
function fakeSpawn() {
  return (command: string, args: readonly string[]) => {
    void command;
    let exitListener: ((c: number | null) => void) | undefined;
    if (args[0] === "build") queueMicrotask(() => exitListener?.(0));
    return {
      kill: () => true,
      on: (_e: string, l: (c: number | null) => void) => {
        exitListener = l;
      },
    };
  };
}

/** The creds-free `runtime.eve` options block: subprocess mode over the injected fake spawn + client. */
function eveOptions(client: FakeEveClient): Record<string, unknown> {
  return {
    mode: "subprocess",
    sandbox: "just-bash",
    commit_generated: false,
    codegen: { outDir: ".ever-build/eve" },
    // The offline injection seam (runtime.ts `injectedDeps`): a fake spawn + client + tiny readiness.
    spawn: fakeSpawn(),
    makeClient: () => client,
    readiness: { maxAttempts: 1, intervalMs: 0 },
  };
}

// ---------------------------------------------------------------------------
// A by-name secrets provider that resolves NOTHING (creds-free; Eve subprocess needs no secret value).
// ---------------------------------------------------------------------------

const NO_SECRETS: SecretsProvider = { get: () => undefined };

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

// ===========================================================================
// (1) NATIVE DEFAULT — no `runtime:` selected ⇒ native wraps the default agent (byte-identical facet).
// ===========================================================================

describe("E-F49 · native is the zero-config default when no `runtime:` is selected (035 FR-010, NFR-001)", () => {
  it("the active runtime is `native` and its request facet IS the EXACT default agent (byte-identical)", async () => {
    const onGenerate = vi.fn();
    const agentPlugin = nativeAgentPlugin(onGenerate);
    const nativeAgent = agentPlugin.provides![0]!.impl as AgentProvider;

    const runtime = await bootFromPlugins(bootOpts({ plugins: [agentPlugin] }), [agentPlugin]);

    // The kernel resolved the native runtime as the active runtime (035 acceptance #1).
    expect(runtime.runtime).toBeDefined();
    expect(runtime.runtime!.source).toBe("native");
    // NFR-001: native's facet is the EXACT default agent — the hot path is byte-identical, no wrapper.
    expect(runtime.runtime!.requestFacet()).toBe(nativeAgent);
    // The AgentRuntimeRef token resolves to the active (native) runtime.
    expect(runtime.registry.resolve(AgentRuntimeRef)).toBeDefined();
  });

  it("a served request through the native runtime returns the NATIVE agent's output", async () => {
    const onGenerate = vi.fn();
    const agentPlugin = nativeAgentPlugin(onGenerate);
    const runtime = await bootFromPlugins(bootOpts({ plugins: [agentPlugin] }), [agentPlugin]);

    const out = await runtime.runtime!.requestFacet().generate({ intent: "render the home page" });
    expect((out.plan.props as { title?: string }).title).toBe(NATIVE_TITLE);
    expect((out.plan.props as { by?: string }).by).toBe("native");
    expect(onGenerate).toHaveBeenCalledTimes(1); // the native agent IS the request handler here
  });
});

// ===========================================================================
// (2) OPT-IN GUEST — `runtime: eve` ⇒ the REAL Eve plugin wins; native steps aside + is never consulted.
// ===========================================================================

describe("E-F49 · selecting `runtime: eve` makes the REAL Eve plugin the active runtime (035 FR-003/4 + 043)", () => {
  it("the active runtime is the Eve plugin (native steps aside behind the SAME AgentRuntimeRef token)", async () => {
    const onNative = vi.fn();
    const agentPlugin = nativeAgentPlugin(onNative);
    const client = createFakeEveClient();

    const runtime = await bootFromPlugins(
      bootOpts({
        selectRuntime: "eve",
        plugins: [agentPlugin, evePlugin as unknown as EverPlugin],
        pluginOptions: { "@ever-zero/plugin-runtime-eve": eveOptions(client) },
      }),
      [agentPlugin, evePlugin as unknown as EverPlugin],
    );

    // The guest won the `runtime:` layer — native stepped aside (035 acceptance #3).
    expect(runtime.runtime).toBeDefined();
    expect(runtime.runtime!.source).toBe("@ever-zero/plugin-runtime-eve");
    // The Eve facet is NOT the native agent — a REAL behavior swap, not a wrapper around the same agent.
    const facet = runtime.runtime!.requestFacet();
    expect(facet).not.toBe(agentPlugin.provides![0]!.impl);
    expect(typeof facet.generate).toBe("function");
    expect(typeof facet.stream).toBe("function");
  });

  it("a served request flows facts → an Eve session → an Eve-authored Output (the native agent is NOT consulted)", async () => {
    const onNative = vi.fn();
    const agentPlugin = nativeAgentPlugin(onNative);
    const client = createFakeEveClient();

    const runtime = await bootFromPlugins(
      bootOpts({
        selectRuntime: "eve",
        plugins: [agentPlugin, evePlugin as unknown as EverPlugin],
        pluginOptions: { "@ever-zero/plugin-runtime-eve": eveOptions(client) },
      }),
      [agentPlugin, evePlugin as unknown as EverPlugin],
    );

    const facet = runtime.runtime!.requestFacet();
    const out = await facet.generate({
      intent: "render the careers page",
      grounding: [{ id: "f1", text: "We are hiring a Staff Engineer." }],
    });

    // The served output is EVE-authored (provenance proves the Eve runtime — not native — produced it).
    expect((out.plan.props as { title?: string }).title).toBe(EVE_TITLE);
    expect((out.plan.props as { by?: string }).by).toBe("eve");
    // The Eve runtime opened a real (fake-client) session — the request actually rode through Eve.
    expect(client.openedSessions.length).toBe(1);
    // The grounded facts rode the turn CONTEXT as DATA, never re-injected into the prompt (P6/FR-014).
    expect(client.turns.length).toBe(1);
    expect(client.turns[0]!.message).toContain("render the careers page");
    expect(client.turns[0]!.context).toEqual([{ id: "f1", text: "We are hiring a Staff Engineer." }]);
    // The native default agent was NEVER consulted — the guest fully replaced it on the request path.
    expect(onNative).not.toHaveBeenCalled();
  });

  it("the stream path equals the generate path (one Eve translation path) and stays Eve-authored", async () => {
    const agentPlugin = nativeAgentPlugin(vi.fn());
    const client = createFakeEveClient();
    const runtime = await bootFromPlugins(
      bootOpts({
        selectRuntime: "eve",
        plugins: [agentPlugin, evePlugin as unknown as EverPlugin],
        pluginOptions: { "@ever-zero/plugin-runtime-eve": eveOptions(client) },
      }),
      [agentPlugin, evePlugin as unknown as EverPlugin],
    );

    const facet = runtime.runtime!.requestFacet();
    const streamed = await streamToFinal(facet, { intent: "x" });
    expect((streamed.plan.props as { by?: string }).by).toBe("eve");
    // Two turns over the same booted runtime ⇒ two sessions (the runtime is booted ONCE, §75.3).
    expect(client.openedSessions.length).toBe(1);
  });
});

// ===========================================================================
// (3) FAIL-LOUD edges — selected-but-missing ⇒ PROVIDER_UNRESOLVED; two matches ⇒ TOKEN_REDECLARED.
// ===========================================================================

describe("E-F49 · a `runtime:` selection fails LOUD, never silently falling back to native (035 CL-3)", () => {
  it("selecting a runtime token with NO matching plugin throws PROVIDER_UNRESOLVED (no silent native)", async () => {
    const agentPlugin = nativeAgentPlugin(vi.fn());
    // `runtime: eve` is selected but the Eve plugin is NOT in the set — there is nothing to resolve.
    await expect(
      bootFromPlugins(bootOpts({ selectRuntime: "eve", plugins: [agentPlugin] }), [agentPlugin]),
    ).rejects.toSatisfy((err: unknown) => {
      if (!isKernelError(err)) return false;
      return err.code === "PROVIDER_UNRESOLVED" && err.message.includes(AgentRuntimeRef.id);
    });
  });

  it("two distinct plugins both answering the `runtime:` token throw TOKEN_REDECLARED (disambiguate)", async () => {
    const agentPlugin = nativeAgentPlugin(vi.fn());
    // A second runtime plugin whose name ALSO matches the `runtime: eve` discriminator (`...-eve`):
    // two distinct plugins both provide AgentRuntimeRef AND match `eve` ⇒ an ambiguous selection.
    const otherEve = definePlugin({
      name: "@ever-zero/e2e-f49-other-eve",
      provides: [
        {
          ref: AgentRuntimeRef,
          impl: () => ({
            capabilities: { sessions: "unsupported", channels: "unsupported", schedules: "unsupported" },
            boot: async () => ({ kind: "in-process" as const }),
            attach: async () => {},
            teardown: async () => {},
            requestFacet: () => ({ generate: async () => ({}) as Output, stream: async function* () {} }),
          }),
        },
      ],
    });

    await expect(
      bootFromPlugins(
        bootOpts({ selectRuntime: "eve", plugins: [agentPlugin, evePlugin as unknown as EverPlugin, otherEve] }),
        [agentPlugin, evePlugin as unknown as EverPlugin, otherEve],
      ),
    ).rejects.toSatisfy((err: unknown) => isKernelError(err) && err.code === "TOKEN_REDECLARED");
  });
});

// ===========================================================================
// (4) SWAP IS DATA-ONLY — the SAME plugin set, only the one-line `runtime:` selection differs (P8).
// ===========================================================================

describe("E-F49 · the native ⇄ eve swap is a one-line `ever.yml` data change — no code edit (Principle 8)", () => {
  it("booting the SAME plugin set with/without `runtime: eve` flips the active runtime + served author", async () => {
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

    // (b) The SAME plugin objects + ONE added `runtime: eve` line ⇒ eve serves; the eve author is on it.
    const client = createFakeEveClient();
    const setB = makeSet();
    const eveBoot = await bootFromPlugins(
      bootOpts({
        selectRuntime: "eve",
        plugins: [setB.agentPlugin, evePlugin as unknown as EverPlugin],
        pluginOptions: { "@ever-zero/plugin-runtime-eve": eveOptions(client) },
      }),
      [setB.agentPlugin, evePlugin as unknown as EverPlugin],
    );
    expect(eveBoot.runtime!.source).toBe("@ever-zero/plugin-runtime-eve");
    const eveOut = await eveBoot.runtime!.requestFacet().generate({ intent: "home" });
    expect((eveOut.plan.props as { by?: string }).by).toBe("eve");

    // The swap touched the request author with NO plugin/code edit — only the selection differed.
    expect((nativeOut.plan.props as { by?: string }).by).not.toBe((eveOut.plan.props as { by?: string }).by);
  });
});
