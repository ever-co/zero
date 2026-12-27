/**
 * E-F40 · COHORT PERSONALIZATION — claims → coarse class, wired into the LIVE serve path, end to end
 * over the REAL runtime (032-personalization-cohorts, §56 / §10, FR-002/006/007/008/010, FR-037).
 *
 * The cohort module (claims → coarse class, the identity boundary, the per-class cache-key
 * contribution, the crawler/anon canonical rule) was built + unit-tested at the module level and now
 * has a call site on the request path: `createRuntime({ cohort: { authSource, policy } })` derives the
 * visitor class through the cohort chokepoint for an authenticated session. NOTHING in apps/e2e drove
 * the cohort end-to-end before. This closes it with the real building blocks, through `runtime.handle`:
 *
 *   1. SAME COHORT SHARES — two authenticated members of ONE coarse cohort (DIFFERENT consented role
 *      text, the same bucket on every dimension) SHARE a render: the second is an L1 hit served with NO
 *      second model call (the class is the only personalization dimension of the cache key, FR-007).
 *   2. DIFFERENT COHORT MISSES — a member of a DIFFERENT cohort keys differently → a miss → its own
 *      generation (the class is genuinely load-bearing, not decorative, FR-006).
 *   3. CRAWLER → SHARED CANONICAL — a crawler (even one carrying a session) collapses to the SHARED
 *      canonical class and HITS the anon baseline a prior anonymous GET filled; it NEVER triggers a
 *      personalized variant (FR-010, Principle 11). And NO identity-bearing claim reaches any key (FR-008).
 *
 * The served body is GENUINE kit-html (a real kit-html RenderEngine), the cache is the real two-layer
 * cache, and the resolve stage is the real cohort-aware stage. Claims are plain DATA (no auth network).
 *
 * CREDS-FREE, deterministic, no model: a real kernel boot resolving a MOCK AgentProvider + a real
 * kit-html RenderEngine + a real in-memory cache. Zero credentials (Principle 4/8).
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
  DEFAULT_COHORT_POLICY,
  RenderTier,
  type Audience,
  type AuthSource,
  type CacheProvider,
  type CohortPolicy,
  type ProfileClaims,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
  type Transformer,
} from "@ever-zero/runtime";
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";

const FACT_URI = "datarepo:content/careers/staff-eng.md";
const GROUNDED_TITLE = "Staff Software Engineer";
const GROUNDED_BODY = "Lead our robotics platform team.";

function groundedIr(): PlanNode {
  return {
    type: "Page",
    props: { label: "careers-detail" },
    children: [
      { type: "Heading", props: { title: GROUNDED_TITLE } },
      { type: "Prose", props: { text: GROUNDED_BODY } },
    ],
  };
}

function groundedPlan(): RenderPlan {
  return { ir: groundedIr(), provenance: [{ uri: FACT_URI, kind: "collection" }], links: [] };
}

const passthroughSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e2e-test", validate: (value: unknown) => ({ value }) },
};

function makeMockAgent(onGenerate: () => void): AgentProvider {
  const output: Output = makeOutput({ plan: groundedIr(), schema: passthroughSchema });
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

function makeMockGrounding(onRetrieve: (query: string) => void): GroundingProvider {
  return {
    async retrieve(query: string): Promise<SourceRef[]> {
      onRetrieve(query);
      return [makeSourceRef({ id: FACT_URI, uri: FACT_URI, snippet: GROUNDED_BODY })];
    },
  };
}

function makeE2ePlugin(onGenerate: () => void, onRetrieve: (q: string) => void): EverPlugin {
  return definePlugin({
    name: "@ever-zero/e2e-cohort-fixture",
    provides: [
      { ref: AgentProviderRef, impl: makeMockAgent(onGenerate) },
      { ref: GroundingProviderRef, impl: makeMockGrounding(onRetrieve) },
    ],
  });
}

const CATALOG_ID = "ever.kit-html.default";
const CATALOG_VERSION = "1.0.0";

/** A kit-html-backed RenderEngine: the served body is REAL kit-html. */
function kitHtmlRenderEngine(): RenderEngine {
  return {
    kitVersion: CATALOG_VERSION,
    project(plan: RenderPlan, audience: Audience): Projection {
      const uiPlan: UIPlan = {
        root: nodeFromCore(plan.ir as PlanNode),
        catalogId: CATALOG_ID,
        catalogVersion: CATALOG_VERSION,
      };
      const { html } = renderHtml(uiPlan);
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

function stubTransformer(): Transformer {
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

/** Wrap a CacheProvider so the test can inspect every stored storage key (the identity guard). */
function capturingCache(inner: CacheProvider): { cache: CacheProvider; storedKeys: string[] } {
  const storedKeys: string[] = [];
  const cache: CacheProvider = {
    ...inner,
    getExact: (k) => inner.getExact(k),
    async setExact(k, plan, opts) {
      storedKeys.push(k);
      return inner.setExact(k, plan, opts);
    },
    removeExact: (k) => inner.removeExact(k),
    invalidateTags: (tags) => inner.invalidateTags(tags),
    clearAll: () => inner.clearAll(),
  };
  return { cache, storedKeys };
}

const MANIFEST: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/careers/:id", parameterized: true }],
};

/** The cohort policy a deployer with PARTNER APPROVAL configures: enrichment ON (the claim's headline
 * is folded into a bucketed role hint, FR-005), so a consented role reaches the coarse class. */
const ENRICHED_POLICY: CohortPolicy = { ...DEFAULT_COHORT_POLICY, enrichment: { enabled: true } };

/** Identity-bearing claims (FR-008): the chokepoint MUST strip every one from class + key. */
const IDENTITY: ProfileClaims = {
  sub: "oauth|e-f40-77",
  name: "Ada Member",
  email: "ada@member.example",
  email_verified: true,
  picture: "https://cdn/ada.png",
  locale: "en-US",
};

/** An auth source authenticating every request with a consented role (an enrichment `headline`). */
function authSourceForRole(roleHint: string): AuthSource {
  return () => ({ authenticated: true, claims: { ...IDENTITY, headline: roleHint } });
}

/**
 * Boot the real kernel + runtime + kit-html with the cohort wiring bound to `authSource`. Returns a
 * runtime whose resolve stage derives the visitor class through the cohort chokepoint (FR-037). The
 * cache is SHARED across the runtimes a test boots so cohort cache-sharing is observable end-to-end.
 */
async function bootRuntime(cache: CacheProvider, authSource?: AuthSource) {
  const onGenerate = vi.fn();
  const onRetrieve = vi.fn();
  const plugin = makeE2ePlugin(onGenerate, onRetrieve);
  const resolved = await bootFromPlugins(
    { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
    [plugin] as unknown as Parameters<typeof bootFromPlugins>[1],
  );
  const agent = resolved.registry.resolve(AgentProviderRef) as AgentProvider;
  const grounding = resolved.registry.resolve(GroundingProviderRef) as GroundingProvider;
  const providers: ResolvedProviders = {
    agent,
    grounding,
    cache,
    render: kitHtmlRenderEngine(),
    transformer: stubTransformer(),
  };
  const runtime = createRuntime(providers, {
    manifest: MANIFEST,
    ...(authSource ? { cohort: { authSource, policy: ENRICHED_POLICY } } : {}),
  });
  return { runtime, onGenerate, onRetrieve };
}

describe("E-F40 · cohort personalization wired into the live serve path (FR-037)", () => {
  const URL = "https://acme.local/careers/staff-eng";

  it("two members of ONE cohort SHARE a render; a DIFFERENT cohort MISSES (the class folds into the key)", async () => {
    const { cache } = capturingCache(createDefaultCache());

    // Member A self-declares "Senior Backend Engineer"; member B "Senior server-side API specialist" —
    // DIFFERENT consented text, the SAME coarse class on every dimension (role backend-eng + stage
    // senior). They must share a render; member B is an L1 hit with NO second generation.
    const memberA = await bootRuntime(cache, authSourceForRole("Senior Backend Engineer"));
    const memberB = await bootRuntime(cache, authSourceForRole("Senior server-side API specialist"));
    const frontend = await bootRuntime(cache, authSourceForRole("React front-end developer"));

    // 1) Member A: a cold miss → the ONE model call → cache fill under the backend cohort class.
    const a = await memberA.runtime.handle(new Request(URL, { headers: { accept: "text/html" } }));
    const aHtml = await a.text();
    expect(a.status).toBe(200);
    expect(a.headers.get("x-ever-cache")).toBe("miss");
    expect(aHtml).toContain(GROUNDED_TITLE);
    expect(memberA.onGenerate).toHaveBeenCalledTimes(1);

    // 2) Member B (same coarse cohort, different raw answer): an instant L1 hit — NO second generation.
    const b = await memberB.runtime.handle(new Request(URL, { headers: { accept: "text/html" } }));
    const bHtml = await b.text();
    expect(b.status).toBe(200);
    expect(b.headers.get("x-ever-cache")).toBe("l1");
    expect(b.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen)); // the 3→1 promotion
    expect(memberB.onGenerate).toHaveBeenCalledTimes(0); // shared render — B never called the model
    expect(bHtml).toBe(aHtml); // byte-identical (same cached generation, same cohort surface)

    // 3) A DIFFERENT cohort (frontend) keys differently → a MISS → its own generation. The class is a
    //    real key dimension, not a no-op.
    const fe = await frontend.runtime.handle(new Request(URL, { headers: { accept: "text/html" } }));
    await fe.text();
    expect(fe.headers.get("x-ever-cache")).toBe("miss");
    expect(frontend.onGenerate).toHaveBeenCalledTimes(1); // the frontend cohort paid its own generation
  });

  it("a crawler collapses to the SHARED canonical class (HITS the anon baseline) and no identity reaches a key", async () => {
    const { cache, storedKeys } = capturingCache(createDefaultCache());

    // An ANONYMOUS human GET fills the shared canonical baseline (no session → canonical, FR-010).
    const anon = await bootRuntime(cache); // no auth source → anon
    const first = await anon.runtime.handle(new Request(URL, { headers: { accept: "text/html" } }));
    await first.text();
    expect(first.headers.get("x-ever-cache")).toBe("miss");
    expect(anon.onGenerate).toHaveBeenCalledTimes(1);

    // A crawler — even one carrying an authenticated session with rich claims — MUST resolve to the
    // SHARED canonical render: it never triggers a personalized variant (FR-010 / Principle 11). It
    // HITS the baseline the anon GET filled, with NO second generation.
    const crawler = await bootRuntime(cache, authSourceForRole("Senior Backend Engineer"));
    const res = await crawler.runtime.handle(
      new Request(URL, { headers: { accept: "text/html", "user-agent": "Googlebot/2.1" } }),
    );
    await res.text();
    expect(res.headers.get("x-ever-cache")).toBe("l1"); // the canonical baseline, shared with anon
    expect(crawler.onGenerate).toHaveBeenCalledTimes(0); // no personalized generation for the crawler

    // The identity boundary holds end-to-end: NO stored storage key carries the email / oauth sub / name.
    expect(storedKeys.length).toBeGreaterThanOrEqual(1);
    for (const sk of storedKeys) {
      expect(sk).not.toContain("ada@member.example");
      expect(sk).not.toContain("oauth|e-f40-77");
      expect(sk).not.toContain("Ada Member");
    }
  });
});
