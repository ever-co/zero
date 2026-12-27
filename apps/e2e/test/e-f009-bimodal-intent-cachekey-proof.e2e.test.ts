/**
 * E-F009 · THE BI-MODAL PROOF — one intent, one cache-key family across the REAL REST + MCP surfaces
 * (009-interface-protocols; FR-010, FR-018, NFR-004; design §42 p. 106, §10 Listing 3, §65.1).
 *
 * THE GAP THIS LOCKS DOWN (audit 009 FR-010, HIGH). The two agent surfaces each normalize ingress to
 * their OWN ergonomic `Intent`: `@ever-zero/proto-rest` emits `{ collection, filters }` (plural, string
 * values) while `@ever-zero/proto-mcp` emits `{ collection, filter?, id? }` (singular, `unknown` values).
 * The FIELD NAME and value type literally differ — so a cache key serialized straight from each
 * surface's raw `Intent` diverges in MORE than `audience`, breaking the FR-010 / NFR-004 guarantee
 * that a human `GET /api/jobs?team=robotics` and an agent `list_jobs{team:'robotics'}` warm the SAME
 * cache entry. Before this proof, each plugin's tests asserted only SELF-consistency within its own
 * surface (proto-mcp/test/intent-canonical.test.ts, proto-rest's projection tests); no test wired the
 * two REAL surfaces onto one keying substrate and cross-compared them. The sibling bi-modal e2es
 * (`e-f53-bimodal-one-source-every-audience`, `e-f-bimodal-default-surfaces`) prove the SAME grounded
 * FACT reaches every audience at different content types — they never compare the INTENT or the
 * CACHE KEY the two surfaces resolve to. This harness is that missing leg.
 *
 * THE FIX IT DRIVES. Each surface now ships an additive `toRuntimeIntent(...)` (proto-rest and
 * proto-mcp) that lowers its ergonomic `Intent` to the ONE runtime-canonical shape the cache actually
 * keys off — `@ever-zero/runtime`'s `Intent = { collection?, filters?: Record<string,string>, locale }`,
 * hashed by the real `canonicalizeKey`/`cacheKey`. This suite drives BOTH surfaces for real and
 * asserts they converge:
 *
 *   1. HUMAN path: build the REAL REST surface (`buildRestSurface`) over a jobs schema and fetch a
 *      REAL `GET /api/jobs?team=robotics` Request. A capturing pipeline intercepts the EXACT `Intent`
 *      the shipped REST handler hands the runtime (its own `normalizeIntent` output) — not a mock.
 *   2. AGENT path: generate the REAL MCP surface (`mcpSurfaceFromSchema`) and map a REAL
 *      `tools/call list_jobs{team:'robotics'}` through the shipped `mapCallToIntent`.
 *   3. Lower each captured surface-`Intent` through its OWN `toRuntimeIntent` and assert the two
 *      runtime intents are BYTE-IDENTICAL (`JSON.stringify` equal).
 *   4. Build two REAL `CacheKey`s that differ ONLY in `audience` (human-html vs agent-json), key each
 *      off its surface's runtime intent, and assert via the REAL `canonicalizeKey`/`cacheKey`:
 *        (a) the two keys are NOT equal (audience is a real key field), AND
 *        (b) with audience held equal the digests ARE identical — i.e. the keys differ ONLY in
 *            audience, the FR-010 / NFR-004 promise, verified on the real runtime hasher.
 *
 * A single-record fetch (`GET /api/jobs/:id` vs `get_jobs{id}`) is proven to converge on the same
 * `filters.id` anchor too (§42 p. 106).
 *
 * CREDS-FREE BY DESIGN: no model, no network, no credential — the REST surface uses a capturing
 * pipeline (we assert the INTENT the runtime is handed, upstream of any generation) and the MCP path
 * is pure schema->intent mapping. Principle 4/5/7.
 */

import { describe, expect, it } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

