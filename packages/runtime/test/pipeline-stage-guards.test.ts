/**
 * Branch coverage for the pipeline stage GUARD + error-CATCH arms (§7/§55).
 *
 * Every stage is a fixed link the conductor runs in order; in normal flow the upstream guarantees the
 * downstream's preconditions, so the out-of-order GUARD throws and the inner-failure CATCH arms are
 * unreachable through `createRuntime().handle()`. They are real defensive logic with observable
 * behaviour (a typed RuntimeError), so they are driven here by calling each stage closure DIRECTLY
 * with a malformed context (guard) or a throwing collaborator (catch). No model, no network, no creds.
 */

import { describe, it, expect } from "vitest";
import { buildCacheKey, makeCacheProbe } from "../src/pipeline/cache-probe.js";
import { makeGenerate } from "../src/pipeline/generate.js";
import { makeProject } from "../src/pipeline/project.js";
import { makeResolve } from "../src/pipeline/resolve.js";
import { makeValidate } from "../src/pipeline/validate.js";
import { initialContext } from "../src/pipeline/context.js";
import { RuntimeError, isRuntimeError } from "../src/errors.js";
import type { PipelineContext } from "../src/pipeline/context.js";

const RAW = () => new Request("https://x.test/jobs");
const ctx0 = (): PipelineContext => initialContext(RAW());

// ── cache-probe.ts ─────────────────────────────────────────────────────────────

describe("cache-probe stage — guard + catch arms", () => {
  it("buildCacheKey throws when called before Resolve+Ground populated request+snapshot", () => {
    expect(() => buildCacheKey(ctx0(), "m", "k")).toThrow(RuntimeError);
    try {
      buildCacheKey(ctx0(), "m", "k");
    } catch (err) {
      expect(isRuntimeError(err) && err.code).toBe("cache-failed");
    }
  });

  it("cacheProbe throws a cache-failed RuntimeError when run before Resolve (no request)", async () => {
    const probe = makeCacheProbe(
      { probe: async () => ({}) } as unknown as Parameters<typeof makeCacheProbe>[0],
      { policyFor: () => ({}) } as unknown as Parameters<typeof makeCacheProbe>[1],
      { modelVersion: "m", kitVersion: "k" },
    );
    await expect(probe(ctx0())).rejects.toMatchObject({ code: "cache-failed" });
  });

  it("cacheProbe wraps an inner cache.probe failure as a cache-failed RuntimeError (catch arm)", async () => {
    const probe = makeCacheProbe(
      { probe: async () => { throw new Error("backend down"); } } as unknown as Parameters<typeof makeCacheProbe>[0],
      { policyFor: () => ({ ttlSeconds: 60 }) } as unknown as Parameters<typeof makeCacheProbe>[1],
      { modelVersion: "m", kitVersion: "k" },
    );
    // a context resolved+grounded enough to BUILD the key, so the failure comes from cache.probe.
    const ctx: PipelineContext = {
      ...ctx0(),
      request: {
        route: "/jobs",
        intent: { collection: undefined, filters: undefined, locale: "en" },
        audience: "human-html",
        visitorClass: { locale: "en" },
        requester: "human",
        seed: 1,
      } as unknown as PipelineContext["request"],
      snapshot: { dataVersion: "dv", refs: [] } as unknown as PipelineContext["snapshot"],
    };
    await expect(probe(ctx)).rejects.toMatchObject({ code: "cache-failed" });
  });
});

// ── generate.ts ────────────────────────────────────────────────────────────────

describe("generate stage — out-of-order guard", () => {
  it("throws a generation-failed RuntimeError when run before resolve+ground+cache", async () => {
    const generate = makeGenerate({
      agent: { async *stream() {} } as unknown as Parameters<typeof makeGenerate>[0]["agent"],
    } as unknown as Parameters<typeof makeGenerate>[0]);
    await expect(generate(ctx0())).rejects.toMatchObject({ code: "generation-failed" });
  });
});

// ── project.ts ─────────────────────────────────────────────────────────────────

