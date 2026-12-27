/**
 * @ever-zero/proto-mcp — REAL tests for the per-collection surface assembly, the EMPTY_RESOLVER default,
 * and the generated tool INPUT validators (the `list_*` / `get_*` arg schemas). These exercise the
 * paths the schema-wide + pipeline suites don't reach directly:
 *   - mcpSurfaceFromCollection (one collection -> {tools, resources, prompts}),
 *   - EMPTY_RESOLVER.resolve (the creds-free degraded plan),
 *   - the list-tool arg validator: non-object args, unknown filter, ill-typed field value, ok subset,
 *   - the get-tool arg validator: non-object args, missing/empty id, ok id,
 *   - the `filterHint` ` Filter by: ...` vs empty arm.
 *
 * Fully in-process, creds-free — no model, no network, no SDK.
 */

import { describe, expect, it } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

import { mcpSurfaceFromCollection, mcpSurfaceFromSchema } from "../src/surface.js";
import { mcpToolsFromCollection } from "../src/tools-from-schema.js";
import { mapCallToIntent } from "../src/map-call-to-intent.js";
import { EMPTY_RESOLVER } from "../src/server.js";
import type { CollectionDef, FieldDef } from "../src/data-definition.js";

const str: StandardSchemaV1 = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (v: unknown) =>
      typeof v === "string" ? { value: v } : { issues: [{ message: "expected string" }] },
  },
};

function field(name: string, filterable = false): FieldDef {
  return { name, schema: str, filterable };
}

const jobs: CollectionDef = {
  name: "jobs",
  fields: [field("title"), field("team", true)],
  guidance: "Open roles.",
};

async function validateList(args: unknown) {
  const tool = mcpToolsFromCollection(jobs).find((t) => t.name === "list_jobs")!;
  return tool.input["~standard"].validate(args);
}
async function validateGet(args: unknown) {
  const tool = mcpToolsFromCollection(jobs).find((t) => t.name === "get_jobs")!;
  return tool.input["~standard"].validate(args);
}

describe("mcpSurfaceFromCollection", () => {
  it("assembles tools + a resource + a prompt from a collection WITH guidance", () => {
    const surface = mcpSurfaceFromCollection(jobs);
    expect(surface.tools.map((t) => t.name).sort()).toEqual(["get_jobs", "list_jobs"]);
    expect(surface.resources).toHaveLength(1);
    expect(surface.prompts).toHaveLength(1); // guidance -> one prompt
  });

  it("emits NO prompt for a collection WITHOUT guidance (the `prompt ? [prompt] : []` empty arm)", () => {
    const noGuidance: CollectionDef = { name: "events", fields: [field("name")] };
    const surface = mcpSurfaceFromCollection(noGuidance);
    expect(surface.prompts).toEqual([]);
  });
});

describe("EMPTY_RESOLVER", () => {
  it("returns the degraded plan carrying only the serialized intent (no records, nothing invented)", () => {
    const plan = EMPTY_RESOLVER.resolve({ collection: "jobs", filter: { team: "robotics" } });
    expect(plan.records ?? []).toEqual([]);
    expect(JSON.parse(plan.meta!.intent!)).toEqual({
      collection: "jobs",
      filter: { team: "robotics" },
    });
  });
});

describe("list_<collection> input validator", () => {
  it("rejects non-object args (asArgsObject false arm)", async () => {
    const res = await validateList("team=robotics");
    expect(res.issues?.[0]?.message).toMatch(/must be an object/);
  });

  it("rejects an unknown filter field", async () => {
    const res = await validateList({ nope: "x" });
    expect(res.issues?.some((i) => /unknown filter field 'nope'/.test(i.message))).toBe(true);
  });

  it("rejects an ill-typed known field value (field-schema issue loop)", async () => {
    const res = await validateList({ team: 123 });
    expect(res.issues?.some((i) => i.path?.[0] === "team")).toBe(true);
  });

  it("accepts a valid subset of filters", async () => {
    const res = await validateList({ team: "robotics" });
    expect(res.issues).toBeUndefined();
    expect(res.value).toEqual({ team: "robotics" });
  });
});

describe("get_<collection> input validator", () => {
  it("rejects non-object args", async () => {
    const res = await validateGet("id=1");
    expect(res.issues?.[0]?.message).toMatch(/must be an object/);
  });

  it("rejects a missing / empty id", async () => {
    expect((await validateGet({})).issues?.[0]?.message).toMatch(/non-empty string/);
    expect((await validateGet({ id: "" })).issues?.[0]?.message).toMatch(/non-empty string/);
  });

  it("accepts a valid id", async () => {
    expect(await validateGet({ id: "j-1" })).toEqual({ value: { id: "j-1" } });
  });
});

describe("mapCallToIntent — list/get call lowering", () => {
  const surface = mcpSurfaceFromSchema({ collections: [jobs], get types() { return this.collections; } });

  it("maps a list call WITH filters to a filtered intent (canonicalFilter present arm)", async () => {
    const intent = await mapCallToIntent("list_jobs", { team: "robotics" }, surface);
    expect(intent).toEqual({ collection: "jobs", filter: { team: "robotics" } });
  });

  it("maps a list call with NO filters to a bare intent (canonicalFilter empty + `: collection` arm)", async () => {
    const intent = await mapCallToIntent("list_jobs", {}, surface);
    expect(intent).toEqual({ collection: "jobs" });
  });

  it("maps a get call to a single-record intent", async () => {
    const intent = await mapCallToIntent("get_jobs", { id: "j-1" }, surface);
    expect(intent).toEqual({ collection: "jobs", id: "j-1" });
  });
});

describe("filterHint", () => {
  it("appends ` Filter by: ...` when the collection has filterable fields", () => {
    const list = mcpToolsFromCollection(jobs).find((t) => t.name === "list_jobs")!;
    expect(list.description).toMatch(/Filter by: team\./);
  });

  it("omits the hint when the collection has NO filterable fields (the empty arm)", () => {
    const noFilter: CollectionDef = { name: "events", fields: [field("name")] };
    const list = mcpToolsFromCollection(noFilter).find((t) => t.name === "list_events")!;
    expect(list.description).not.toMatch(/Filter by:/);
  });
});
