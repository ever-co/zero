/**
 * E-F45 · OPT-IN OpenGap-recognition + DETERMINISTIC MATERIALIZATION, end-to-end through the REAL
 * kernel boot (045-opengap-recognition + 037-generation-layer, composing with 035). This is the
 * INTEGRATED cross-package witness the `apps/e2e` surface lacked: the prior proofs live at the plugin
 * layer (`packages/plugins/plugin-opengap/test/*`, which call the recognizer/materialize functions
 * DIRECTLY) and at the kernel layer (`resolve-materialize` over SYNTHETIC plugins). NOTHING drove the
 * whole `ever.yml` selection → `bootFromPlugins` (the REAL kernel `apply` filter + `resolveMaterialize`)
 * → the bound `MaterializationProviderRef` provider produces a guest's required artifacts from the
 * recognized declarative facts → assert the SELECTED provider actually ran (provenance/output), using
 * the REAL `@ever-zero/plugin-opengap` plugin as the opt-in compatibility guest.
 *
 * This suite drives the EXACT real-kernel path that exposed the eve constructor bug (a guest
 * plugin that decides its applicability/config at boot through the kernel), and surfaced + FIXED two
 * boot-integration defects of the SAME class for the materialization seam (see "Surfaced + fixed"):
 *
 *   (1) NATIVE DEFAULT — neither a `materialize:` token nor a code-shaped `runtime:` guest selected ⇒
 *       the generation seam stays DORMANT: no provider binds, the engine is never entered, the repo
 *       stays code-free (037 FR-023; 045 acceptance #10). `bootResult.materialize === undefined`.
 *   (2) OPT-IN SELECTED — `extensions: [opengap]` (opt-in the recognition convention) + `materialize:
 *       opengap` (arm + bind the deterministic target) ⇒ the REAL plugin's `MaterializationProvider`
 *       wins behind @ever-zero/core's `MaterializationProviderRef`, and a "served" build request — the
 *       materialization the build path drives — produces the guest's required typed-module artifacts
 *       1:1 from the recognized declarative facts, born `Untrusted` with deterministic `det` provenance
 *       (045 acceptance #5b/#9; 037 FR-001/FR-009). Byte-identical on a re-run (the cache invariant).
 *   (3) FAIL-LOUD edge — a `materialize:` token with NO matching provider throws PROVIDER_UNRESOLVED
 *       (never a silent no-op; mirrors the runtime seam's missing-runtime posture, 037 FR-009).
 *   (4) OPT-IN OBSERVABILITY — selecting the plugin's `extensions:` token runs its `register()`, which
 *       contributes ONE honest observability sink on the EXISTING `ObservabilityPoint` (no new point
 *       minted); NOT selecting it leaves that sink absent (the opt-in gate is real; 045 CON-001).
 *
 * Surfaced + fixed while writing this suite (the eve-class boot-integration bug, for the materialize
 * seam) — additive:
 *   - The kernel evaluated each plugin's `apply` PREDICATE against an EMPTY seed config, BEFORE the
 *     config waterfall, so an opt-in plugin whose `apply` decides from the `ever.yml` SELECTION (this
 *     plugin's `apply` reads the `extensions:` surface) saw `{}` and gated ITSELF OUT despite being
 *     selected — then `resolveMaterialize` threw PROVIDER_UNRESOLVED for the very seam the operator
 *     picked. The fix seeds the applicability config from the kernel `Selection`
 *     (`Selection.toApplyConfig` → used by `KernelImpl.boot`); strictly additive (a plugin with no
 *     `apply`, a mode-gated `apply`, or a predicate reading keys not in the selection is unaffected).
 *     This suite is the regression witness for that path.
 *
 * Creds-free + deterministic: NO network, NO model, NO secret. The OpenGap recognition + the
 * deterministic 1:1 materialization are pure functions over in-test declarative facts; the native
 * default `AgentProvider` is a deterministic in-test fake.
 *
 * Grounding: docs/specs/045-opengap-recognition/spec.md (FR-001/009/013, acceptance #5b/#9/#10,
 * CON-001), docs/specs/037-generation-layer (FR-001/009/023).
 */

import { describe, expect, it } from "vitest";

