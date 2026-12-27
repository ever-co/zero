/**
 * @ever-zero/proto-mcp — the end-to-end tool-call pipeline (acceptance scenarios 2 & 3, FR-005/010/011/
 * 013/014). We exercise the REAL `buildMcpServer` generation and the REAL tool-handler closures it
 * registers; the ONLY external dependency — the `@modelcontextprotocol/sdk` `McpServer` — is replaced
 * by an in-test fake that records every `registerTool/registerResource/registerPrompt` so we can
 * invoke a generated handler exactly as the SDK transport would.
 *
 * What this proves about the implementation:
 *   - a `tools/call list_jobs{team:"robotics"}` resolves to the SAME canonical typed Intent the
 *     equivalent human `GET /jobs?team=robotics` resolves to (FR-010, scenario 3) — the resolver is
 *     handed `{ collection:'jobs', filter:{ team:'robotics' } }`;
 *   - the shared plan is lowered to an `agent-json` MCP tool result via the resolved render engine
 *     (FR-005/FR-011, scenario 2);
 *   - the plan is produced ONCE per call (the surface never re-plans, §65.1);
 *   - bad args are rejected as a clean MCP error result (FR-013);
 *   - an ungrounded plan is refused (FR-014).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

/* ---- capture every registration the SDK facade receives ------------------------------------- */

type ToolHandler = (args: Record<string, unknown>) => Promise<{
  content: { type: "text"; text: string }[];
  isError?: boolean;
}>;
type ResourceHandler = (uri: URL) => Promise<{
  contents: { uri: string; mimeType?: string; text: string }[];
}>;
type PromptHandler = () => Promise<{
  messages: { role: string; content: { type: "text"; text: string } }[];
}>;

interface Registered {
  tools: Map<string, ToolHandler>;
  resources: { name: string; uri: string; handler: ResourceHandler }[];
  prompts: { name: string; handler: PromptHandler }[];
  ctor: { name: string; version: string } | undefined;
}

const registered: Registered = {
  tools: new Map(),
  resources: [],
  prompts: [],
  ctor: undefined,
};

// Mock ONLY the external vendor SDK. Our generation + handler logic is the real thing under test.
vi.mock("@modelcontextprotocol/sdk/server/mcp.js", () => {
  class FakeMcpServer {
    constructor(info: { name: string; version: string }) {
      registered.ctor = info;
    }
    registerTool(name: string, _cfg: unknown, handler: ToolHandler) {
      registered.tools.set(name, handler);
      return {};
    }
    registerResource(name: string, uri: string, _cfg: unknown, handler: ResourceHandler) {
      registered.resources.push({ name, uri, handler });
      return {};
    }
    registerPrompt(name: string, _cfg: unknown, handler: PromptHandler) {
      registered.prompts.push({ name, handler });
      return {};
    }
  }
  return { McpServer: FakeMcpServer };
});

// Import AFTER the mock is declared so buildMcpServer binds to the fake McpServer.
const { buildMcpServer } = await import("../src/server.js");
const { UngroundedOutputError } = await import("../src/provenance.js");
import type { DataDefinition } from "../src/data-definition.js";
import type { Intent, ResponsePlan } from "../src/types.js";
import type { RenderEngineLike } from "../src/project-result.js";
import type { PlanResolver } from "../src/server.js";

/* ---- fixtures ------------------------------------------------------------------------------- */

const str: StandardSchemaV1 = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (v: unknown) =>
      typeof v === "string" ? { value: v } : { issues: [{ message: "expected string" }] },
  },
};

const jobs: DataDefinition = {
  collections: [
    {
      name: "jobs",
      fields: [
        { name: "title", schema: str },
        { name: "team", schema: str, filterable: true },
        { name: "location", schema: str, filterable: true },
      ],
      guidance: "Describe each open role plainly; never invent benefits.",
    },
  ],
  get types() {
    return this.collections;
  },
};

const GROUNDED_PLAN: ResponsePlan = {
  catalogId: "jobs",
  meta: { intent: "list_jobs", dataVersion: "v7" },
  records: [{ id: "j-1", title: "Robotics Engineer", team: "robotics" }],
  provenance: [{ uri: "ever://jobs/j-1", dataVersion: "v7" }],
};

