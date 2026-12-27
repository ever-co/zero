/**
 * @ever-zero/proto-mcp — the creds-free DEFAULT resolver reads REAL grounded facts from a local data repo
 * (no model, no network, no credential). These tests write actual fact files to an OS temp dir and
 * assert the resolver — and the full `buildMcpServer` pipeline that now defaults to it — surface
 * those records GROUNDED, so the MCP surface serves real content out of the box (FR-010, FR-014).
 *
 * The ONLY external dependency the pipeline tests touch — the `@modelcontextprotocol/sdk`
 * `McpServer` — is replaced by an in-test fake that records each `registerTool` handler, so a
 * generated handler can be invoked exactly as the SDK transport would. The data-repo read is REAL fs.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { StandardSchemaV1 } from "@ever-zero/core";

/* ---- fake ONLY the vendor SDK; the resolver + fs read + pipeline are the real thing ---------- */

type ToolHandler = (args: Record<string, unknown>) => Promise<{
  content: { type: "text"; text: string }[];
  isError?: boolean;
}>;
const tools = new Map<string, ToolHandler>();

vi.mock("@modelcontextprotocol/sdk/server/mcp.js", () => {
  class FakeMcpServer {
    constructor(_info: { name: string; version: string }) {}
    registerTool(name: string, _cfg: unknown, handler: ToolHandler) {
      tools.set(name, handler);
      return {};
    }
    registerResource() {
      return {};
    }
    registerPrompt() {
      return {};
    }
  }
  return { McpServer: FakeMcpServer };
});

const { localDataRepoResolver } = await import("../src/local-data-repo.js");
const { parseFacts } = await import("../src/facts.js");
const { buildMcpServer } = await import("../src/server.js");
import type { DataDefinition } from "../src/data-definition.js";

/* ---- a real on-disk data repo ---------------------------------------------------------------- */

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
      guidance: "Describe each open role plainly.",
    },
  ],
  get types() {
    return this.collections;
  },
};