import { bootFromPlugins, isKernelError } from "@ever-zero/kernel";
import { MaterializationProviderRef, ObservabilityPoint } from "@ever-zero/plugin";
import {
  AgentProviderRef,
  isUntrusted,
  makeOutput,
  unwrap,
  type AgentProvider,
  type Delta,
  type FactBundle,
  type FactEntry,
  type MaterializationProvider,
  type MaterializedArtifact,
  type Output,
  type PlanNode,
  type StandardSchema,
  type TargetRef,
} from "@ever-zero/core";
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";

// The REAL opt-in OpenGap compatibility plugin (045) — selected as the guest, never auto-registered.
import openGapPlugin from "@ever-zero/plugin-opengap";

// ---------------------------------------------------------------------------
// A permissive pass-through schema for the native default agent (the recognition path needs no schema).
// ---------------------------------------------------------------------------

const PASSTHROUGH_SCHEMA: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-f45", validate: (value: unknown) => ({ value }) },
};

// ---------------------------------------------------------------------------
// (1) The NATIVE default AgentProvider — a deterministic in-test fake. On the native path the
//     generation engine is NEVER entered (045 acceptance #10), so this agent serves the recognized
//     facts directly; its presence proves the boot succeeds with the seam dormant.
// ---------------------------------------------------------------------------

const NATIVE_TITLE = "served-by-native-from-recognized-facts";

function nativeAgentPlugin(): EverPlugin {
  const plan: PlanNode = { type: "page", props: { title: NATIVE_TITLE, by: "native" }, children: [] };
  const output: Output = makeOutput({ plan, schema: PASSTHROUGH_SCHEMA });
  const impl: AgentProvider = {
    async generate(): Promise<Output> {
      return output;
    },
    async *stream(): AsyncIterable<Delta> {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      yield { kind: "final", output } as unknown as Delta;
    },
  };
  return definePlugin({ name: "@ever-zero/e2e-f45-native-agent", provides: [{ ref: AgentProviderRef, impl }] });
}

// ---------------------------------------------------------------------------
// The recognized DECLARATIVE facts of a code-free OpenGap-style repo (a `tools/<name>.yaml` with NO
// hand-written implementation — the canonical 045 acceptance #5b input). Pure data; no I/O.
// ---------------------------------------------------------------------------

const TOOL_YAML = "name: fetch\ndescription: Fetch a URL.\ninput:\n  url: string\n";
const SECOND_TOOL_YAML = "name: search\ndescription: Search the KB.\ninput:\n  q: string\n";

function recognizedFacts(): FactBundle {
  const enc = new TextEncoder();
  const fetchEntry: FactEntry = {
    ref: { source: "tool", key: "tools/fetch" },
    bytes: enc.encode(TOOL_YAML),
    hash: "h-fetch",
    origin: "tools/fetch.yaml",
  };
  const searchEntry: FactEntry = {
    ref: { source: "tool", key: "tools/search" },
    bytes: enc.encode(SECOND_TOOL_YAML),
    hash: "h-search",
    origin: "tools/search.yaml",
  };
  return {
    entries: new Map<string, FactEntry>([
      ["tool:tools/fetch", fetchEntry],
      ["tool:tools/search", searchEntry],
    ]),
  };
}

// ---------------------------------------------------------------------------
// Boot helpers: build the kernel options the same way the host (apps/cli) composes them — the ever.yml
// selection surface (providers:/extensions:) + a no-op by-name secrets provider (creds-free).
// ---------------------------------------------------------------------------

const NO_SECRETS = { get: () => undefined };

interface BootOpts {
  providers?: Record<string, string>;
  extensions?: string[];
  plugins: EverPlugin[];
}

function bootOpts(o: BootOpts) {
  return {
    root: ".",
    env: {},
    selection: {
      providers: o.providers ?? {},
      extensions: o.extensions ?? [],
    },
    secretsProvider: NO_SECRETS,
  };
}

/** The OpenGap deterministic materialization provider, bound by the kernel as the seam winner. */
function boundProvider(materialize: { provider: MaterializationProvider } | undefined): MaterializationProvider {
  expect(materialize).toBeDefined();
  return materialize!.provider;
}

