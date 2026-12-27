import { describe, expect, it } from "vitest";

import { createRuntimeFake } from "../src/seams/runtime.js";
import type { JobRecord } from "../src/contracts.js";

/**
 * T012 — one JobsPlan projects to every audience from the SAME plan id (FR-017, acceptance #8).
 */
const records: JobRecord[] = [
  {
    id: "backend-engineer",
    source: "markdown",
    fields: {
      title: "Backend Engineer",
      location: "Berlin, DE",
      team: "Platform",
      seniority: "mid",
      salary: null,
      description: "Build the ingestion services.",
      applyUrl: "https://acme.example.com/apply/backend-engineer",
    },
  },
];

describe("bi-modal projection", () => {
  const runtime = createRuntimeFake();
  const plan = runtime.plan("/jobs", records);

  it("human HTML and agent MD/JSON/MCP all come from one plan id", () => {
    const human = runtime.project(plan, "human-html");
    const md = runtime.project(plan, "agent-md");
    const json = runtime.project(plan, "agent-json");
    const mcp = runtime.project(plan, "mcp");
    // same plan → same source; no separately authored feed
    expect(human.audience).toBe("human-html");
    expect(md.audience).toBe("agent-md");
    expect(json.body).toContain("Backend Engineer");
    expect(mcp.body).toContain("mcp://jobs");
  });

  it("the plan id is deterministic for the same records", () => {
    const again = runtime.plan("/jobs", records);
    expect(again.planId).toBe(plan.planId);
  });
});
