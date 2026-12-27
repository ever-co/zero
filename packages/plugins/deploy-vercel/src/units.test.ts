/**
 * @ever-zero/deploy-vercel — pure-unit + contract tests over the building blocks.
 *
 * Covers the side-effect-free surface that the deploy() pipeline composes:
 *   - the fixed Vercel tier mapping (§15.3 b / §37 Table 19, FR-004),
 *   - the deploy-time guards (NFR-008, Appendix L.5, spec edge case "Vercel + Bun"),
 *   - the Build Output API plan emitted from a BuildArtifact (Ref 23, acceptance #2),
 *   - the route → static-path sanitiser, and
 *   - the analytics point normaliser (FR-011, §8.1).
 *
 * No IO: nothing here writes to disk, opens a socket, or reaches an LLM/DB.
 */

import { describe, expect, it } from "vitest";

import {
  DEFAULT_ISR_REVALIDATE_SECONDS,
  NITRO_VERCEL_HANDLER_EXPORT,
  planBuildOutput,
  RENDER_FUNCTION,
  renderEntrySource,
  staticPathFor,
} from "./build-output.js";
import {
  assertKnownTarget,
  assertNativeBinaryServable,
  assertPresetAllowed,
  DeployGuardError,
  FIRST_PARTY_TARGETS,
  VERCEL_TARGET,
} from "./guard.js";
import { isVercelStaticTier0, VERCEL_TIERS } from "./tiers.js";
import {
  aggregateAnalyticsEvents,
  coerceAnalyticsEvents,
  normalizeVercelPoint,
  VERCEL_ANALYTICS_HOST,
  VERCEL_ANALYTICS_PATH,
  VERCEL_ANALYTICS_SCHEMA,
  VERCEL_TOKEN_SECRET,
} from "./analytics.js";
import type { BuildArtifact, TierMapping } from "./contract.js";

function fakeArtifact(overrides: Partial<BuildArtifact> = {}): BuildArtifact {
  return {
    tier0Routes: [
      { route: "/", html: "<!doctype html><title>home</title>" },
      { route: "/docs", html: "<!doctype html><title>docs</title>" },
    ],
    runtimeBundleRef: "nitro://.vercel/output/functions/render.func/handler.mjs",
    dataVersion: "data@abc",
    trafficVersion: "traffic@def",
    builtFromRepoOnly: true,
    ...overrides,
  };
}

// --- tier mapping (acceptance #2, §37 Table 19) ---------------------------------

describe("VERCEL_TIERS — the fixed host mapping (FR-004, acceptance #2)", () => {
  it("maps Tier-0 → static output, Tier-1 → ISR/data-cache, pipeline → Fluid Compute", () => {
    expect(VERCEL_TIERS.tier0).toEqual({ kind: "vercel-static-output" });
    expect(VERCEL_TIERS.tier1).toEqual({ kind: "vercel-isr", usesDataCache: true });
    expect(VERCEL_TIERS.pipeline).toBe("fluid-compute");
  });

  it("is frozen so no caller can mutate the contract", () => {
    expect(Object.isFrozen(VERCEL_TIERS)).toBe(true);
    expect(() => {
      (VERCEL_TIERS as { pipeline: string }).pipeline = "cf-worker";
    }).toThrow();
  });

  it("isVercelStaticTier0 recognises the Vercel static fast-path and rejects others", () => {
    expect(isVercelStaticTier0(VERCEL_TIERS)).toBe(true);
    const cf: TierMapping = {
      tier0: { kind: "cf-static-assets" },
      tier1: { kind: "cf-workers-kv", holdsSemanticCache: true },
      pipeline: "cf-worker",
    };
    expect(isVercelStaticTier0(cf)).toBe(false);
  });
});

// --- guards (NFR-008, Appendix L.5, spec edge cases) ----------------------------