// ===========================================================================
// (1) NATIVE DEFAULT — no `materialize:` token AND no code-shaped `runtime:` guest ⇒ seam DORMANT.
// ===========================================================================

describe("E-F45 · the generation seam stays dormant on the native path (037 FR-023, 045 acceptance #10)", () => {
  it("booting WITHOUT a materialize selection leaves `materialize` undefined (engine never entered)", async () => {
    const agent = nativeAgentPlugin();
    const booted = await bootFromPlugins(
      bootOpts({ extensions: ["opengap"], plugins: [agent, openGapPlugin as unknown as EverPlugin] }),
      [agent, openGapPlugin as unknown as EverPlugin],
    );
    // Opt-in `extensions:` alone recognizes the convention, but with no `materialize:`/code-shaped
    // `runtime:` selection the generation seam is DORMANT — no provider binds (037 FR-023).
    expect(booted.materialize).toBeUndefined();
    // The native runtime is the default; a served request answers from the recognized facts directly.
    expect(booted.runtime?.source).toBe("native");
    const out = await booted.runtime!.requestFacet().generate({ intent: "render" });
    expect((out.plan.props as { by?: string }).by).toBe("native");
  });
});

// ===========================================================================
// (2) OPT-IN SELECTED — extensions:[opengap] + materialize:opengap ⇒ the REAL provider wins + RUNS.
// ===========================================================================

describe("E-F45 · selecting `materialize: opengap` binds the REAL deterministic target (045 + 037)", () => {
  function bootSelected(plugins: EverPlugin[]) {
    return bootFromPlugins(
      bootOpts({ providers: { materialize: "opengap" }, extensions: ["opengap"], plugins }),
      plugins,
    );
  }

  it("the kernel binds the OpenGap MaterializationProvider behind the REAL @ever-zero/core token", async () => {
    const agent = nativeAgentPlugin();
    const plugins = [agent, openGapPlugin as unknown as EverPlugin];
    const booted = await bootSelected(plugins);

    // The guest won the `materialize:` layer — the seam is ARMED + bound (037 FR-001, §75.3).
    expect(booted.materialize).toBeDefined();
    expect(booted.materialize!.source).toBe("@ever-zero/plugin-opengap");
    // The SAME provider is resolvable from the registry under the REAL MaterializationProviderRef token.
    const fromRegistry = booted.registry.resolve<MaterializationProvider>(
      MaterializationProviderRef as never,
    );
    expect(fromRegistry).toBe(booted.materialize!.provider);
    // The native runtime is unchanged — selecting a materialize target does not displace the runtime.
    expect(booted.runtime?.source).toBe("native");
  });

  it("a served build request materializes the recognized facts 1:1 into typed-module artifacts", async () => {
    const agent = nativeAgentPlugin();
    const plugins = [agent, openGapPlugin as unknown as EverPlugin];
    const booted = await bootSelected(plugins);

    const provider = boundProvider(booted.materialize);
    const target: TargetRef = "opengap";
    const untrusted = await provider.materialize(recognizedFacts(), target);

    // Born Untrusted — cleared only by the policy gate later, never here (037 FR-010; Principle 6).
    expect(isUntrusted(untrusted)).toBe(true);
    const artifacts: MaterializedArtifact[] = unwrap(untrusted);

    // ONE typed tool-module per recognized tool fact, in deterministic (sorted) order.
    const paths = artifacts.map((a) => a.path);
    expect(paths).toEqual(["tools/fetch.ts", "tools/search.ts"]);

    // The produced body is a 1:1 deterministic map of the declarative YAML — NO model call (det path).
    const body = new TextDecoder().decode(artifacts[0]!.bytes);
    expect(body).toContain("GENERATED");
    expect(body).toContain("toolSpecYaml");
    expect(body).toContain("fetch"); // the recognized tool name rode through as DATA (Principle 1)

    // The provenance is the audit record `0 why` reads: deterministic path, born Untrusted, the EXACT
    // source fact it depends on (never the whole repo), and a template generator id (never a model ref).
    const prov = artifacts[0]!.provenance;
    expect(prov.path).toBe("det");
    expect(prov.status).toBe("Untrusted");
    expect(prov.sourceFacts).toContain("tool:tools/fetch");
    expect(prov.generator).not.toContain("ai");
  });

  it("re-materializing the SAME facts is byte-identical (the deterministic cache-key invariant)", async () => {
    const agent = nativeAgentPlugin();
    const plugins = [agent, openGapPlugin as unknown as EverPlugin];
    const booted = await bootSelected(plugins);
    const provider = boundProvider(booted.materialize);

    const a = unwrap(await provider.materialize(recognizedFacts(), "opengap"));
    const b = unwrap(await provider.materialize(recognizedFacts(), "opengap"));
    expect(a.length).toBe(b.length);
    for (let i = 0; i < a.length; i++) {
      expect(new TextDecoder().decode(b[i]!.bytes)).toBe(new TextDecoder().decode(a[i]!.bytes));
    }
  });

  it("the requiredArtifacts manifest hands the build path a `deterministic` (never `ai`) tool-module", async () => {
    const agent = nativeAgentPlugin();
    const plugins = [agent, openGapPlugin as unknown as EverPlugin];
    const booted = await bootSelected(plugins);
    const provider = boundProvider(booted.materialize);

    const manifest = provider.requiredArtifacts("opengap", {
      layout: { where: () => undefined },
      config: {},
      capabilities: new Set<string>(),
    });
    expect(manifest.target).toBe("opengap");
    expect(manifest.artifacts.length).toBeGreaterThan(0);
    // The deterministic special case: a 1:1 map, never an AI generator hint (045 FR-009; Principle 1).
    expect(manifest.artifacts.every((a) => a.generatorHint !== "ai")).toBe(true);
  });
});

