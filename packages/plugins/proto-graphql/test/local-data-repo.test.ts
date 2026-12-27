/**
 * @ever-zero/proto-graphql — the creds-free DEFAULT reader returns REAL grounded rows read from a local
 * data repo (no model, no network, no credential). These tests write actual fact files to an OS temp
 * dir and execute GraphQL through the REAL graphql-yoga Fetch handler, asserting the resolvers serve
 * those rows GROUNDED and apply `filterable` args as equality filters (FR-007, FR-010, FR-014).
 *
 * Fully in-process: graphql-yoga runs over a `Request`/`Response` (no socket); the data-repo read is
 * REAL fs.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { StandardSchemaV1 } from "@standard-schema/spec";

import { localDataRepoReader } from "../src/local-data-repo.js";
import { parseFacts } from "../src/facts.js";
import { buildGraphQLSurface } from "../src/contribution.js";
import { withTypesAlias } from "../src/data-definition.js";
import type { CollectionDef, DataDefinition, FieldDef } from "../src/data-definition.js";

// --- fixtures (no validator vendor — a bare Standard-Schema + Zod-style _def hint) --------------

function field(
  name: string,
  typeName: "ZodString" | "ZodBoolean" | undefined,
  extra: Partial<FieldDef> = {},
): FieldDef {
  const schema = {
    "~standard": { version: 1, vendor: "test", validate: (value: unknown) => ({ value }) },
    _def: typeName ? { typeName } : {},
  } as unknown as StandardSchemaV1;
  return { name, schema, ...extra };
}

function jobsCollection(): CollectionDef {
  return {
    name: "jobs",
    guidance: "Open roles.",
    fields: [
      field("title", "ZodString"),
      field("team", "ZodString", { filterable: true }),
      field("remote", "ZodBoolean", { filterable: true }),
    ],
  };
}

function jobsDefinition(): DataDefinition {
  return withTypesAlias({ collections: [jobsCollection()] });
}

type GqlResult = { data?: Record<string, unknown>; errors?: { message: string }[] };

async function exec(def: DataDefinition, root: string, source: string): Promise<GqlResult> {
  const handler = buildGraphQLSurface(def, { localDataRepo: { root } });
  const res = await handler(
    new Request("http://localhost/graphql", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ query: source }),
    }),
  );
  return (await res.json()) as GqlResult;
}

// --- a real on-disk data repo -----------------------------------------------------------------

let root: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "ever-gql-data-"));
  const jobsDir = path.join(root, "jobs");
  await fs.mkdir(jobsDir, { recursive: true });
  await fs.writeFile(
    path.join(jobsDir, "robotics-engineer.json"),
    JSON.stringify({ title: "Robotics Engineer", team: "robotics", remote: true }),
    "utf8",
  );
  await fs.writeFile(
    path.join(jobsDir, "ml-researcher.md"),
    "---\ntitle: ML Researcher\nteam: ml\nremote: false\n---\nGrounded retrieval.\n",
    "utf8",
  );
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("parseFacts — the dependency-free FACTS parser", () => {
  it("parses JSON, Markdown frontmatter, and flat YAML", () => {
    expect(parseFacts(`{"title":"X"}`, ".json")).toEqual([{ title: "X" }]);
    expect(parseFacts("---\ntitle: Y\nremote: true\n---\nBody.\n", ".md")).toEqual([
      { title: "Y", remote: true, body: "Body." },
    ]);
    expect(parseFacts("team: ml\ncount: 2\n", ".yml")).toEqual([{ team: "ml", count: 2 }]);
  });

  it("never throws on malformed JSON — yields no records", () => {
    expect(parseFacts("{bad", ".json")).toEqual([]);
  });
});

describe("localDataRepoReader — REAL grounded rows from fs (FR-014)", () => {
  it("returns every record in the collection", async () => {
    const reader = localDataRepoReader({ root });
    const rows = await reader.read("jobs");
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.title).sort()).toEqual(["ML Researcher", "Robotics Engineer"]);
  });

  it("applies an equality filter (the SAME intent ?team= resolves to, FR-010)", async () => {
    const reader = localDataRepoReader({ root });
    const rows = await reader.read("jobs", { team: "robotics" });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe("Robotics Engineer");
  });

  it("fails SAFE for an absent repo / unknown collection — no rows, nothing fabricated", async () => {
    const reader = localDataRepoReader({ root: path.join(root, "missing") });
    expect(await reader.read("jobs")).toEqual([]);
    const present = localDataRepoReader({ root });
    expect(await present.read("teams")).toEqual([]);
  });

  it("skips a directory entry whose name has a fact extension but is unreadable (readAllRecords continue)", async () => {
    const skipRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ever-gql-skip-"));
    try {
      const dir = path.join(skipRoot, "docs");
      await fs.mkdir(dir, { recursive: true });
      // A real fact file (read), plus a SUBDIRECTORY named like a fact file: readdir lists it but
      // fs.readFile on a directory throws -> readTextIfPresent undefined -> the `continue` arm.
      await fs.writeFile(path.join(dir, "a.json"), JSON.stringify({ name: "real" }), "utf8");
      await fs.mkdir(path.join(dir, "b.json"), { recursive: true });
      const rows = await localDataRepoReader({ root: skipRoot }).read("docs");
      expect(rows.map((r) => r.name)).toEqual(["real"]);
    } finally {
      await fs.rm(skipRoot, { recursive: true, force: true });
    }
  });
});

describe("buildGraphQLSurface default reader — serves REAL grounded content out of the box", () => {
  it("executes a query against the grounded rows read from the data repo", async () => {
    const result = await exec(jobsDefinition(), root, `{ jobs { title team remote } }`);
    expect(result.errors).toBeUndefined();
    const jobs = result.data?.jobs as { title: string }[];
    expect(jobs).toHaveLength(2);
    expect(jobs.map((j) => j.title).sort()).toEqual(["ML Researcher", "Robotics Engineer"]);
  });

  it("narrows by a filterable arg to only the matching grounded row (FR-010)", async () => {
    const result = await exec(jobsDefinition(), root, `{ jobs(team: "robotics") { title } }`);
    expect(result.errors).toBeUndefined();
    expect(result.data?.jobs).toEqual([{ title: "Robotics Engineer" }]);
  });

  it("reads the Markdown body verbatim as a grounded field when the schema exposes it", async () => {
    const def = withTypesAlias({
      collections: [
        { name: "jobs", fields: [field("title", "ZodString"), field("body", "ZodString")] },
      ],
    });
    const result = await exec(def, root, `{ jobs { title body } }`);
    const ml = (result.data?.jobs as { title: string; body: string }[]).find(
      (j) => j.title === "ML Researcher",
    );
    expect(ml?.body).toBe("Grounded retrieval.");
  });

  it("with NO repo present the default fails closed — empty list, nothing invented (FR-014)", async () => {
    const result = await exec(jobsDefinition(), path.join(root, "missing"), `{ jobs { title } }`);
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ jobs: [] });
  });
});

describe("localDataRepoReader — single-file collection (root/<collection>.json)", () => {
  let fileRoot: string;
  beforeAll(async () => {
    fileRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ever-gql-file-"));
    // A single JSON file (NOT a directory) holding an array of records — the locateCollection
    // `kind: "file"` arm + the readAllRecords file branch (local-data-repo.ts 80-84).
    await fs.writeFile(
      path.join(fileRoot, "teams.json"),
      JSON.stringify([
        { name: "robotics", size: 7 },
        { name: "ml", size: 3 },
      ]),
      "utf8",
    );
  });
  afterAll(async () => {
    await fs.rm(fileRoot, { recursive: true, force: true });
  });

  it("reads every record from the single file (record id falls back to the index stem)", async () => {
    const reader = localDataRepoReader({ root: fileRoot });
    const rows = await reader.read("teams");
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.name).sort()).toEqual(["ml", "robotics"]);
    // No declared id/_id/slug in the records -> id is the per-record index stem.
    expect(rows.map((r) => r.id).sort()).toEqual(["0", "1"]);
  });

  it("uses a declared id and falls back to the stem when the declared id is the empty string", async () => {
    const idRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ever-gql-id-"));
    try {
      await fs.writeFile(
        path.join(idRoot, "items.json"),
        // First record declares a non-empty id; second declares an EMPTY id (recordId length>0 false).
        JSON.stringify([{ id: "kept", name: "x" }, { id: "", name: "y" }]),
        "utf8",
      );
      const rows = await localDataRepoReader({ root: idRoot }).read("items");
      expect(rows.map((r) => r.id)).toEqual(["kept", "1"]);
    } finally {
      await fs.rm(idRoot, { recursive: true, force: true });
    }
  });
});

describe("buildGraphQLSurface — Int/Float filterable args (schema-to-pothos argsFor)", () => {
  it("builds an Int arg and a Float arg and filters grounded rows by them", async () => {
    const numRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ever-gql-num-"));
    try {
      const metricsDir = path.join(numRoot, "metrics");
      await fs.mkdir(metricsDir, { recursive: true });
      await fs.writeFile(
        path.join(metricsDir, "a.json"),
        JSON.stringify({ name: "a", count: 2, ratio: 0.5 }),
        "utf8",
      );
      await fs.writeFile(
        path.join(metricsDir, "b.json"),
        JSON.stringify({ name: "b", count: 5, ratio: 0.5 }),
        "utf8",
      );
      const def = withTypesAlias({
        collections: [
          {
            name: "metrics",
            fields: [
              field("name", "ZodString"),
              // scalarHint drives the Int/Float arg builders (argsFor cases Int + Float).
              { ...field("count", undefined), filterable: true, scalarHint: "Int" } as FieldDef,
              { ...field("ratio", undefined), filterable: true, scalarHint: "Float" } as FieldDef,
            ],
          },
        ],
      });
      // Int arg path: filter count: 5 -> only row "b".
      const intResult = await exec(def, numRoot, `{ metrics(count: 5) { name } }`);
      expect(intResult.errors).toBeUndefined();
      expect(intResult.data?.metrics).toEqual([{ name: "b" }]);
      // Float arg path: ratio 0.5 matches both rows -> the Float arg is built + applied.
      const floatResult = await exec(def, numRoot, `{ metrics(ratio: 0.5) { name } }`);
      expect(floatResult.errors).toBeUndefined();
      expect((floatResult.data?.metrics as unknown[]).length).toBe(2);
    } finally {
      await fs.rm(numRoot, { recursive: true, force: true });
    }
  });
});