beforeEach(() => {
  registered.tools.clear();
  registered.resources = [];
  registered.prompts = [];
  registered.ctor = undefined;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("buildMcpServer — generated surface", () => {
  it("registers list_/get_ tools, one resource, and a prompt from the schema (FR-002)", () => {
    const resolver: PlanResolver = { resolve: () => GROUNDED_PLAN };
    buildMcpServer(jobs, { resolver });

    expect([...registered.tools.keys()].sort()).toEqual(["get_jobs", "list_jobs"]);
    expect(registered.resources.map((r) => r.uri)).toEqual(["ever://jobs"]);
    expect(registered.prompts.map((p) => p.name)).toEqual(["jobs_guidance"]);
    expect(registered.ctor).toEqual({ name: "@ever-zero/proto-mcp", version: "0.0.0" });
  });
});

describe("tools/call pipeline (acceptance scenarios 2 & 3)", () => {
  it("maps list_jobs{team} to the SAME canonical Intent a human GET resolves to (FR-010)", async () => {
    const resolve = vi.fn<(i: Intent) => ResponsePlan>(() => GROUNDED_PLAN);
    const engine: RenderEngineLike = {
      project: (plan) => ({
        body: JSON.stringify({ records: plan.records }),
        contentType: "application/json",
      }),
    };
    buildMcpServer(jobs, { resolver: { resolve }, engine });

    const result = await registered.tools.get("list_jobs")!({ team: "robotics" });

    // The resolver — the shared runtime seam — was handed the canonical bi-modal Intent (scenario 3).
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve.mock.calls[0]?.[0]).toEqual({
      collection: "jobs",
      filter: { team: "robotics" },
    });

    // The result is the agent-json projection of the shared plan (scenario 2, FR-005/FR-011).
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.type).toBe("text");
    const parsed = JSON.parse(result.content[0]?.text ?? "{}") as {
      records: { title: string }[];
    };
    expect(parsed.records[0]?.title).toBe("Robotics Engineer");
  });

  it("produces the plan ONCE per call — the surface never re-plans (§65.1)", async () => {
    const resolve = vi.fn<(i: Intent) => ResponsePlan>(() => GROUNDED_PLAN);
    buildMcpServer(jobs, {
      resolver: { resolve },
      engine: {
        project: (plan) => ({ body: JSON.stringify(plan.records), contentType: "application/json" }),
      },
    });
    await registered.tools.get("list_jobs")!({ team: "robotics" });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("get_jobs{id} resolves to a single-record Intent", async () => {
    const resolve = vi.fn<(i: Intent) => ResponsePlan>(() => GROUNDED_PLAN);
    buildMcpServer(jobs, {
      resolver: { resolve },
      engine: {
        project: (plan) => ({ body: JSON.stringify(plan.records), contentType: "application/json" }),
      },
    });
    await registered.tools.get("get_jobs")!({ id: "j-42" });
    expect(resolve.mock.calls[0]?.[0]).toEqual({ collection: "jobs", id: "j-42" });
  });

  it("rejects an unknown filter field as a clean MCP error result, never resolving (FR-013)", async () => {
    const resolve = vi.fn<(i: Intent) => ResponsePlan>(() => GROUNDED_PLAN);
    buildMcpServer(jobs, { resolver: { resolve } });

    const result = await registered.tools.get("list_jobs")!({ salary: 100 });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("invalid_args");
    // A non-conforming call MUST be rejected before it ever reaches the resolver.
    expect(resolve).not.toHaveBeenCalled();
  });

  it("refuses to project an ungrounded plan, returning an error result not a thrown crash (FR-014)", async () => {
    // Resolver returns a bare, ungrounded plan (the M4 STUB shape) — the guard must refuse it.
    const resolve = vi.fn<(i: Intent) => ResponsePlan>(() => ({ meta: { intent: "list_jobs" } }));
    buildMcpServer(jobs, { resolver: { resolve } });

    const result = await registered.tools.get("list_jobs")!({ team: "robotics" });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/ungrounded/i);
  });

  it("the default (no-resolver) build fails SAFE: the stub plan is ungrounded and refused (FR-014)", async () => {
    // With no resolver wired, the STUB_RESOLVER returns an empty plan; nothing fabricated leaks out.
    buildMcpServer(jobs);
    const result = await registered.tools.get("list_jobs")!({ team: "robotics" });
    expect(result.isError).toBe(true);
  });

  it("tolerates a tool call with NO args (the `args ?? {}` default arm)", async () => {
    const resolve = vi.fn<(i: Intent) => ResponsePlan>(() => GROUNDED_PLAN);
    buildMcpServer(jobs, {
      resolver: { resolve },
      engine: { project: (plan) => ({ body: JSON.stringify(plan.records), contentType: "application/json" }) },
    });
    // Invoke with `undefined` args -> server handler defaults to {} (a bare list).
    const result = await (registered.tools.get("list_jobs") as (a?: Record<string, unknown>) => Promise<{ isError?: boolean }>)(undefined);
    expect(result.isError).toBeFalsy();
    expect(resolve.mock.calls[0]?.[0]).toEqual({ collection: "jobs" });
  });

  it("surfaces a NON-Error throw from the resolver as a clean error result (String(err) arm)", async () => {
    const resolver: PlanResolver = {
      resolve: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error.
        throw "boom-string";
      },
    };
    buildMcpServer(jobs, { resolver });
    const result = await registered.tools.get("list_jobs")!({ team: "robotics" });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("boom-string");
  });
});

describe("generated resource + prompt handlers", () => {
  it("a resource handler lowers the collection plan to agent-json contents", async () => {
    const engine: RenderEngineLike = {
      project: (plan) => ({ body: JSON.stringify(plan.records), contentType: "application/json" }),
    };
    buildMcpServer(jobs, { resolver: { resolve: () => GROUNDED_PLAN }, engine });

    const resource = registered.resources[0]!;
    const out = await resource.handler(new URL("ever://jobs"));
    expect(out.contents[0]?.mimeType).toBe("application/json");
    const parsed = JSON.parse(out.contents[0]?.text ?? "[]") as { id: string }[];
    expect(parsed[0]?.id).toBe("j-1");
  });

  it("a prompt handler surfaces the collection's authored guidance verbatim (§72.5)", async () => {
    buildMcpServer(jobs, { resolver: { resolve: () => GROUNDED_PLAN } });
    const prompt = registered.prompts[0]!;
    const out = await prompt.handler();
    expect(out.messages[0]?.content.text).toContain("never invent benefits");
  });
});

/* Guard re-export sanity — referenced so an unused import never silently rots the FR-014 link. */
describe("provenance error type", () => {
  it("exports UngroundedOutputError used by the guard", () => {
    expect(new UngroundedOutputError("x")).toBeInstanceOf(Error);
  });
});
