/**
 * @ever-zero/proto-rest — the per-surface END-TO-END serve test: a real HTTP request → the REAL h3/Fetch
 * handler `buildRestSurface` → a GROUNDED `agent-json` response projected from REAL fact files on
 * disk, read through the creds-free {@link localDataRepoPipeline} (no mocked engine, no network, no
 * model, no credential). Acceptance scenario 1 + FR-002/FR-004/FR-010/FR-011/FR-014, end to end.
 *
 * Why this is not theater: every collaborator on the hot path is the REAL implementation —
 *   - the request is a real `Request` the Nitro/h3 server would hand the contribution;
 *   - the route matching, query validation, intent normalization, and the published OpenAPI doc are
 *     the REAL `buildRestSurface` pipeline (the same handler the plugin registers on `ProtocolPoint`);
 *   - the plan is resolved by the REAL fs reader (`localDataRepoPipeline.resolve`) reading actual
 *     `*.json` / `*.md` fact files written to an OS temp dir — the SAME data-repo convention +
 *     dependency-free FACTS parser the sibling surfaces (proto-mcp / proto-graphql / llms-txt) read;
 *   - the plan is lowered by the REAL projection (`localDataRepoProjection`, the runtime's
 *     `RenderEngine.project(plan,'agent-json')` shape — NOT a `vi.fn()`);
 *   - the outbound body is gated by the REAL `defaultProvenanceGuard.assertGrounded`, so a response
 *     only leaves the surface when every served record traces to a `datarepo:` SourceRef the plan
 *     actually read (FR-014).
 *
 * The sibling-mocked `surface.test.ts` proves the wiring with a canned `vi.fn()` pipeline; THIS file
 * proves the creds-free default end to end against real on-disk facts (the localDataRepo reader).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  buildRestSurface,
  toRestH3App,
  type RestH3App,
} from "../src/contribution.js";
import { localDataRepoPipeline } from "../src/local-data-repo.js";
import { defaultProvenanceGuard, UngroundedOutputError } from "../src/projection.js";
import { routesFromSchema } from "../src/routes-from-schema.js";
import type { OpenApiDocument } from "../src/openapi-from-schema.js";
import { jobsDefinition } from "./fixtures.js";

const ORIGIN = "http://localhost";

/** A real on-disk data repo: site facts under `<root>/jobs/*` the REST surface grounds on. */
let root: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "ever-rest-data-"));
  const jobsDir = path.join(root, "jobs");
  await fs.mkdir(jobsDir, { recursive: true });

  // A JSON fact record (object form). Its `id` defaults to the filename stem.
  await fs.writeFile(
    path.join(jobsDir, "robotics-engineer.json"),
    JSON.stringify({ title: "Robotics Engineer", team: "robotics", remote: true }),
    "utf8",
  );
  // A second JSON record on another team — proves the equality filter narrows real rows.
  await fs.writeFile(
    path.join(jobsDir, "ml-researcher.json"),
    JSON.stringify({ title: "ML Researcher", team: "ml", remote: false }),
    "utf8",
  );
  // A Markdown fact record with YAML frontmatter — proves the SHARED facts parser reads `.md`
  // (frontmatter -> fields, body -> `body`) exactly as the sibling surfaces do.
  await fs.writeFile(
    path.join(jobsDir, "safety-lead.md"),
    "---\ntitle: Safety Lead\nteam: robotics\n---\nKeep the fleet safe.\n",
    "utf8",
  );
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/** Build the REAL REST handler over the REAL fs pipeline rooted at the on-disk fixture repo. */
function serveFrom(repoRoot: string) {
  return buildRestSurface(jobsDefinition, { pipeline: localDataRepoPipeline({ root: repoRoot }) });
}

/** A served agent-json record, after the real projection stamps its grounding `_source`. */
interface ServedJob {
  readonly title: string;
  readonly team: string;
  readonly id: string;
  readonly _source: string;
}

describe("proto-rest e2e — GET /api/<collection> serves grounded facts from disk (no mocked engine)", () => {
  it("lists EVERY on-disk job record, each carrying its datarepo: grounding pointer (FR-002/FR-014)", async () => {
    const handler = serveFrom(root);

    const res = await handler(new Request(`${ORIGIN}/api/jobs`));

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    const body = (await res.json()) as ServedJob[];

    // All three real fact files (2x .json + 1x .md) are served, in sorted file order (NFR-005).
    expect(body.map((j) => j.title)).toEqual(["ML Researcher", "Robotics Engineer", "Safety Lead"]);

    // Each served record is GROUNDED: it cites the `datarepo:jobs/<id>` SourceRef it was read from,
    // and the id is the on-disk filename stem (the reader stamped it).
    const robotics = body.find((j) => j.title === "Robotics Engineer")!;
    expect(robotics.id).toBe("robotics-engineer");
    expect(robotics._source).toBe("datarepo:jobs/robotics-engineer");
    expect(robotics.team).toBe("robotics");
  });

  it("narrows to the matching rows for ?team=robotics — the SAME shared intent a REST GET resolves (FR-010)", async () => {
    const handler = serveFrom(root);

    const res = await handler(new Request(`${ORIGIN}/api/jobs?team=robotics`));

    expect(res.status).toBe(200);
    const body = (await res.json()) as ServedJob[];
    // Only the two robotics-team records (one .json, one .md) match the equality filter; the ml row
    // is excluded by the REAL fs reader applying `?team=` over the real records.
    expect(body.map((j) => j.title).sort()).toEqual(["Robotics Engineer", "Safety Lead"]);
    expect(body.every((j) => j.team === "robotics")).toBe(true);
  });

  it("matches a boolean fact via string-coerced equality (?remote=true -> the boolean true record)", async () => {
    const handler = serveFrom(root);

    const res = await handler(new Request(`${ORIGIN}/api/jobs?remote=true`));

    expect(res.status).toBe(200);
    const body = (await res.json()) as ServedJob[];
    // Only `robotics-engineer.json` has `remote: true`; the `?remote=true` query string coerces to
    // match the boolean fact (FR-010), proving the real reader's value-or-string equality.
    expect(body.map((j) => j.title)).toEqual(["Robotics Engineer"]);
  });

  it("serves the REAL OpenAPI 3.1 document describing exactly the generated /api/jobs route (FR-004)", async () => {
    const handler = serveFrom(root);

    const res = await handler(new Request(`${ORIGIN}/api/openapi.json`));

    expect(res.status).toBe(200);
    const doc = (await res.json()) as OpenApiDocument;
    expect(doc.openapi).toBe("3.1.0");
    for (const route of routesFromSchema(jobsDefinition)) {
      expect(doc.paths[route.path]).toBeDefined();
    }
  });
});