describe("guards — loud, attributable deploy-time failures (NFR-008)", () => {
  it("rejects the Nitro bun preset on the vercel target (edge case: Vercel + Bun)", () => {
    expect(() => assertPresetAllowed("vercel", "bun")).toThrow(DeployGuardError);
    expect(() => assertPresetAllowed("vercel", "bun")).toThrow(/Vercel's own path/i);
  });

  it("allows every non-bun preset on the vercel target (built on Node, runs on Fluid Compute)", () => {
    expect(() => assertPresetAllowed("vercel", "node-server")).not.toThrow();
    expect(() => assertPresetAllowed("vercel", "deno-server")).not.toThrow();
    expect(() => assertPresetAllowed("vercel", "deno-deploy")).not.toThrow();
  });

  it("does not police bun on a non-vercel target (that is deploy-node's call, FR-007)", () => {
    expect(() => assertPresetAllowed("node", "bun")).not.toThrow();
  });

  it("names the first-party targets on an unknown/ambiguous token (acceptance #1)", () => {
    expect(() => assertKnownTarget("railway")).toThrow(DeployGuardError);
    expect(() => assertKnownTarget("railway")).toThrow(/node, vercel, cloudflare/);
    expect(() => assertKnownTarget(VERCEL_TARGET)).not.toThrow();
    // The error must enumerate exactly the first-party MVP set.
    expect(FIRST_PARTY_TARGETS).toEqual(["node", "vercel", "cloudflare"]);
  });

  it("treats native-binary servability as a no-op for Vercel (full Node, no edge constraint)", () => {
    expect(() => assertNativeBinaryServable("vercel", "better-sqlite3")).not.toThrow();
    // Calling the vercel guard with another target is itself well-defined: it throws, never silent.
    expect(() => assertNativeBinaryServable("cloudflare", "better-sqlite3")).toThrow(DeployGuardError);
  });
});

// --- Build Output API plan (Ref 23, acceptance #2) ------------------------------

describe("planBuildOutput — the Build Output API v3 tree (acceptance #2, Ref 23)", () => {
  it("emits config version 3 with a prebaked static rule per Tier-0 route + an ISR catch-all", () => {
    const plan = planBuildOutput(fakeArtifact(), VERCEL_TIERS);

    expect(plan.config.version).toBe(3);

    // Two prebaked routes, then the framework `/__ever/revalidate` rule (CR-3), then the render
    // catch-all (order is load-bearing: static wins first; the revalidate POST must precede the
    // catch-all). The revalidate rule is additive — it sits between the prebaked heads and the render.
    expect(plan.config.routes).toHaveLength(4);
    expect(plan.config.routes[0]).toMatchObject({ dest: "/index.html", continue: false });
    expect(plan.config.routes[1]).toMatchObject({ dest: "/docs/index.html", continue: false });
    expect(plan.config.routes[2]).toMatchObject({ dest: "/__ever/revalidate", continue: false });

    const renderRoute = plan.config.routes[3]!;
    expect(renderRoute.src).toBe("^/(.*)$");
    expect(renderRoute.dest).toBe("/render");
    // Tier-1 is vercel-isr → the catch-all carries an ISR/data-cache revalidation header.
    expect(renderRoute.headers?.["cache-control"]).toBe(
      `s-maxage=${DEFAULT_ISR_REVALIDATE_SECONDS}, stale-while-revalidate`,
    );
  });

  it("places each prebaked Tier-0 route's HTML as a static file (Tier-0 → static output)", () => {
    const plan = planBuildOutput(fakeArtifact(), VERCEL_TIERS);
    expect(plan.staticFiles).toEqual([
      { path: "static/index.html", contents: "<!doctype html><title>home</title>" },
      { path: "static/docs/index.html", contents: "<!doctype html><title>docs</title>" },
    ]);
  });

  it("declares the Fluid-Compute render function (full Node, streaming) — pipeline mapping", () => {
    const plan = planBuildOutput(fakeArtifact(), VERCEL_TIERS);
    const vcConfig = plan.functionFiles.find(
      (f) => f.path === `${RENDER_FUNCTION}/.vc-config.json`,
    );
    expect(vcConfig).toBeDefined();
    const parsed = JSON.parse(vcConfig!.contents);
    expect(parsed.launcherType).toBe("Nodejs");
    expect(parsed.supportsResponseStreaming).toBe(true);
    expect(parsed.runtime).toMatch(/^nodejs/);

    // The entry re-exports the artifact's already-built Nitro handler — never re-runs Nitro here.
    const entry = plan.functionFiles.find((f) => f.path === `${RENDER_FUNCTION}/index.mjs`);
    expect(entry!.contents).toContain(fakeArtifact().runtimeBundleRef);
    // It re-exports the PINNED Nitro vercel-preset handler export (`default`) — not a blind guess.
    expect(entry!.contents).toContain(`export { default } from`);
  });

  it("honours a per-deploy ISR revalidation override", () => {
    const plan = planBuildOutput(fakeArtifact(), VERCEL_TIERS, { isrRevalidateSeconds: 300 });
    expect(plan.config.routes.at(-1)!.headers?.["cache-control"]).toBe(
      "s-maxage=300, stale-while-revalidate",
    );
  });

  it("omits the ISR header when Tier-1 is NOT time-revalidated (mapping drives the rule)", () => {
    // A non-ISR tier1 (e.g. a disk store) must not get an ISR cache-control header.
    const diskTiers: TierMapping = {
      tier0: { kind: "vercel-static-output" },
      tier1: { kind: "disk" },
      pipeline: "fluid-compute",
    };
    const plan = planBuildOutput(fakeArtifact(), diskTiers);
    expect(plan.config.routes.at(-1)!.headers).toBeUndefined();
  });

  it("handles a zero-prebake artifact: the revalidate rule + the render catch-all, no static files", () => {
    const plan = planBuildOutput(fakeArtifact({ tier0Routes: [] }), VERCEL_TIERS);
    expect(plan.staticFiles).toHaveLength(0);
    // No prebaked heads, but the framework `/__ever/revalidate` rule (CR-3) still precedes the render
    // catch-all — so a zero-prebake deploy still serves the revalidation route.
    expect(plan.config.routes).toHaveLength(2);
    expect(plan.config.routes[0]!.dest).toBe("/__ever/revalidate");
    expect(plan.config.routes.at(-1)!.dest).toBe("/render");
  });

  it("rejects a non-positive / non-integer ISR revalidation override (would defeat Tier-1 ISR)", () => {
    for (const bad of [0, -60, 1.5, Number.NaN]) {
      expect(() =>
        planBuildOutput(fakeArtifact(), VERCEL_TIERS, { isrRevalidateSeconds: bad }),
      ).toThrow(/positive integer/i);
    }
  });

  it("refuses two Tier-0 routes that collide on the same static file (NFR-002 determinism)", () => {
    // `/docs` and `/docs/` both map to `static/docs/index.html` — emitting both would collide.
    const colliding = fakeArtifact({
      tier0Routes: [
        { route: "/docs", html: "<p>one</p>" },
        { route: "/docs/", html: "<p>two</p>" },
      ],
    });
    expect(() => planBuildOutput(colliding, VERCEL_TIERS)).toThrow(/map to the static file/i);
  });

  it("still allows distinct routes that map to distinct static files (no false positive)", () => {
    const plan = planBuildOutput(
      fakeArtifact({
        tier0Routes: [
          { route: "/", html: "<p>home</p>" },
          { route: "/docs", html: "<p>docs</p>" },
        ],
      }),
      VERCEL_TIERS,
    );
    expect(plan.staticFiles).toHaveLength(2);
  });
});

// --- renderEntrySource — the PINNED Nitro vercel-preset handler entry (Ref 23) --------------------

describe("renderEntrySource — re-exports the pinned Nitro vercel-preset handler export", () => {
  it("pins the handler export name to `default` (the preset's runtime entry exports `default`)", () => {
    // nitropack .../presets/vercel/runtime/vercel.mjs ends with `export default listener;`.
    expect(NITRO_VERCEL_HANDLER_EXPORT).toBe("default");
  });

  it("re-exports the pinned `default` export from the artifact's bundle ref (loadable entry)", () => {
    const ref = "nitro://.vercel/output/functions/render.func/handler.mjs";
    const src = renderEntrySource(ref);
    // Both a named `default` re-export and the default binding resolve to the Nitro handler.
    expect(src).toContain(`export { default } from ${JSON.stringify(ref)};`);
    expect(src).toContain(`export { default as default } from ${JSON.stringify(ref)};`);
  });

  it("JSON-encodes the specifier so an odd path can't break the generated module", () => {
    const ref = `./weird"path/handler.mjs`;
    const src = renderEntrySource(ref);
    // The specifier is a valid JSON string literal — the embedded quote is escaped, not raw.
    expect(src).toContain(JSON.stringify(ref));
    expect(src).not.toContain(`from "./weird"path`);
  });

  it("rejects an empty/blank bundle ref (an entry that would fail to load) — NFR-008", () => {
    expect(() => renderEntrySource("")).toThrow(/non-empty module specifier/i);
    expect(() => renderEntrySource("   ")).toThrow(/non-empty module specifier/i);
    expect(() => renderEntrySource(undefined as unknown as string)).toThrow(
      /non-empty module specifier/i,
    );
  });

  it("planBuildOutput fails loudly when the artifact carries a blank runtimeBundleRef", () => {
    expect(() => planBuildOutput(fakeArtifact({ runtimeBundleRef: "" }), VERCEL_TIERS)).toThrow(
      /runtimeBundleRef/i,
    );
  });
});

// --- staticPathFor edge cases ---------------------------------------------------

describe("staticPathFor — route → static file path", () => {
  it("maps the root route to index.html", () => {
    expect(staticPathFor("/")).toBe("index.html");
    expect(staticPathFor("")).toBe("index.html");
  });

  it("gives directory-style routes an index.html so the static fast path resolves", () => {
    expect(staticPathFor("/docs")).toBe("docs/index.html");
    expect(staticPathFor("/blog/post")).toBe("blog/post/index.html");
  });

  it("keeps a file-extension route as-is (e.g. sitemap.xml)", () => {
    expect(staticPathFor("/sitemap.xml")).toBe("sitemap.xml");
    expect(staticPathFor("/robots.txt")).toBe("robots.txt");
  });

  it("strips leading and trailing slashes", () => {
    expect(staticPathFor("///docs///")).toBe("docs/index.html");
  });
});

// --- analytics normaliser (FR-011, §8.1) — documented `vercel.analytics.v2` schema --------------

describe("normalizeVercelPoint — one documented analytics event → in-repo summary row (FR-011)", () => {
  it("treats a single pageview as one hit (demand 1), grouping by the route PATTERN", () => {
    // The drains schema is per-EVENT (no count). The `route` pattern is the preferred grouping key.
    expect(
      normalizeVercelPoint({ eventType: "pageview", route: "/blog/[slug]", path: "/blog/hello" }),
    ).toEqual({ route: "/blog/[slug]", demand: 1 });
  });

  it("falls back to the concrete path when no route pattern is present", () => {
    expect(normalizeVercelPoint({ eventType: "pageview", path: "/pricing" })).toEqual({
      route: "/pricing",
      demand: 1,
    });
  });

  it("fills recency from the event's millisecond timestamp when present", () => {
    expect(
      normalizeVercelPoint({ eventType: "pageview", path: "/", timestamp: 1717000000000 }),
    ).toEqual({ route: "/", demand: 1, recency: 1717000000000 });
    // Without a timestamp, recency is left for the runtime to fill from its own log.
    expect(normalizeVercelPoint({ eventType: "pageview", path: "/" })).not.toHaveProperty("recency");
  });

  it("treats a missing eventType as a pageview (legacy payloads still enrich)", () => {
    expect(normalizeVercelPoint({ path: "/" })).toEqual({ route: "/", demand: 1 });
  });

  it("ignores custom (non-pageview) events and route-less rows (nothing to attribute)", () => {
    expect(normalizeVercelPoint({ eventType: "event", eventName: "button_click", path: "/" } as never)).toBeUndefined();
    expect(normalizeVercelPoint({ eventType: "pageview" })).toBeUndefined();
  });

  it("pins the least-privilege host, documented schema + path, and secret NAME (FR-014)", () => {
    expect(VERCEL_ANALYTICS_HOST).toBe("api.vercel.com");
    expect(VERCEL_TOKEN_SECRET).toBe("VERCEL_TOKEN");
    // The schema is the documented Web Analytics Drains contract — not a guessed shape.
    expect(VERCEL_ANALYTICS_SCHEMA).toBe("vercel.analytics.v2");
    // The endpoint is a real `v1` Web Analytics resource on the declared host (token-gated).
    expect(VERCEL_ANALYTICS_PATH).toMatch(/^\/v1\//);
    expect(new URL(`https://${VERCEL_ANALYTICS_HOST}${VERCEL_ANALYTICS_PATH}`).host).toBe(
      "api.vercel.com",
    );
  });
});

describe("aggregateAnalyticsEvents — per-event drains rows → per-route demand (FR-011, NFR-001)", () => {
  it("sums pageviews per route and keeps the latest timestamp as recency", () => {
    const rows = aggregateAnalyticsEvents([
      { eventType: "pageview", route: "/blog/[slug]", path: "/blog/a", timestamp: 100 },
      { eventType: "pageview", route: "/blog/[slug]", path: "/blog/b", timestamp: 300 },
      { eventType: "pageview", route: "/blog/[slug]", path: "/blog/c", timestamp: 200 },
      { eventType: "pageview", path: "/pricing", timestamp: 50 },
      { eventType: "event", path: "/pricing" }, // custom event → ignored for demand
    ]);
    expect(rows).toEqual([
      // sorted by route; demand counts the 3 pageviews; recency is the max timestamp (300).
      { route: "/blog/[slug]", demand: 3, recency: 300 },
      { route: "/pricing", demand: 1, recency: 50 },
    ]);
  });

  it("is order-independent / deterministic for the same event set (NFR-002)", () => {
    const events = [
      { eventType: "pageview", path: "/b", timestamp: 2 },
      { eventType: "pageview", path: "/a", timestamp: 1 },
      { eventType: "pageview", path: "/a", timestamp: 9 },
    ];
    const a = aggregateAnalyticsEvents(events);
    const b = aggregateAnalyticsEvents([...events].reverse());
    expect(a).toEqual(b);
    expect(a).toEqual([
      { route: "/a", demand: 2, recency: 9 },
      { route: "/b", demand: 1, recency: 2 },
    ]);
  });

  it("emits no recency for a route whose events carry no timestamp", () => {
    const rows = aggregateAnalyticsEvents([{ eventType: "pageview", path: "/x" }]);
    expect(rows).toEqual([{ route: "/x", demand: 1 }]);
    expect(rows[0]).not.toHaveProperty("recency");
  });
});

describe("coerceAnalyticsEvents — defensive parse of an untrusted payload (no trust, FR-011)", () => {
  it("accepts the bare array AND the { data: [...] } envelope", () => {
    const arr = coerceAnalyticsEvents([{ eventType: "pageview", path: "/" }]);
    const env = coerceAnalyticsEvents({ data: [{ eventType: "pageview", path: "/" }] });
    expect(arr).toEqual([{ eventType: "pageview", path: "/" }]);
    expect(env).toEqual(arr);
  });

  it("drops malformed rows (non-object, route-less, wrong-typed fields) without throwing", () => {
    const events = coerceAnalyticsEvents([
      { eventType: "pageview", route: "/ok", path: "/ok", timestamp: 5 },
      null,
      42,
      { eventType: "pageview" }, // no route AND no path → unattributable, dropped
      { path: 123, timestamp: "nope" }, // wrong types → path/timestamp ignored, no route → dropped
    ]);
    expect(events).toEqual([{ eventType: "pageview", route: "/ok", path: "/ok", timestamp: 5 }]);
  });

  it("returns [] for a non-array, non-enveloped payload (defensive, NFR-001)", () => {
    expect(coerceAnalyticsEvents({})).toEqual([]);
    expect(coerceAnalyticsEvents("nope")).toEqual([]);
    expect(coerceAnalyticsEvents(null)).toEqual([]);
  });
});
