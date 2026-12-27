/**
 * Plugin-binding behaviour for @ever-zero/kit-html (018-output-modes FR-010/FR-014; prereq for 004/018).
 *
 * The value bound under `RenderEngineRef` must now implement BOTH seams: @ever-zero/core's loose
 * `RenderEngine {render?, schema?}` (the kernel provider-token shape) AND the runtime's richer
 * `{ kitVersion, project, lower }` view, so the runtime's project stage drives the author's `output:`
 * mode through the kit's renderer REGISTRY on a real boot — not just in tests. This suite asserts:
 *
 *   - the DEFAULT boot (no `output:` selection, no injected renderers) renders BYTE-IDENTICAL to the
 *     existing inert-HTML/Solid path (the site/project floor, NFR-001);
 *   - with `output: app:islands` the engine's `lower` runs the REGISTRY lowering (island hooks kept);
 *   - an unregistered mode WARNS via the injected log seam AND falls back to the inert `project`
 *     lowering (returns `undefined` from `lower`), honest instead of silently degrading (FR-014, Q1);
 *   - an INJECTED renderer (e.g. `mobile`) makes that mode actually lower through the registry, with
 *     NO core/kernel change — the opt-in additional-target path (004/018, FR-009).
 *
 * Everything is creds-free + deterministic; the only "external" is a captured `warn` sink fake.
 */

import { describe, expect, it, vi } from "vitest";

import {
  createKitHtmlEngine,
  createKitHtmlPlugin,
  createDefaultRendererRegistry,
  createOutputModeRenderEngine,
  defaultCatalog,
  renderHtml,
  planFromCore,
  kitVersion as computeKitVersion,
  type KitHtmlLogger,
  type RendererPlugin,
} from "../index.js";
import type { PlanNode } from "@ever-zero/core";

/** Read a single-chunk byte stream body back to a string (the runtime's `Projection.body`). */
async function readStream(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return new TextDecoder().decode(
    chunks.reduce<Uint8Array>((acc, c) => {
      const next = new Uint8Array(acc.length + c.length);
      next.set(acc);
      next.set(c, acc.length);
      return next;
    }, new Uint8Array()),
  );
}

/** A core PlanNode IR (the `{ ir }` shape the runtime threads to project/lower). */
const ir: PlanNode = {
  type: "Hero",
  props: { title: "Careers" },
  children: [
    {
      type: "JobCard",
      props: { title: "Apply" },
      // a marked interactive node → an island hook the `app` lowering surfaces.
      interactivity: [{ kind: "event", action: "filterJobs" }],
    },
  ],
} as unknown as PlanNode;

/** A capturing log seam fake (the kernel logger / console both satisfy {@link KitHtmlLogger}). */
function captureLogger(): KitHtmlLogger & { messages: string[] } {
  const messages: string[] = [];
  return { messages, warn: (m: string) => messages.push(m) };
}