describe("project stage — guard + catch arms", () => {
  it("throws a projection-failed RuntimeError when run before a validated plan + request", async () => {
    const project = makeProject({
      render: { project: async () => ({ body: "", contentType: "text/html" }) },
      manifest: { resolves: () => true, version: "v1" },
    } as unknown as Parameters<typeof makeProject>[0]);
    await expect(project(ctx0())).rejects.toMatchObject({ code: "projection-failed" });
  });

  it("wraps an inner render failure as a projection-failed RuntimeError (catch arm)", async () => {
    const project = makeProject({
      render: { project: async () => { throw new Error("lower exploded"); } },
      manifest: { resolves: () => true, version: "v1" },
    } as unknown as Parameters<typeof makeProject>[0]);
    const ctx: PipelineContext = {
      ...ctx0(),
      request: {
        route: "/jobs",
        intent: { locale: "en" },
        audience: "human-html",
        visitorClass: { locale: "en" },
        requester: "human",
        seed: 1,
      } as unknown as PipelineContext["request"],
      plan: { ir: { type: "Page", props: {}, children: [] }, provenance: [], links: [] } as unknown as PipelineContext["plan"],
    };
    await expect(project(ctx)).rejects.toMatchObject({ code: "projection-failed" });
  });
});

// ── resolve.ts ─────────────────────────────────────────────────────────────────

describe("resolve stage — guard + catch arms", () => {
  it("throws a resolve-failed RuntimeError when run before Ingress parsed the request", async () => {
    const resolve = makeResolve();
    await expect(resolve(ctx0())).rejects.toMatchObject({ code: "resolve-failed" });
  });

  it("wraps a throwing authSource as a resolve-failed RuntimeError (catch arm)", async () => {
    const resolve = makeResolve({
      authSource: async () => { throw new Error("auth backend down"); },
    } as unknown as Parameters<typeof makeResolve>[0]);
    const ctx: PipelineContext = {
      ...ctx0(),
      parsed: { url: new URL("https://x.test/jobs"), path: "/jobs", headers: new Headers() } as unknown as PipelineContext["parsed"],
    };
    await expect(resolve(ctx)).rejects.toMatchObject({ code: "resolve-failed" });
  });

  it("derives the bare coarse-role-header visitor class for an anonymous request (the no-claims path)", async () => {
    const resolve = makeResolve(); // default = ANON_AUTH_SOURCE → no claims → bare role path
    const ctx: PipelineContext = {
      ...ctx0(),
      parsed: { url: new URL("https://x.test/jobs"), path: "/jobs", headers: new Headers() } as unknown as PipelineContext["parsed"],
    };
    const next = await resolve(ctx);
    expect(next.request?.route).toBe("/jobs");
    expect(next.request?.visitorClass).toBeDefined();
  });

  it("an AUTHENTICATED session WITHOUT claims keeps the coarse-role-header class (the no-claims arm)", async () => {
    // authenticated (so NOT the anonymous-canonical short-circuit) but carries no `claims` → the
    // fall-through to `deriveVisitorClass(headers, role)` (the back-compat coarse-role path).
    const resolve = makeResolve({
      authSource: async () => ({ authenticated: true }),
    } as unknown as Parameters<typeof makeResolve>[0]);
    const headers = new Headers({ "x-ever-role": "member" });
    const ctx: PipelineContext = {
      ...ctx0(),
      parsed: { url: new URL("https://x.test/jobs"), path: "/jobs", headers } as unknown as PipelineContext["parsed"],
    };
    const next = await resolve(ctx);
    expect(next.request?.route).toBe("/jobs");
    expect(next.request?.visitorClass).toBeDefined();
  });
});

// ── validate.ts ────────────────────────────────────────────────────────────────

describe("validate stage — guard + catch arms", () => {
  it("throws a validation-failed RuntimeError when run before a plan + grounding snapshot", async () => {
    const validate = makeValidate({} as unknown as Parameters<typeof makeValidate>[0]);
    await expect(validate(ctx0())).rejects.toMatchObject({ code: "validation-failed" });
  });

  it("wraps a NON-ValidationFailedError inner throw as a validation-failed RuntimeError (catch arm)", async () => {
    // a kitSchema whose validate THROWS (not a clean false) → the asRuntimeError catch arm.
    const validate = makeValidate({
      kitSchema: {
        "~standard": {
          version: 1,
          vendor: "t",
          validate: () => { throw new Error("schema engine crashed"); },
        },
      },
    } as unknown as Parameters<typeof makeValidate>[0]);
    const ctx: PipelineContext = {
      ...ctx0(),
      plan: { ir: { type: "Page", props: {}, children: [] }, provenance: [], links: [] } as unknown as PipelineContext["plan"],
      snapshot: { dataVersion: "dv", refs: [] } as unknown as PipelineContext["snapshot"],
    };
    await expect(validate(ctx)).rejects.toMatchObject({ code: "validation-failed" });
  });
});
