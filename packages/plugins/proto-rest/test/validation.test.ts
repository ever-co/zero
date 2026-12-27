import { describe, expect, it } from "vitest";
import { validateQuery } from "../src/validate.js";
import { buildRestSurface } from "../src/contribution.js";
import { resolveContributions, ProtocolConflictError } from "../src/conflict.js";
import { jobsDefinition } from "./fixtures.js";

const jobs = jobsDefinition.collections[0]!;

describe("validateQuery (FR-013)", () => {
  it("accepts conforming filterable args", async () => {
    const result = await validateQuery(jobs, { team: "robotics" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ team: "robotics" });
  });

  it("rejects an unknown / non-filterable parameter", async () => {
    const result = await validateQuery(jobs, { title: "x" });
    expect(result.ok).toBe(false);
  });

  it("rejects a value the field schema refuses", async () => {
    const result = await validateQuery(jobs, { remote: "maybe" });
    expect(result.ok).toBe(false);
  });
});

describe("buildRestSurface Fetch handler", () => {
  it("serves the OpenAPI document at /api/openapi.json", async () => {
    const handler = buildRestSurface(jobsDefinition);
    const res = await handler(new Request("http://localhost/api/openapi.json"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { openapi: string };
    expect(body.openapi).toBe("3.1.0");
  });

  it("returns 400 for a non-conforming query (FR-013)", async () => {
    const handler = buildRestSurface(jobsDefinition);
    const res = await handler(new Request("http://localhost/api/jobs?title=oops"));
    expect(res.status).toBe(400);
  });

  it("returns 503 when no runtime pipeline is wired (never fabricates output, Principle 5)", async () => {
    const handler = buildRestSurface(jobsDefinition);
    const res = await handler(new Request("http://localhost/api/jobs?team=robotics"));
    expect(res.status).toBe(503);
  });

  it("projects a GROUNDED plan through the wired pipeline to agent-json", async () => {
    // A real serve: the plan carries `provenance: SourceRef[]` and the projected record cites the
    // source it was drawn from, so the provenance guard (FR-014) admits it.
    const handler = buildRestSurface(jobsDefinition, {
      pipeline: {
        resolve: (intent) => ({
          catalogId: "jobs",
          intent,
          provenance: [{ id: "jobs/robotics-engineer", uri: "datarepo:jobs/robotics-engineer.md" }],
        }),
        render: {
          project: (_plan, audience) => ({
            audience,
            contentType: "application/json",
            body: JSON.stringify([
              { title: "Robotics Engineer", team: "robotics", _source: "jobs/robotics-engineer" },
            ]),
          }),
        },
      },
    });
    const res = await handler(new Request("http://localhost/api/jobs?team=robotics"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
  });

  it("REJECTS an ungrounded plan: a served record with no SourceRef never reaches the client", async () => {
    // The plan retrieved nothing (no provenance) yet the projection asserts a job — a model
    // assertion presented as fact. The guard must refuse to serve it (FR-014, Principle 5).
    const handler = buildRestSurface(jobsDefinition, {
      pipeline: {
        resolve: (intent) => ({ catalogId: "jobs", intent }),
        render: {
          project: (_plan, audience) => ({
            audience,
            contentType: "application/json",
            body: JSON.stringify([{ title: "Fabricated Job", team: "ghost" }]),
          }),
        },
      },
    });
    await expect(
      handler(new Request("http://localhost/api/jobs?team=robotics")),
    ).rejects.toThrow(/FR-014/);
  });
});

describe("conflict surfacing (FR-017)", () => {
  it("throws a deterministic ProtocolConflictError when two plugins claim the same path", () => {
    expect(() =>
      resolveContributions([
        { plugin: "@ever-zero/proto-rest", contribution: { path: "/api", capabilities: ["read"] } },
        { plugin: "@ever-zero/other", contribution: { path: "/api", capabilities: ["read"] } },
      ]),
    ).toThrow(ProtocolConflictError);
  });

  it("returns the live set when there is no conflict", () => {
    const { live } = resolveContributions([
      { plugin: "@ever-zero/proto-rest", contribution: { path: "/api", capabilities: ["read"] } },
    ]);
    expect(live).toHaveLength(1);
  });
});