// --- REAL REST surface: the shipped Fetch handler + the additive runtime-intent lowering ---
import {
  buildRestSurface,
  toRuntimeIntent as restToRuntimeIntent,
  type Intent as RestIntent,
  type DataDefinition as RestDataDefinition,
  type RestPipeline,
  type Projection as RestProjection,
} from "@ever-zero/proto-rest";

// --- REAL MCP surface: the shipped schema->surface + tools/call->intent mapping + the lowering ---
import {
  mcpSurfaceFromSchema,
  mapCallToIntent,
  toRuntimeIntent as mcpToRuntimeIntent,
  type DataDefinition as McpDataDefinition,
} from "@ever-zero/proto-mcp";

// --- REAL runtime cache-key substrate: the ONE hasher both surfaces are keyed through ---
import {
  cacheKey,
  canonicalizeKey,
  type CacheKey,
  type Intent as RuntimeIntent,
  type VisitorClass,
} from "@ever-zero/runtime";

/* ============================================================ the ONE shared data definition ===== */

/** A permissive Standard-Schema that accepts any value — keeps the proof creds-free + schema-light. */
const anySchema: StandardSchemaV1 = {
  "~standard": { version: 1, vendor: "e2e", validate: (v: unknown) => ({ value: v }) },
};

/** ONE `jobs` collection with a filterable `team` field — read by BOTH surfaces from the same def. */
const REST_SCHEMA: RestDataDefinition = {
  collections: [
    {
      name: "jobs",
      fields: [
        { name: "title", schema: anySchema as never },
        { name: "team", schema: anySchema as never, filterable: true },
      ],
    },
  ],
};

/** The SAME definition, structurally, for the MCP surface generator (it reads `collections`). */
const MCP_SCHEMA: McpDataDefinition = {
  collections: REST_SCHEMA.collections as McpDataDefinition["collections"],
  get types() {
    return this.collections;
  },
};

const ORIGIN = "https://acme.local";
const FILTER_VALUE = "robotics";

/* ------------------------------------------------------------ REST ingress -> captured Intent ----- */

/**
 * Drive the REAL REST surface with a `GET` Request and return the EXACT surface-`Intent` the shipped
 * handler hands the runtime. A capturing pipeline records `resolve(intent)`'s argument (the real
 * `normalizeIntent` output) and returns a minimal grounded plan so the handler completes a 200 —
 * proving the intent is produced on the LIVE serve path, not synthesized by the test.
 */
async function restIntentFor(pathAndQuery: string): Promise<RestIntent> {
  let captured: RestIntent | undefined;
  const pipeline: RestPipeline = {
    resolve(intent) {
      captured = intent as RestIntent;
      // A minimal grounded plan so the outbound provenance guard admits the projection.
      return { provenance: [{ id: "datarepo:jobs/x", uri: "datarepo:jobs/x" }] };
    },
    render: {
      project(_plan, audience): RestProjection {
        // A grounded, provenance-citing record so `defaultProvenanceGuard.assertGrounded` passes.
        const body = JSON.stringify([{ _source: "datarepo:jobs/x", title: "X" }]);
        return { audience, contentType: "application/json", body };
      },
    },
  };

  const handler = buildRestSurface(REST_SCHEMA, { pipeline });
  const res = await handler(new Request(`${ORIGIN}${pathAndQuery}`, { method: "GET" }));
  // The surface must reach the pipeline (a 400/404/503 would mean ingress rejected the request).
  expect(res.status, `REST ${pathAndQuery} did not reach the pipeline`).toBe(200);
  if (captured === undefined) throw new Error(`REST handler never resolved an intent for ${pathAndQuery}`);
  return captured;
}

/* ------------------------------------------------------------ MCP tools/call -> Intent ------------ */

/** Map a REAL `tools/call` through the shipped surface + `mapCallToIntent` (the agent ingress path). */
async function mcpIntentFor(tool: string, args: Record<string, unknown>) {
  const surface = mcpSurfaceFromSchema(MCP_SCHEMA);
  return mapCallToIntent(tool, args, surface);
}

/* ------------------------------------------------------------ the shared cache-key builder -------- */

