/**
 * Output-mode → renderer selection wiring (018-output-modes, FR-010 / §61).
 *
 * Proves the author's `output:` setting actually drives SERVE-TIME lowering through the real request
 * path (`createRuntime().handle()`): the project stage resolves the effective mode per route (global
 * + per-route override) and dispatches to `RenderEngine.lower(plan, audience, mode, subMode?)` instead
 * of the bare `project` — selecting the lowering TARGET (e.g. `site` static HTML with ZERO hydration
 * islands vs `app` with island hook points) from the SAME plan. Unshipped modes degrade safely: an
 * engine whose `lower` returns `undefined` falls back to the inert `project` lowering (no throw, Q1).
 *
 * The fake RenderEngine mirrors the kit-html site/app distinction (kit-html proves site.html === app.html
 * minus hydration in kit-html.test.ts; here we prove the RUNTIME selects the right target). When no
 * `output` config is set, the runtime lowers via `project` exactly as before — byte-identical. No model,
 * no network, no kit: the deterministic fakes + the real runtime project stage.
 */

import { describe, it, expect } from "vitest";
import { createRuntime, OutputModeResolver, RenderTier } from "../src/index.js";
import type {
  Audience,
  Projection,
  RenderEngine,
  RenderPlan,
  RouteManifest,
} from "../src/index.js";
import { makeProviders, makeFakeAgent, planFor, streamToString } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/jobs", parameterized: false },
    { pattern: "/app", parameterized: false },
    { pattern: "/app/dashboard", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

/**
 * A mode-aware RenderEngine. `project` is the audience-only floor (mode-agnostic, like the default).
 * `lower` is mode-aware: `site` ships ZERO islands; `app` emits an island hook marker; an UNSHIPPED
 * mode (anything else, e.g. `mobile`) returns `undefined` so the runtime falls back to `project`.
 * Each path records what it did so a test can assert which lowering ran and the island count.
 */
function makeModeAwareRender(record: {
  lowerCalls?: { mode: string; subMode?: string }[];
  projectCalls?: Audience[];
}): RenderEngine {
  const bodyOf = (text: string): ReadableStream<Uint8Array> =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
  const labelOf = (plan: RenderPlan): string =>
    plan.ir && typeof plan.ir === "object"
      ? ((plan.ir as { props?: { label?: string } }).props?.label ?? "")
      : "";
  return {
    kitVersion: "kit-1",
    project(plan: RenderPlan, audience: Audience): Projection {
      record.projectCalls?.push(audience);
      // The bare project lowering is inert (zero islands) — the prior default behaviour.
      return {
        body: bodyOf(`mode=PROJECT;audience=${audience};islands=0;label=${labelOf(plan)}`),
        contentType: "text/html; charset=utf-8",
      };
    },
    lower(plan: RenderPlan, audience: Audience, mode: string, subMode?: string): Projection | undefined {
      record.lowerCalls?.push({ mode, ...(subMode ? { subMode } : {}) });
      if (mode === "site") {
        // site → zero hydration islands (FR-004).
        return {
          body: bodyOf(`mode=site;audience=${audience};islands=0;label=${labelOf(plan)}`),
          contentType: "text/html; charset=utf-8",
        };
      }
      if (mode === "app") {
        // app → island hook points for the marked node (NFR-006). Mark ONE island.
        return {
          body: bodyOf(
            `mode=app;subMode=${subMode ?? "islands"};audience=${audience};islands=1;data-ever-island;label=${labelOf(plan)}`,
          ),
          contentType: "text/html; charset=utf-8",
        };
      }
      // An UNSHIPPED mode (e.g. "mobile") has no concrete renderer → decline so the caller falls back.
      return undefined;
    },
  };
}

describe("output-mode wiring — the author `output:` drives serve-time lowering (FR-010)", () => {
  it("a `site` route serves the inert site lowering (0 islands) via RenderEngine.lower", async () => {
    const lowerCalls: { mode: string; subMode?: string }[] = [];
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("home") }),
      render: makeModeAwareRender({ lowerCalls }),
    });
    const runtime = createRuntime(providers, { manifest, output: { mode: "site" } });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    const body = await res.text();

    expect(res.status).toBe(200);
    // The author's mode reached the engine via `lower` (not the bare `project`).
    expect(lowerCalls).toEqual([{ mode: "site" }]);
    expect(body).toContain("mode=site");
    expect(body).toContain("islands=0");
    expect(body).not.toContain("data-ever-island");
  });

  it("an `app` route carries island hook points — the SAME plan, a different lowering target", async () => {
    const lowerCalls: { mode: string; subMode?: string }[] = [];
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("dash") }),
      render: makeModeAwareRender({ lowerCalls }),
    });
    const runtime = createRuntime(providers, {
      manifest,
      output: { mode: "app", subMode: "islands" },
    });

    const res = await runtime.handle(new Request("https://site.local/app/dashboard"));
    const body = await res.text();

    expect(lowerCalls).toEqual([{ mode: "app", subMode: "islands" }]);
    expect(body).toContain("mode=app");
    expect(body).toContain("islands=1");
    expect(body).toContain("data-ever-island");
  });

  it("a PER-ROUTE override beats the global mode (longest-prefix), FR-003", async () => {
    const lowerCalls: { mode: string; subMode?: string }[] = [];
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("p") }),
      render: makeModeAwareRender({ lowerCalls }),
    });
    // Global is `site`, but /app (and its descendants) override to `app`.
    const runtime = createRuntime(providers, {
      manifest,
      output: { mode: "site", routes: { "/app": { mode: "app" } } },
    });

    // /about uses the global site mode…
    const about = await runtime.handle(new Request("https://site.local/about"));
    expect(await about.text()).toContain("mode=site");

    // …/app/dashboard inherits the /app override (longest-prefix) → app islands.
    const dash = await runtime.handle(new Request("https://site.local/app/dashboard"));
    const dashBody = await dash.text();
    expect(dashBody).toContain("mode=app");
    expect(dashBody).toContain("data-ever-island");

    expect(lowerCalls).toEqual([{ mode: "site" }, { mode: "app" }]);
  });

  it("an UNSHIPPED mode falls back SAFELY to the inert project lowering — no throw (Q1, FR-014)", async () => {
    const lowerCalls: { mode: string; subMode?: string }[] = [];
    const projectCalls: Audience[] = [];
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("m") }),
      render: makeModeAwareRender({ lowerCalls, projectCalls }),
    });
    // `mobile` has no concrete renderer in the fake → `lower` returns undefined.
    const runtime = createRuntime(providers, { manifest, output: { mode: "mobile" } });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    const body = await res.text();

    expect(res.status).toBe(200); // safe fallback, never a throw
    // `lower` was consulted for `mobile`…
    expect(lowerCalls).toEqual([{ mode: "mobile" }]);
    // …declined → the project stage fell back to the inert `project` lowering.
    expect(projectCalls).toEqual(["human-html"]);
    expect(body).toContain("mode=PROJECT");
    expect(body).toContain("islands=0");
  });

  it("is OPT-IN: with no `output` config the engine's `lower` is NEVER consulted (byte-identical to before)", async () => {
    const lowerCalls: { mode: string; subMode?: string }[] = [];
    const projectCalls: Audience[] = [];
    const providers = makeProviders({
      agent: makeFakeAgent({ plan: planFor("x") }),
      render: makeModeAwareRender({ lowerCalls, projectCalls }),
    });
    // No `output` → the project stage uses the bare `project` path (the prior behaviour).
    const runtime = createRuntime(providers, { manifest });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    const body = await res.text();

    expect(lowerCalls).toEqual([]); // the mode wiring is not engaged
    expect(projectCalls).toEqual(["human-html"]); // lowered via project, exactly as before
    expect(body).toContain("mode=PROJECT");
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
  });

  it("the same plan lowers to site vs app DIFFERING ONLY in hydration (mode is the only variable)", async () => {
    // Drive the SAME route + plan under two global modes; assert the bodies differ only in the
    // hydration marker — the runtime selected the target, the plan/audience are constant.
    const plan = planFor("same-plan");
    const siteRuntime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan }), render: makeModeAwareRender({}) }),
      { manifest, output: { mode: "site" } },
    );
    const appRuntime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan }), render: makeModeAwareRender({}) }),
      { manifest, output: { mode: "app" } },
    );

    const siteBody = await streamToString(
      (await siteRuntime.handle(new Request("https://site.local/jobs"))).body,
    );
    const appBody = await streamToString(
      (await appRuntime.handle(new Request("https://site.local/jobs"))).body,
    );

    // Both carry the same plan label + audience; site has 0 islands, app has the hook point.
    expect(siteBody).toContain("label=same-plan");
    expect(appBody).toContain("label=same-plan");
    expect(siteBody).toContain("islands=0");
    expect(appBody).toContain("islands=1");
    expect(siteBody).not.toContain("data-ever-island");
    expect(appBody).toContain("data-ever-island");
  });
});

