import { describe, expect, it } from "vitest";
import { openApiFromSchema } from "../src/openapi-from-schema.js";
import { jobsDefinition } from "./fixtures.js";

describe("openapi-from-schema (FR-004)", () => {
  it("emits OpenAPI 3.1 describing exactly the generated routes", () => {
    const doc = openApiFromSchema(jobsDefinition, { title: "Acme Jobs", version: "1.0.0" });
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info.title).toBe("Acme Jobs");
    expect(doc.paths["/api/jobs"]).toBeDefined();
    expect(doc.components.schemas["jobs"]).toBeDefined();
  });

  it("exposes only filterable fields as query parameters", () => {
    const doc = openApiFromSchema(jobsDefinition);
    const op = (doc.paths["/api/jobs"] as { get: { parameters: { name: string }[] } }).get;
    const names = op.parameters.map((p) => p.name).sort();
    expect(names).toEqual(["remote", "team"]);
  });
});
