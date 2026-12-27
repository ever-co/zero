/**
 * WHOLE-FLOW HTTP e2e: Shadow-DOM ENCAPSULATION of the served human-html body through
 * createRuntime().handle() (016 FR-014, Acceptance-9; NFR-006).
 *
 * The gap this closes (P2 CR-2): the kit renderer gained an additive `encapsulate: "shadow"` mode that
 * wraps the render + kit <style> in a DECLARATIVE shadow DOM (scoping generated styles) while keeping an
 * inert light-DOM body copy crawlable — but nothing proved it on a REAL serve. This drives a real
 * createRuntime().handle() over a REAL kit-html-backed RenderEngine configured to encapsulate, and
 * asserts the served body carries the declarative shadow root AND the indexable content (NFR-006), and
 * is still inert / never an iframe (Constitution P6).
 *
 * Creds-free: a fake AgentProvider yields a grounded plan; the REAL @ever-zero/kit-html lowering produces the
 * body; no model, no network.
 */

import { describe, it, expect } from "vitest";
import { createRuntime } from "@ever-zero/runtime";
import type {
  AgentProvider,
  GroundingProvider,
  RenderEngine,
  RenderPlan,
  RouteManifest,
  ResolvedProviders,
  Audience,
  Projection,
} from "@ever-zero/runtime";
import { createDefaultCache } from "@ever-zero/runtime";
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";
import type { PlanNode } from "@ever-zero/core";
import type { RenderHtmlOptions } from "@ever-zero/kit-html";

const CATALOG_ID = "ever.kit-html.default";
const CATALOG_VERSION = "1.0.0";

const manifest: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/jobs", parameterized: false }],
};

/** The grounded heading the served HTML must carry (the indexable content NFR-006 protects). */
const GROUNDED_HEADING = "Staff Engineer — Grounded";

/**
 * A REAL kit-html-backed RenderEngine for the runtime's project stage, configured with the given
 * renderer options (e.g. `{ encapsulate: "shadow" }`). The served human-html body is GENUINE kit-html
 * output — so the shadow-DOM wrapping the test asserts is produced by the real renderer, end-to-end.
 */
function kitHtmlRenderEngine(options?: RenderHtmlOptions): RenderEngine {
  return {
    kitVersion: CATALOG_VERSION,
    project(plan: RenderPlan, audience: Audience): Projection {
      const uiPlan: UIPlan = {
        root: nodeFromCore(plan.ir as PlanNode),
        catalogId: CATALOG_ID,
        catalogVersion: CATALOG_VERSION,
      };
      const { html } = renderHtml(uiPlan, undefined, options);
      const contentType =
        audience === "agent-json" ? "application/json; charset=utf-8" : "text/html; charset=utf-8";
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(html));
          controller.close();
        },
      });
      return { body, contentType };
    },
  };
}

/** A fake AgentProvider whose streamed plan is a grounded Hero (a real, kit-shaped core IR). */
function groundedAgent(): AgentProvider {
  const plan: RenderPlan = {
    ir: { type: "Hero", props: { title: GROUNDED_HEADING }, children: [] },
    provenance: [{ uri: "datarepo:facts/job-1.md", kind: "collection" }],
    links: [],
  };
  return {
    async generate() {
      return plan as unknown as never;
    },
    async *stream() {
      yield plan as unknown as never;
    },
  };
}

function makeGrounding(): GroundingProvider {
  return {
    async retrieve() {
      return [{ id: "datarepo:facts/job-1.md", uri: "datarepo:facts/job-1.md" }] as unknown as never;
    },
  };
}

function providersFor(options?: RenderHtmlOptions): ResolvedProviders {
  return {
    agent: groundedAgent(),
    grounding: makeGrounding(),
    cache: createDefaultCache(),
    render: kitHtmlRenderEngine(options),
    transformer: { async compile(s: string) { return { module: s, integrity: `sha256-${s.length}` }; } },
  } as unknown as ResolvedProviders;
}

describe("WHOLE-FLOW · Shadow-DOM encapsulation of the served body via createRuntime().handle() (CR-2)", () => {
  it("encapsulate:'shadow' → the served human-html body carries a declarative shadow root AND indexable text (FR-014, NFR-006)", async () => {
    const runtime = createRuntime(providersFor({ encapsulate: "shadow" }), { manifest });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");

    const body = await res.text();
    // The declarative shadow DOM wraps the render (FR-014).
    expect(body).toContain('<template shadowrootmode="open">');
    expect(body).toContain('data-ever-encapsulated="shadow"');
    // Crawlability (NFR-006): the grounded heading is in the light-DOM copy OUTSIDE the shadow template,
    // so a no-DSD crawler indexes it. It appears in both the shadow render and the light-DOM copy.
    expect(body).toContain("data-ever-light-dom");
    expect(body).toContain(GROUNDED_HEADING);
    const lightAt = body.indexOf("data-ever-light-dom");
    const tplClose = body.indexOf("</template>");
    expect(lightAt).toBeGreaterThan(tplClose);
    // Still inert, never an iframe/script (Constitution P6).
    expect(body).not.toContain("<iframe");
    expect(body).not.toContain("<script");
  });

  it("DEFAULT (no encapsulation) serves the prior body — no shadow root (additive, unchanged)", async () => {
    // The same flow without the option serves byte-compatible markup: a top-level data-ever-root, no
    // declarative shadow template — proving the encapsulation is opt-in and the default is untouched.
    const runtime = createRuntime(providersFor(), { manifest });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("data-ever-root");
    expect(body).not.toContain("shadowrootmode");
    expect(body).not.toContain("data-ever-encapsulated");
    // The grounded heading is still served (in the light DOM directly, the prior shape).
    expect(body).toContain(GROUNDED_HEADING);
  });
});