describe("OutputModeResolver — global + per-route longest-prefix (018 FR-003)", () => {
  it("returns the global mode when no route override matches", () => {
    const r = new OutputModeResolver({ mode: "site" });
    expect(r.modeFor("/anything")).toEqual({ mode: "site" });
    expect(r.modeFor("/")).toEqual({ mode: "site" });
  });

  it("a route override wins, and applies to descendants by longest-prefix", () => {
    const r = new OutputModeResolver({
      mode: "site",
      routes: { "/app": { mode: "app", subMode: "islands" }, "/app/admin": { mode: "app", subMode: "rsc" } },
    });
    expect(r.modeFor("/about")).toEqual({ mode: "site" }); // global
    expect(r.modeFor("/app")).toEqual({ mode: "app", subMode: "islands" }); // exact
    expect(r.modeFor("/app/dashboard")).toEqual({ mode: "app", subMode: "islands" }); // prefix
    expect(r.modeFor("/app/admin/users")).toEqual({ mode: "app", subMode: "rsc" }); // longest prefix wins
  });

  it("normalizes away an absent subMode so equal modes compare equal", () => {
    const r = new OutputModeResolver({ mode: "site" });
    expect(r.modeFor("/x")).toEqual({ mode: "site" });
    expect("subMode" in r.modeFor("/x")).toBe(false);
  });
});