describe("proto-rest e2e — fail-closed grounding (FR-014, Principle 5)", () => {
  it("an EMPTY repo never fabricates: it serves a grounded EMPTY list, not invented records", async () => {
    const empty = await fs.mkdtemp(path.join(os.tmpdir(), "ever-rest-empty-"));
    try {
      const handler = buildRestSurface(jobsDefinition, {
        pipeline: localDataRepoPipeline({ root: empty }),
      });
      // No `jobs/` facts on disk -> the resolver returns an empty grounded plan -> the projection is
      // an empty list. The REAL guard admits it (an empty list asserts no fact), and the handler
      // serves `[]` — it does NOT 503, and it does NOT invent any record. Nothing ungrounded leaks.
      const res = await handler(new Request(`${ORIGIN}/api/jobs`));
      expect(res.status).toBe(200);
      const body = (await res.json()) as ServedJob[];
      expect(body).toEqual([]);
    } finally {
      await fs.rm(empty, { recursive: true, force: true });
    }
  });

  it("the SAME real grounded body passes the default guard directly (the projection IS grounded)", async () => {
    // Resolve + project through the REAL pipeline, then assert the REAL guard admits the result —
    // proving the e2e 200s above are not an accident of a permissive guard.
    const pipeline = localDataRepoPipeline({ root });
    const plan = await pipeline.resolve({ collection: "jobs", filters: { team: "robotics" } });
    const projection = await pipeline.render.project(plan, "agent-json");
    expect(() => defaultProvenanceGuard.assertGrounded(projection, plan)).not.toThrow();
  });

  it("the REAL guard is NOT a no-op: it REJECTS a forged record citing a source the plan never read", async () => {
    // The grounding guarantee must bite. Take a REAL grounded plan, then forge an extra served
    // record whose `_source` points at a `datarepo:` ref the plan's provenance does NOT contain.
    // The same `defaultProvenanceGuard` the handler runs on every response must throw — proving the
    // 200s above are admitted because they are genuinely grounded, not because the guard is lax.
    const pipeline = localDataRepoPipeline({ root });
    const plan = await pipeline.resolve({ collection: "jobs", filters: { team: "robotics" } });
    const forged = {
      audience: "agent-json" as const,
      contentType: "application/json",
      body: JSON.stringify([
        { title: "Fabricated Role", id: "ghost", _source: "datarepo:jobs/ghost-not-on-disk" },
      ]),
    };
    expect(() => defaultProvenanceGuard.assertGrounded(forged, plan)).toThrow(UngroundedOutputError);
  });
});

describe("proto-rest e2e — through the REAL h3 app adapter (toRestH3App), byte-identical routing", () => {
  let mounted: RestH3App;

  beforeAll(() => {
    // Mount the SAME surface on a real h3 app/router (the path a host uses to share middleware
    // ordering with the other proto-* surfaces). Routing through h3 must be identical to the bare
    // Fetch handler — same routes, same validation, same grounded body.
    mounted = toRestH3App(jobsDefinition, { pipeline: localDataRepoPipeline({ root }) });
  });

  it("serves the grounded list through the h3 router exactly as the bare handler does", async () => {
    const res = await mounted.fetch(new Request(`${ORIGIN}/api/jobs?team=robotics`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as ServedJob[];
    expect(body.map((j) => j.title).sort()).toEqual(["Robotics Engineer", "Safety Lead"]);
    expect(body.every((j) => j._source.startsWith("datarepo:jobs/"))).toBe(true);
  });

  it("serves the OpenAPI document through the h3 router (the whole surface is mounted)", async () => {
    const res = await mounted.fetch(new Request(`${ORIGIN}/api/openapi.json`));
    expect(res.status).toBe(200);
    const doc = (await res.json()) as OpenApiDocument;
    expect(doc.paths["/api/jobs"]).toBeDefined();
  });

  it("still rejects an unknown/non-filterable param with a 400 through the router (FR-013)", async () => {
    // `title` is a field but NOT filterable -> the real validator rejects it before any resolve,
    // proving the h3-mounted surface is the audited handler, not a bypass.
    const res = await mounted.fetch(new Request(`${ORIGIN}/api/jobs?title=oops`));
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe("validation_failed");
  });
});
