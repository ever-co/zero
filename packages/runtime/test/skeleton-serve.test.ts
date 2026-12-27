/**
 * Serve the skeleton from Runtime.handle for a still-building route (030-progressive-instant-home,
 * §60, FR-003, NFR-006, CR-4).
 *
 * `renderSkeleton` was real + unit-tested (instant-home-tail.test.ts) but `handle.ts` never served it
 * — a request for an unbuilt route forced a full synthesis. This suite proves the WIRING: with a
 * `buildState` port reporting a route `'building'`, a cache-missing request for that route is served a
 * stable, crawlable 200 SKELETON (never a 404/redirect, never a model call); once the background tail
 * caches the live render and the state flips to `'live'`, the SAME URL returns the live page — the
 * "resolves in place" guarantee at request level (the URL is stable throughout, NFR-006). DEFAULT
 * (no buildState) is byte-identical to before. Creds-free in-process runtime fakes.
 */

import { describe, it, expect, vi } from "vitest";
import { createRuntime, RenderTier, buildKeyFor } from "../src/index.js";
import type { RouteManifest, RouteBuildStatus } from "../src/index.js";
import { makeProviders, makeFakeAgent, planFor } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [
    { pattern: "/jobs", parameterized: false },
    { pattern: "/about", parameterized: false },
  ],
};

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

describe("skeleton serve — a still-building route serves a crawlable 200 skeleton (FR-003)", () => {
  it("returns the skeleton (200, build-state header, indexable) for a route marked building — no model call", async () => {
    const onCall = vi.fn();
    const building = new Set<string>(["/jobs"]);
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs"), onCall }) }), {
      manifest,
      buildState: (route) => (building.has(route) ? "building" : "live"),
    });

    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200); // a real, indexable URL — never a 404/redirect (NFR-006, Principle 11)
    expect(res.headers.get("x-ever-build-state")).toBe("building");
    const body = await res.text();
    expect(body).toContain('data-ever-skeleton="true"');
    expect(body).toContain("index,follow"); // crawlable, never noindex by default
    // INVARIANT: serving a skeleton makes NO AgentProvider call (it short-circuits before generate).
    expect(onCall).not.toHaveBeenCalled();
  });

  it("the SAME URL returns the LIVE render once the tail builds it and the state flips to live (resolves in place)", async () => {
    const onCall = vi.fn();
    const building = new Set<string>(["/jobs"]);
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs"), onCall }) }), {
      manifest,
      buildState: (route) => (building.has(route) ? "building" : "live"),
    });

    // 1) While BUILDING: the skeleton is served (no model call).
    const skeleton = await runtime.handle(new Request("https://site.local/jobs", { headers: { "user-agent": DESKTOP_UA } }));
    expect(skeleton.headers.get("x-ever-build-state")).toBe("building");
    await skeleton.text();
    expect(onCall).not.toHaveBeenCalled();

    // 2) The BACKGROUND TAIL builds /jobs through the real pipeline (CR-3) → caches the live render for
    //    the prebake/desktop visitor class. This is the same-machinery build the tail runs.
    const outcome = await runtime.backgroundPipeline.render({
      route: "/jobs",
      intent: "jobs board",
      key: buildKeyFor("/jobs", "kit-1", manifest.version),
    });
    expect(outcome.state).toBe("live");
    expect(onCall).toHaveBeenCalledTimes(1); // the ONE build/model call, off the critical path

    // 3) The tail completed → the route is no longer building. The SAME URL now returns the LIVE page
    //    (an L1 hit from the tail-filled cache), not a skeleton — the page resolved IN PLACE (NFR-006).
    building.delete("/jobs");
    const live = await runtime.handle(new Request("https://site.local/jobs", { headers: { "user-agent": DESKTOP_UA } }));
    expect(live.headers.get("x-ever-build-state")).toBeNull(); // not a skeleton anymore
    expect(live.headers.get("x-ever-cache")).toBe("l1"); // served from the tail-filled cache
    expect(live.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen));
    const body = await live.text();
    expect(body).not.toContain('data-ever-skeleton="true"'); // the real render, not the placeholder
    // No NEW model call on the live serve (the tail's build was reused — built exactly once).
    expect(onCall).toHaveBeenCalledTimes(1);
  });

  it("a route NOT marked building generates normally even with a buildState port bound (no false skeletons)", async () => {
    const onCall = vi.fn();
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("about"), onCall }) }), {
      manifest,
      buildState: (route) => (route === "/jobs" ? "building" : "live"),
    });
    // /about is `live` → a miss generates exactly as before (a real Tier-3 render, not a skeleton).
    const res = await runtime.handle(new Request("https://site.local/about"));
    expect(res.headers.get("x-ever-build-state")).toBeNull();
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
    expect(res.headers.get("x-ever-cache")).toBe("miss");
    expect(onCall).toHaveBeenCalledTimes(1);
  });

  it("a resolver-supplied intent gives the skeleton a crawlable label", async () => {
    const runtime = createRuntime(makeProviders(), {
      manifest,
      buildState: () => ({ state: "building", intent: "Open robotics roles" }) as RouteBuildStatus,
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    const body = await res.text();
    expect(body).toContain("Open robotics roles"); // the crawlable intent the resolver supplied
  });

  it("DEFAULT (no buildState port) is byte-identical — every miss generates, never a skeleton", async () => {
    const onCall = vi.fn();
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs"), onCall }) }), {
      manifest,
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.headers.get("x-ever-build-state")).toBeNull(); // no skeleton path
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
    expect(onCall).toHaveBeenCalledTimes(1); // the miss generated, as before
  });
});