const VISITOR: VisitorClass = { locale: "en-US" };

/** Build a REAL composite `CacheKey` from a runtime intent + audience — every other field held equal. */
function keyFor(resolvedIntent: RuntimeIntent, audience: CacheKey["audience"]): CacheKey {
  return {
    route: "/jobs",
    resolvedIntent,
    audience,
    visitorClass: VISITOR,
    dataVersion: "sha256:deadbeef",
    modelVersion: "offline-v1",
    kitVersion: "kit-v1",
  };
}

/* ================================================================================== the proof ==== */

describe("E-F009 · bi-modal proof: human REST GET and agent MCP call resolve to ONE intent + cache-key family (FR-010, FR-018)", () => {
  it("a REST `GET /api/jobs?team=robotics` and an MCP `list_jobs{team:'robotics'}` lower to a BYTE-IDENTICAL runtime intent", async () => {
    const rest = await restIntentFor(`/api/jobs?team=${FILTER_VALUE}`);
    const mcp = await mcpIntentFor("list_jobs", { team: FILTER_VALUE });

    // Sanity: the two surfaces genuinely emit DIFFERENTLY-SHAPED ergonomic intents (the gap's root
    // cause — `filters` plural/string vs `filter` singular/unknown). This proof is meaningful only
    // because the raw shapes differ; the lowering is what reconciles them.
    expect(Object.prototype.hasOwnProperty.call(rest, "filters")).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(mcp, "filter")).toBe(true);

    // The FIX: each surface's `toRuntimeIntent` lowers to the ONE runtime-canonical shape.
    const restRuntime = restToRuntimeIntent(rest);
    const mcpRuntime = mcpToRuntimeIntent(mcp);

    // Byte-identical — same collection, same `filters: { team: "robotics" }`, same locale.
    expect(JSON.stringify(restRuntime)).toBe(JSON.stringify(mcpRuntime));
    expect(mcpRuntime).toEqual({ collection: "jobs", filters: { team: FILTER_VALUE }, locale: "en-US" });
  });

  it("the composite cache keys differ ONLY in `audience` (NFR-004) — proven on the REAL runtime hasher", async () => {
    const restRuntime = restToRuntimeIntent(await restIntentFor(`/api/jobs?team=${FILTER_VALUE}`));
    const mcpRuntime = mcpToRuntimeIntent(await mcpIntentFor("list_jobs", { team: FILTER_VALUE }));

    // The human surface serves `human-html`; the agent surface serves `agent-json`. Every OTHER key
    // field is held identical (route/visitor/data/model/kit), so any digest difference is audience.
    const humanKey = keyFor(restRuntime, "human-html");
    const agentKey = keyFor(mcpRuntime, "agent-json");

    // (a) audience is a REAL key field — the two digests are NOT equal.
    expect(cacheKey(humanKey)).not.toBe(cacheKey(agentKey));

    // (b) hold audience equal -> the digests are IDENTICAL. The keys differ ONLY in audience: the two
    // surfaces warm each other's cache (FR-010 / NFR-004), verified through the real runtime hasher.
    const humanKeyAsAgent = keyFor(restRuntime, "agent-json");
    expect(cacheKey(humanKeyAsAgent)).toBe(cacheKey(agentKey));

    // And the canonical intent PORTION the hasher sees is byte-identical across the two surfaces.
    const restCanon = JSON.parse(canonicalizeKey(humanKeyAsAgent)) as { resolvedIntent: unknown };
    const mcpCanon = JSON.parse(canonicalizeKey(agentKey)) as { resolvedIntent: unknown };
    expect(JSON.stringify(restCanon.resolvedIntent)).toBe(JSON.stringify(mcpCanon.resolvedIntent));
  });

  it("a single-record REST id-filter and an MCP `get_jobs{id}` converge on the same `filters.id` anchor (§42)", async () => {
    // The MCP `get_<collection>` carries the id in the intent; the REST surface reads the id as a
    // filterable arg. We declare `id` filterable so the REAL REST handler admits `?id=staff-eng`
    // (an undeclared param is a 400 by design) — both surfaces then lower to `filters.id`.
    const idSchemaRest: RestDataDefinition = {
      collections: [
        {
          name: "jobs",
          fields: [{ name: "id", schema: anySchema as never, filterable: true }],
        },
      ],
    };
    const idSchemaMcp: McpDataDefinition = {
      collections: idSchemaRest.collections as McpDataDefinition["collections"],
      get types() {
        return this.collections;
      },
    };

    let restCaptured: RestIntent | undefined;
    const pipeline: RestPipeline = {
      resolve(intent) {
        restCaptured = intent as RestIntent;
        return { provenance: [{ id: "datarepo:jobs/x", uri: "datarepo:jobs/x" }] };
      },
      render: {
        project(_p, audience): RestProjection {
          return {
            audience,
            contentType: "application/json",
            body: JSON.stringify([{ _source: "datarepo:jobs/x", title: "X" }]),
          };
        },
      },
    };
    const handler = buildRestSurface(idSchemaRest, { pipeline });
    const res = await handler(new Request(`${ORIGIN}/api/jobs?id=staff-eng`, { method: "GET" }));
    expect(res.status, "REST id-filter did not reach the pipeline").toBe(200);
    const restRuntime = restToRuntimeIntent(restCaptured!);

    const mcpRuntime = mcpToRuntimeIntent(
      await mapCallToIntent("get_jobs", { id: "staff-eng" }, mcpSurfaceFromSchema(idSchemaMcp)),
    );

    expect(restRuntime.filters?.id).toBe("staff-eng");
    expect(mcpRuntime.filters?.id).toBe("staff-eng");
    expect(JSON.stringify(restRuntime)).toBe(JSON.stringify(mcpRuntime));
    expect(cacheKey(keyFor(restRuntime, "agent-json"))).toBe(cacheKey(keyFor(mcpRuntime, "agent-json")));
  });

  it("filter key/insertion order does not matter — both surfaces sort, so the keys still converge (NFR-004)", async () => {
    // Add a second filterable field so we can pass two filters in different orders.
    const twoFieldRest: RestDataDefinition = {
      collections: [
        {
          name: "jobs",
          fields: [
            { name: "team", schema: anySchema as never, filterable: true },
            { name: "level", schema: anySchema as never, filterable: true },
          ],
        },
      ],
    };
    const twoFieldMcp: McpDataDefinition = {
      collections: twoFieldRest.collections as McpDataDefinition["collections"],
      get types() {
        return this.collections;
      },
    };

    // REST query string in one order; MCP args object in the OTHER order.
    let restCaptured: RestIntent | undefined;
    const pipeline: RestPipeline = {
      resolve(intent) {
        restCaptured = intent as RestIntent;
        return { provenance: [{ id: "datarepo:jobs/x", uri: "datarepo:jobs/x" }] };
      },
      render: {
        project(_p, audience): RestProjection {
          return {
            audience,
            contentType: "application/json",
            body: JSON.stringify([{ _source: "datarepo:jobs/x", title: "X" }]),
          };
        },
      },
    };
    const handler = buildRestSurface(twoFieldRest, { pipeline });
    const res = await handler(new Request(`${ORIGIN}/api/jobs?team=robotics&level=staff`, { method: "GET" }));
    expect(res.status).toBe(200);
    const restRuntime = restToRuntimeIntent(restCaptured!);

    const mcpIntent = await mapCallToIntent(
      "list_jobs",
      { level: "staff", team: "robotics" }, // reversed order
      mcpSurfaceFromSchema(twoFieldMcp),
    );
    const mcpRuntime = mcpToRuntimeIntent(mcpIntent);

    expect(JSON.stringify(restRuntime)).toBe(JSON.stringify(mcpRuntime));
    expect(cacheKey(keyFor(restRuntime, "agent-json"))).toBe(cacheKey(keyFor(mcpRuntime, "agent-json")));
  });
});
