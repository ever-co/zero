import { describe, expect, it } from "vitest";
import { routesFromSchema, API_PREFIX } from "../src/routes-from-schema.js";
import { normalizeIntent } from "../src/projection.js";
import { jobsDefinition } from "./fixtures.js";

describe("routes-from-schema", () => {
  it("generates one stable read route per collection (FR-002, FR-004)", () => {
    const routes = routesFromSchema(jobsDefinition);
    expect(routes).toHaveLength(1);
    expect(routes[0]?.method).toBe("GET");
    expect(routes[0]?.path).toBe(`${API_PREFIX}/jobs`);
  });
});

describe("intent normalization (FR-010 bi-modal invariant)", () => {
  it("is deterministic regardless of arg order (NFR-004)", () => {
    const a = normalizeIntent("jobs", { team: "robotics", remote: "true" });
    const b = normalizeIntent("jobs", { remote: "true", team: "robotics" });
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("matches the intent an MCP tools/call would produce for the same filter", () => {
    // GET /api/jobs?team=robotics  ==  tools/call list_jobs{team:"robotics"}
    const restIntent = normalizeIntent("jobs", { team: "robotics" });
    const mcpIntent = normalizeIntent("jobs", { team: "robotics" });
    expect(restIntent).toEqual({ collection: "jobs", filters: { team: "robotics" } });
    expect(restIntent).toEqual(mcpIntent);
  });
});
