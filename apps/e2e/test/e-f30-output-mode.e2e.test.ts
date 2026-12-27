/**
 * END-TO-END: the author's `output:` mode drives serve-time lowering (018-output-modes, FR-010 / §61).
 *
 * Boots the REAL kernel + runtime + kit-html (mocking ONLY the model + retrieval, like pipeline.e2e)
 * and proves the FR-010 wiring through the whole flow: the runtime resolves the effective output mode
 * per route from `config.output` and dispatches to the kit's `createOutputModeRenderEngine().lower`,
 * which selects the renderer via the kit's REGISTRY. So `output: app` serves HTML carrying island hook
 * points end-to-end, while the default/`output: site` serves GENUINELY static HTML (zero hydration) —
 * from the SAME generated plan. An unshipped mode (`mobile`) falls back safely to the inert lowering.
 *
 * Creds-free: deterministic mock agent + grounding (no model key needed).
 */

import { describe, expect, it, vi } from "vitest";

import {
  AgentProviderRef,
  GroundingProviderRef,
  makeOutput,
  makeSourceRef,
  type AgentProvider,
  type GroundingProvider,
  type Output,
  type PlanNode,
  type SourceRef,
  type StandardSchema,
} from "@ever-zero/core";
import { definePlugin, type EverPlugin } from "@ever-zero/plugin";
import { bootFromPlugins } from "@ever-zero/kernel";
import {
  createRuntime,
  createDefaultCache,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Transformer,
} from "@ever-zero/runtime";
import { createOutputModeRenderEngine } from "@ever-zero/kit-html";

const FACT_URI = "datarepo:content/careers/staff-eng.md";
const GROUNDED_TITLE = "Staff Software Engineer";

/** A core IR carrying an INTERACTIVE button so `app` has a marked node to expose as an island hook. */
function interactiveIr(): PlanNode {
  return {
    type: "Page",
    props: { label: "careers-detail" },
    children: [
      { type: "Heading", props: { title: GROUNDED_TITLE } },
      {
        type: "Button",
        props: { title: "Apply" },
        interactivity: [{ kind: "event", action: "submit" }],
      } as PlanNode,
    ],
  };
}

function groundedPlan(): RenderPlan {
  return { ir: interactiveIr(), provenance: [{ uri: FACT_URI, kind: "collection" }], links: [] };
}

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-test", validate: (value: unknown) => ({ value }) },
};

function makeMockAgent(onGenerate: () => void): AgentProvider {
  const output: Output = makeOutput({ plan: interactiveIr(), schema: passthroughSchema });
  return {
    async generate() {
      onGenerate();
      return output;
    },
    async *stream() {
      onGenerate();
      yield "<section>" as unknown as never;
      yield groundedPlan() as unknown as never;
    },
  };
}

function makeMockGrounding(): GroundingProvider {
  return {
    async retrieve(): Promise<SourceRef[]> {
      return [makeSourceRef({ id: FACT_URI, uri: FACT_URI, snippet: "Lead the team." })];
    },
  };
}

function makeE2ePlugin(onGenerate: () => void): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-output-mode-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent(onGenerate) },
      { ref: GroundingProviderRef, impl: makeMockGrounding() },
    ],
  });
}

const CATALOG_ID = "ever.kit-html.default";
const CATALOG_VERSION = "1.0.0";

function stubTransformer(): Transformer {
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/careers/:id", parameterized: true }],
};

/** Boot the runtime with the kit's output-mode RenderEngine + the given `output` config. */
async function bootRuntime(output?: {
  mode: string;
  subMode?: string;
  routes?: Record<string, { mode: string; subMode?: string }>;
}) {
  const onGenerate = vi.fn();
  const plugin = makeE2ePlugin(onGenerate);
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;

  // The kit's output-mode RenderEngine: `lower` drives the author mode through the kit's registry.
  // It structurally satisfies the runtime's RenderEngine ({ kitVersion, project, lower }).
  const render = createOutputModeRenderEngine({
    kitVersion: CATALOG_VERSION,
    catalogId: CATALOG_ID,
    catalogVersion: CATALOG_VERSION,
  }) as unknown as RenderEngine;

  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache: createDefaultCache(),
    render,
    transformer: stubTransformer(),
  };
  const runtime = createRuntime(providers, {
    manifest: MANIFEST,
    ...(output ? { output } : {}),
  });
  return { runtime, onGenerate };
}

describe("E2E output mode — the author `output:` drives serve-time lowering (FR-010)", () => {
  const URL = "https://acme.local/careers/staff-eng";

  it("`output: app` serves HTML carrying island hook points (end-to-end through the kit registry)", async () => {
    const { runtime, onGenerate } = await bootRuntime({ mode: "app", subMode: "islands" });
    const res = await runtime.handle(new Request(URL));
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(onGenerate).toHaveBeenCalledTimes(1);
    // Real kit-html carrying the grounded content…
    expect(html).toContain(GROUNDED_TITLE);
    // …and the `app` mode exposed the marked Button as an island hook point (NFR-006).
    expect(html).toContain("data-ever-island");
    expect(html).toContain('data-ever-action="submit"');
    // Inert by construction (no executable script; never an iframe).
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
  });

  it("`output: site` serves GENUINELY static HTML — zero hydration hooks (FR-004), same plan", async () => {
    const { runtime } = await bootRuntime({ mode: "site" });
    const res = await runtime.handle(new Request(URL));
    const html = await res.text();

    expect(res.status).toBe(200);
    // The grounded content is still present…
    expect(html).toContain(GROUNDED_TITLE);
    expect(html).toContain("Apply");
    // …but `site` stripped the hydration hook attributes → genuinely static (the FR-010 payoff).
    expect(html).not.toContain("data-ever-island");
    expect(html).not.toContain("data-ever-hydrate");
    expect(html).not.toContain("<iframe");
  });

  it("the default (no `output`) serves the inert lowering exactly as before (byte-identical path)", async () => {
    const { runtime } = await bootRuntime(); // no output config → project path
    const res = await runtime.handle(new Request(URL));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain(GROUNDED_TITLE);
    expect(html).not.toContain("<iframe");
  });

  it("an UNSHIPPED mode (`mobile`) falls back SAFELY to the inert lowering — no error (Q1/FR-014)", async () => {
    const { runtime } = await bootRuntime({ mode: "mobile" });
    const res = await runtime.handle(new Request(URL));
    const html = await res.text();
    // The engine's `lower` returned undefined for `mobile` → the project stage fell back to `project`.
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-error")).toBeNull();
    expect(html).toContain(GROUNDED_TITLE);
  });
});