// ===========================================================================
// (3) FAIL-LOUD — a `materialize:` token with no matching provider throws (never a silent no-op).
// ===========================================================================

describe("E-F45 · a `materialize:` selection fails LOUD when unprovided (037 FR-009, no silent no-op)", () => {
  it("selecting `materialize: opengap` with the plugin ABSENT throws PROVIDER_UNRESOLVED", async () => {
    const agent = nativeAgentPlugin();
    // The materialize token is selected but the OpenGap plugin is NOT in the set — nothing to bind.
    await expect(
      bootFromPlugins(
        bootOpts({ providers: { materialize: "opengap" }, extensions: ["opengap"], plugins: [agent] }),
        [agent],
      ),
    ).rejects.toSatisfy((err: unknown) => {
      if (!isKernelError(err)) return false;
      return err.code === "PROVIDER_UNRESOLVED" && err.message.includes(MaterializationProviderRef.id);
    });
  });
});

// ===========================================================================
// (4) OPT-IN OBSERVABILITY — the plugin's register() contribution is gated on the `extensions:` token.
// ===========================================================================

describe("E-F45 · the OpenGap observability sink is contributed ONLY when opted in (045 CON-001)", () => {
  /** The named ObservabilityContribution the OpenGap plugin's register() adds. */
  const SINK_NAME = "@ever-zero/plugin-opengap";

  it("selecting `extensions: [opengap]` registers the honest observability sink on the EXISTING point", async () => {
    const agent = nativeAgentPlugin();
    const plugins = [agent, openGapPlugin as unknown as EverPlugin];
    const booted = await bootFromPlugins(
      bootOpts({ providers: { materialize: "opengap" }, extensions: ["opengap"], plugins }),
      plugins,
    );
    const sinks = booted.registry.contributions(ObservabilityPoint);
    expect(sinks.some((s) => s.name === SINK_NAME)).toBe(true);
  });

  it("NOT naming the plugin in `extensions:` gates its register() OUT — no sink, no behavior change", async () => {
    const agent = nativeAgentPlugin();
    const plugins = [agent, openGapPlugin as unknown as EverPlugin];
    // A NON-EMPTY extensions list that does NOT name opengap ⇒ its register() is skipped entirely.
    const booted = await bootFromPlugins(
      bootOpts({ extensions: ["some-other-extension"], plugins }),
      plugins,
    );
    const sinks = booted.registry.contributions(ObservabilityPoint);
    expect(sinks.some((s) => s.name === SINK_NAME)).toBe(false);
    // And with no materialize/code-shaped-runtime selection the seam is dormant — pure native behavior.
    expect(booted.materialize).toBeUndefined();
  });
});