describe("kit-html RenderEngineRef binding (018 FR-010 prereq)", () => {
  it("binds an engine that satisfies BOTH the core (render/schema) and runtime (kitVersion/project/lower) seams", () => {
    const built = createKitHtmlPlugin();
    const engine = built.provides![0]!.impl as Record<string, unknown>;
    // Core seam — unchanged from `asCoreRenderEngine` (render + advertised catalog schema).
    expect(typeof engine.render).toBe("function");
    expect(engine.schema).toBeDefined();
    // Runtime seam — NEW: the registry-backed lower + project + cache-key field.
    expect(typeof engine.project).toBe("function");
    expect(typeof engine.lower).toBe("function");
    expect(typeof engine.kitVersion).toBe("string");
    expect((engine.kitVersion as string).length).toBeGreaterThan(0);
  });

  it("DEFAULT boot (no output selection, no renderers) projects BYTE-IDENTICAL inert HTML (NFR-001)", async () => {
    const engine = createKitHtmlEngine(defaultCatalog);
    const out = await engine.project({ ir }, "human-html");
    const body = await readStream(out.body);
    expect(out.contentType).toBe("text/html; charset=utf-8");
    // The reference is the exact inert-HTML the kit's renderer emits for the SAME bridged plan.
    const expected = renderHtml(
      planFromCore({ plan: ir } as never, {
        catalogId: defaultCatalog.id,
        catalogVersion: defaultCatalog.version,
      }),
    ).html;
    expect(body).toBe(expected);
  });

  it("kitVersion is the deterministic catalog-version hash (cache-key field, §10)", () => {
    const engine = createKitHtmlEngine(defaultCatalog);
    expect(engine.kitVersion).toBe(computeKitVersion(defaultCatalog.version).hash);
  });

  it("output: app:islands runs the REGISTRY lowering (island hook points kept on the body, FR-010)", async () => {
    const engine = createKitHtmlEngine(defaultCatalog);
    const lowered = await engine.lower({ ir }, "human-html", "app", "islands");
    expect(lowered).toBeDefined();
    const body = await readStream(lowered!.body);
    // An app(islands) lowering keeps the declarative island hook attributes (vs the static `site` body).
    expect(body).toContain("data-ever-island");
    expect(body).toContain('data-ever-action="filterJobs"');
    // Still inert — never an iframe/script (Constitution P6).
    expect(body).not.toContain("<iframe");
    expect(body).not.toContain("<script");
  });

  it("output: site strips island hooks so the served body is GENUINELY static (FR-004)", async () => {
    const engine = createKitHtmlEngine(defaultCatalog);
    const lowered = await engine.lower({ ir }, "human-html", "site");
    expect(lowered).toBeDefined();
    const body = await readStream(lowered!.body);
    expect(body).not.toContain("data-ever-island");
  });

  it("an UNREGISTERED mode WARNS via the log seam and falls back (lower returns undefined, FR-014/Q1)", async () => {
    const logger = captureLogger();
    const engine = createKitHtmlEngine(defaultCatalog, { logger });
    // `mobile` has no renderer in the default registry → lower declines (caller falls back to project).
    const lowered = await engine.lower({ ir }, "human-html", "mobile");
    expect(lowered).toBeUndefined();
    expect(logger.messages).toHaveLength(1);
    expect(logger.messages[0]).toContain("mobile");
    expect(logger.messages[0]).toContain("no renderer registered");
    expect(logger.messages[0]).toContain("[@ever-zero/kit-html]");
  });

  it("an unregistered app SUB-mode (app:rsc) WARNS naming the full mode:subMode target (FR-014)", async () => {
    const logger = captureLogger();
    const engine = createKitHtmlEngine(defaultCatalog, { logger });
    // The default registry keys app under `app:islands` (NOT bare `app`), so `app:rsc` resolves no
    // renderer → the engine warns naming the FULL `app:rsc` target and falls back to project (Q1).
    const lowered = await engine.lower({ ir }, "human-html", "app", "rsc");
    expect(lowered).toBeUndefined();
    expect(logger.messages).toHaveLength(1);
    expect(logger.messages[0]).toContain("app:rsc");
  });

  it("a NON-kit mode (not site/app/mobile) declines WITHOUT a warning (it was never a kit target)", async () => {
    const logger = captureLogger();
    const engine = createKitHtmlEngine(defaultCatalog, { logger });
    const lowered = await engine.lower({ ir }, "human-html", "totally-unknown");
    expect(lowered).toBeUndefined();
    expect(logger.messages).toHaveLength(0); // not a kit mode → not an "unshipped target" warning
  });

  it("an INJECTED renderer makes a new mode actually lower through the registry (004/018 FR-009)", async () => {
    const logger = captureLogger();
    // A minimal opt-in `mobile` renderer — emits a marker so we can prove the registry lowering ran.
    const mobileRenderer: RendererPlugin = {
      mode: "mobile",
      hydration: "none",
      maturity: "experimental",
      lower: (input) => ({ html: `<main data-mobile-shell>${input.plan.root.component}</main>` }),
    };
    const engine = createKitHtmlEngine(defaultCatalog, {
      renderers: [mobileRenderer],
      logger,
    });
    const lowered = await engine.lower({ ir }, "human-html", "mobile");
    expect(lowered).toBeDefined();
    const body = await readStream(lowered!.body);
    expect(body).toContain("data-mobile-shell");
    expect(body).toContain("Hero");
    // The injected renderer shipped the mode → NO unshipped-target warning.
    expect(logger.messages).toHaveLength(0);
  });

  it("injecting via an explicit rendererRegistry resolves the added mode too", async () => {
    const registry = createDefaultRendererRegistry();
    const engine = createKitHtmlEngine(defaultCatalog, {
      rendererRegistry: registry,
      renderers: [
        {
          mode: "mobile",
          hydration: "none",
          maturity: "experimental",
          lower: () => ({ html: "<x-shell></x-shell>" }),
        },
      ],
    });
    const lowered = await engine.lower({ ir }, "human-html", "mobile");
    const body = await readStream(lowered!.body);
    expect(body).toContain("<x-shell>");
  });

  it("the default registry (no injection) reports site + app maturity only — mobile is unshipped", () => {
    const registry = createDefaultRendererRegistry();
    const modes = registry.rendererMaturity().map((e) => (e.subMode ? `${e.mode}:${e.subMode}` : e.mode));
    expect(modes).toContain("site");
    expect(modes).toContain("app:islands");
    expect(modes).not.toContain("mobile");
  });

  it("onUnshippedMode is GUARDED — even a throwing sink never breaks the serve path (never throw, NFR-001)", async () => {
    const seen: string[] = [];
    const engine = createOutputModeRenderEngine({
      kitVersion: "kv",
      catalogId: defaultCatalog.id,
      catalogVersion: defaultCatalog.version,
      onUnshippedMode: (w) => {
        seen.push(w.mode);
        throw new Error("a misbehaving log sink must NOT escalate to a serve failure");
      },
    });
    // The engine wraps the callback in a try/catch, so an unshipped mode still safely returns undefined
    // (the caller falls back to project) instead of throwing at serve time — the safe-fallback floor.
    const lowered = await engine.lower({ ir }, "human-html", "mobile");
    expect(lowered).toBeUndefined();
    expect(seen).toEqual(["mobile"]); // the callback DID fire (the warning is emitted) — but was guarded.
  });

  it("a custom logger receives the warning when the plugin engine falls back", async () => {
    const warn = vi.fn();
    const engine = createKitHtmlEngine(defaultCatalog, { logger: { warn } });
    await engine.lower({ ir }, "human-html", "mobile");
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toContain("mobile");
  });
});