let root: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "ever-mcp-data-"));
  const jobsDir = path.join(root, "jobs");
  await fs.mkdir(jobsDir, { recursive: true });
  // Two records as per-file facts: one JSON, one Markdown-with-frontmatter.
  await fs.writeFile(
    path.join(jobsDir, "robotics-engineer.json"),
    JSON.stringify({ title: "Robotics Engineer", team: "robotics", location: "remote" }),
    "utf8",
  );
  await fs.writeFile(
    path.join(jobsDir, "ml-researcher.md"),
    "---\ntitle: ML Researcher\nteam: ml\nlocation: nyc\n---\nWork on grounded retrieval.\n",
    "utf8",
  );
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("parseFacts — the dependency-free FACTS parser", () => {
  it("parses a JSON record object", () => {
    expect(parseFacts(`{"title":"X","team":"t"}`, ".json")).toEqual([{ title: "X", team: "t" }]);
  });

  it("parses a JSON array into multiple records", () => {
    expect(parseFacts(`[{"id":"a"},{"id":"b"}]`, ".json")).toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("parses Markdown frontmatter + body into a record with a grounded `body`", () => {
    const [rec] = parseFacts("---\ntitle: Hi\nremote: true\n---\nProse here.\n", ".md");
    expect(rec).toEqual({ title: "Hi", remote: true, body: "Prose here." });
  });

  it("parses flat YAML scalars (string/number/boolean/null)", () => {
    const [rec] = parseFacts("name: Acme\ncount: 3\nopen: false\nx: null\n", ".yml");
    expect(rec).toEqual({ name: "Acme", count: 3, open: false, x: null });
  });

  it("never throws on malformed input — yields no records (fail-safe)", () => {
    expect(parseFacts("{ not json", ".json")).toEqual([]);
  });
});

describe("localDataRepoResolver — REAL grounded facts from fs (FR-010, FR-014)", () => {
  it("lists every record in the collection, each grounded by a datarepo SourceRef", async () => {
    const resolver = localDataRepoResolver({ root, dataSchema: jobs });
    const plan = await resolver.resolve({ collection: "jobs" });

    expect(plan.records).toHaveLength(2);
    const titles = (plan.records ?? []).map((r) => r.title).sort();
    expect(titles).toEqual(["ML Researcher", "Robotics Engineer"]);
    // Every record carries an id and a matching datarepo provenance entry (the guard traces these).
    for (const rec of plan.records ?? []) {
      expect(typeof rec.id).toBe("string");
      const cited = (plan.provenance ?? []).some((p) => p.uri === `datarepo:jobs/${rec.id}`);
      expect(cited).toBe(true);
    }
    // The Markdown body is read verbatim as a grounded field.
    const ml = (plan.records ?? []).find((r) => r.team === "ml");
    expect(ml?.body).toBe("Work on grounded retrieval.");
  });

  it("narrows to the equality filter (the SAME intent a human GET ?team= resolves to, FR-010)", async () => {
    const resolver = localDataRepoResolver({ root, dataSchema: jobs });
    const plan = await resolver.resolve({ collection: "jobs", filter: { team: "robotics" } });
    expect(plan.records).toHaveLength(1);
    expect(plan.records?.[0]?.title).toBe("Robotics Engineer");
    expect(plan.provenance).toHaveLength(1);
  });

  it("resolves a single record by id", async () => {
    const resolver = localDataRepoResolver({ root, dataSchema: jobs });
    const plan = await resolver.resolve({ collection: "jobs", id: "ml-researcher" });
    expect(plan.records).toHaveLength(1);
    expect(plan.records?.[0]?.title).toBe("ML Researcher");
  });

  it("fails SAFE for an absent repo — empty plan, nothing fabricated", async () => {
    const resolver = localDataRepoResolver({ root: path.join(root, "does-not-exist") });
    const plan = await resolver.resolve({ collection: "jobs" });
    expect(plan.records ?? []).toEqual([]);
  });

  it("rejects a collection the definition does not describe (FR-013)", async () => {
    const resolver = localDataRepoResolver({ root, dataSchema: jobs });
    const plan = await resolver.resolve({ collection: "secrets" });
    expect(plan.records ?? []).toEqual([]);
  });

  it("reads a SINGLE-FILE collection (<root>/<collection>.json array) — readRecordsFromFile", async () => {
    const fileRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ever-mcp-file-"));
    try {
      await fs.writeFile(
        path.join(fileRoot, "jobs.json"),
        JSON.stringify([
          { title: "A", team: "robotics" },
          { title: "B", team: "ml" },
        ]),
        "utf8",
      );
      const plan = await localDataRepoResolver({ root: fileRoot }).resolve({ collection: "jobs" });
      expect((plan.records ?? []).map((r) => r.title)).toEqual(["A", "B"]);
      // Records with no declared id default to their index stem; each cites a datarepo SourceRef.
      expect((plan.records ?? []).map((r) => r.id)).toEqual(["0", "1"]);
      expect(plan.provenance).toHaveLength(2);
    } finally {
      await fs.rm(fileRoot, { recursive: true, force: true });
    }
  });

  it("resolves a RELATIVE root against the supplied cwd (path.resolve arm)", async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "ever-mcp-rel-"));
    try {
      const dir = path.join(base, "repo", "jobs");
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, "a.json"), JSON.stringify({ title: "Rel" }), "utf8");
      const plan = await localDataRepoResolver({ root: "repo", cwd: base }).resolve({
        collection: "jobs",
      });
      expect((plan.records ?? []).map((r) => r.title)).toEqual(["Rel"]);
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });
});

describe("buildMcpServer default resolver — serves REAL grounded content out of the box", () => {
  beforeAll(() => tools.clear());

  it("a list_jobs tool call returns the grounded records read from the data repo", async () => {
    tools.clear();
    buildMcpServer(jobs, { localDataRepo: { root } });
    const result = await tools.get("list_jobs")!({ team: "robotics" });

    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.content[0]?.text ?? "{}") as {
      records: { title: string }[];
    };
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0]?.title).toBe("Robotics Engineer");
  });

  it("a get_jobs{id} tool call returns the single grounded record", async () => {
    tools.clear();
    buildMcpServer(jobs, { localDataRepo: { root } });
    const result = await tools.get("get_jobs")!({ id: "ml-researcher" });
    const parsed = JSON.parse(result.content[0]?.text ?? "{}") as {
      records: { title: string }[];
    };
    expect(parsed.records[0]?.title).toBe("ML Researcher");
  });

  it("with NO repo present the default fails closed (ungrounded refused, FR-014)", async () => {
    tools.clear();
    buildMcpServer(jobs, { localDataRepo: { root: path.join(root, "missing") } });
    const result = await tools.get("list_jobs")!({ team: "robotics" });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/ungrounded/i);
  });
});
