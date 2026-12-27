/**
 * Runtime behavior tests for @ever-zero/proto-graphql.
 *
 * These exercise the REAL lowering and the REAL Fetch handler the plugin contributes:
 *
 *   - `scalarForField` / `typeNameFor` / `queryFieldFor` — the deterministic schema-mapping core.
 *   - `withTypesAlias` — the `dataSchema.types` normalization the §74.1 listing iterates.
 *   - `schemaToPothos` — generates a real `GraphQLSchema` from the one data definition and, when
 *     executed via `graphql()`, returns ONLY the rows a FAKE grounded `CollectionReader` supplies
 *     (FR-007, FR-014), with `filterable` fields lowered to equality query args (FR-010).
 *   - `buildGraphQLSurface` / `graphqlContribution.build` — a real graphql-yoga Fetch handler at
 *     `/graphql` (Fetch-native, fully in-process — no network), introspectable with the landing
 *     page off (machine surface, Principle 6).
 *   - the default plugin `register(reg)` — adds exactly one ProtocolContribution at `path:'/graphql'`
 *     to `ProtocolPoint`, the §74.1 "0 add graphql" worked example and spec Acceptance Scenario 5.
 *
 * External deps are fakes/in-process: the `CollectionReader` is a `vi.fn()`-backed in-test fake;
 * the `Registrar` is a small in-test fake accumulator. graphql-yoga runs in-process over a `Request`
 * — no socket is opened.
 */

import { describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getIntrospectionQuery, GraphQLObjectType } from "graphql";
import type { StandardSchemaV1 } from "@standard-schema/spec";

import {
  scalarForField,
  typeNameFor,
  queryFieldFor,
  schemaToPothos,
  type CollectionReader,
} from "../src/schema-to-pothos.js";
import {
  buildGraphQLSurface,
  graphqlContribution,
  emptyGroundedReader,
} from "../src/contribution.js";
import { withTypesAlias } from "../src/data-definition.js";
import type {
  CollectionDef,
  DataDefinition,
  FieldDef,
} from "../src/data-definition.js";
import protoGraphqlPlugin from "../src/index.js";
import { ProtocolPoint, type Registrar } from "@ever-zero/plugin";

// --- fixtures ---------------------------------------------------------------------------------

/**
 * A minimal Standard-Schema field validator. The lowering's `scalarForField` sniffs an optional
 * Zod-style private `_def.typeName` WITHOUT importing zod, so we hand-build exactly that shape.
 * (zod is intentionally not a dependency of this package.)
 */
function field(
  name: string,
  typeName: "ZodString" | "ZodBoolean" | "ZodNumber" | undefined,
  extra: Partial<FieldDef> = {},
): FieldDef {
  const schema = {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value: unknown) => ({ value }),
    },
    // private Zod-style hint the lowering reads; `undefined` typeName => the String default.
    // A bare `ZodNumber` (no `.int()` check) is fractional and lowers to `Float`; use `intField`
    // below to express an integer-constrained number that lowers to `Int`.
    _def: typeName ? { typeName } : {},
  } as unknown as StandardSchemaV1;
  return { name, schema, ...extra };
}

/** A Zod-style INTEGER-constrained number field (`z.number().int()` carries `checks:[{kind:'int'}]`). */
function intField(name: string, extra: Partial<FieldDef> = {}): FieldDef {
  const schema = {
    "~standard": { version: 1, vendor: "test", validate: (value: unknown) => ({ value }) },
    _def: { typeName: "ZodNumber", checks: [{ kind: "int" }] },
  } as unknown as StandardSchemaV1;
  return { name, schema, ...extra };
}

/** A `jobs` collection mirroring the spec's careers-site example (§42, Acceptance Scenario 2/5). */
function jobsCollection(): CollectionDef {
  return {
    name: "jobs",
    guidance: "Open roles at the company.",
    fields: [
      field("title", "ZodString", { description: "Role title" }),
      field("team", "ZodString", { filterable: true, description: "Owning team" }),
      field("remote", "ZodBoolean", { filterable: true }),
      // `headcount` is an integer-constrained number -> GraphQL `Int`.
      intField("headcount"),
    ],
  };
}

function jobsDefinition(): DataDefinition {
  return withTypesAlias({ collections: [jobsCollection()] });
}

// --- scalar / name mapping (the deterministic core) -------------------------------------------

describe("scalarForField", () => {
  it("maps a Zod boolean hint to GraphQL Boolean", () => {
    expect(scalarForField(field("remote", "ZodBoolean"))).toBe("Boolean");
  });

  it("maps an integer-constrained Zod number (.int()) to GraphQL Int", () => {
    expect(scalarForField(intField("headcount"))).toBe("Int");
  });

  it("maps an unconstrained (fractional) Zod number to GraphQL Float", () => {
    // A bare `z.number()` carries no `{ kind: 'int' }` check, so it lowers to Float, not Int.
    expect(scalarForField(field("salary", "ZodNumber"))).toBe("Float");
  });

  it("maps a Zod string hint to GraphQL String", () => {
    expect(scalarForField(field("title", "ZodString"))).toBe("String");
  });

  it("defaults to String when no portable scalar hint is present (lossless-as-text default)", () => {
    expect(scalarForField(field("mystery", undefined))).toBe("String");
  });
});

describe("typeNameFor / queryFieldFor", () => {
  it("title-cases a collection name into the GraphQL type name (jobs -> Jobs)", () => {
    expect(typeNameFor({ name: "jobs", fields: [] })).toBe("Jobs");
  });

  it("leaves an empty collection name untouched (no crash on charAt of empty)", () => {
    expect(typeNameFor({ name: "", fields: [] })).toBe("");
  });

  it("uses the bare collection name as the query field (matches REST /api/jobs)", () => {
    expect(queryFieldFor({ name: "jobs", fields: [] })).toBe("jobs");
  });
});

// --- withTypesAlias ---------------------------------------------------------------------------

describe("withTypesAlias", () => {
  it("aliases `types` to `collections` when only collections are provided (§74.1 iteration is total)", () => {
    const collections = [jobsCollection()];
    const def = withTypesAlias({ collections });
    expect(def.types).toBe(collections);
    expect(def.collections).toBe(collections);
  });

  it("preserves an explicitly-provided `types` view without overwriting it", () => {
    const collections = [jobsCollection()];
    const types = [jobsCollection()];
    const def = withTypesAlias({ collections, types });
    expect(def.types).toBe(types);
    expect(def.collections).toBe(collections);
  });

  it("does not mutate the input object", () => {
    const input = { collections: [jobsCollection()] };
    const before = Object.keys(input);
    withTypesAlias(input);
    expect(Object.keys(input)).toEqual(before);
  });
});

// --- schemaToPothos: the real lowering --------------------------------------------------------

/**
 * Read a schema's introspected shape via its OWN methods (`getType`/`getFields`), which do not run
 * graphql-js's cross-realm `instanceof`/`printSchema` guard. (The test's `graphql` import and the
 * copy Pothos builds against are distinct package instances; the guard would reject one another's
 * objects. The schema object's accessor methods are realm-agnostic.)
 */
function objectFieldTypes(
  schema: ReturnType<typeof schemaToPothos>,
  typeName: string,
): Record<string, string> {
  const type = schema.getType(typeName) as {
    getFields(): Record<string, { type: { toString(): string } }>;
  };
  const out: Record<string, string> = {};
  for (const [name, f] of Object.entries(type.getFields())) {
    out[name] = f.type.toString();
  }
  return out;
}

describe("schemaToPothos — generated GraphQL schema (FR-007, §74.1)", () => {
  it("generates one object type per collection with scalar-mapped, nullable fields", () => {
    const schema = schemaToPothos(jobsDefinition(), emptyGroundedReader);
    // string -> String, boolean -> Boolean, .int() number -> Int; all nullable (no trailing `!`).
    expect(objectFieldTypes(schema, "Jobs")).toEqual({
      title: "String",
      team: "String",
      remote: "Boolean",
      headcount: "Int",
    });
  });

  it("lowers a fractional number to Float and an .int() number to Int in the real schema", () => {
    const def = withTypesAlias({
      collections: [
        {
          name: "metrics",
          fields: [
            field("salary", "ZodNumber"), // bare number -> Float
            intField("headcount"), // .int()-constrained -> Int
          ],
        },
      ],
    });
    const schema = schemaToPothos(def, emptyGroundedReader);
    expect(objectFieldTypes(schema, "Metrics")).toEqual({
      salary: "Float",
      headcount: "Int",
    });
  });

  it("generates one root list query per collection returning [Type] (jobs: [Jobs])", () => {
    const schema = schemaToPothos(jobsDefinition(), emptyGroundedReader);
    const queryType = schema.getQueryType();
    expect(queryType).toBeTruthy();
    const jobs = queryType!.getFields().jobs;
    expect(jobs).toBeTruthy();
    // A nullable list of non-null Jobs (Pothos's default element nullability): `[Jobs!]`.
    expect(String(jobs.type)).toBe("[Jobs!]");
  });

  it("derives equality query args ONLY from `filterable` fields (FR-010)", () => {
    const schema = schemaToPothos(jobsDefinition(), emptyGroundedReader);
    const jobs = schema.getQueryType()!.getFields().jobs;
    const argNames = jobs.args.map((a) => a.name).sort();
    // `team` and `remote` are filterable; `title` and `headcount` are not.
    expect(argNames).toEqual(["remote", "team"]);
  });

  it("registers Jobs as a real object type whose constructor is GraphQLObjectType (not a stub)", () => {
    const schema = schemaToPothos(jobsDefinition(), emptyGroundedReader);
    const type = schema.getType("Jobs");
    expect(type).toBeTruthy();
    // Constructor NAME is a realm-agnostic string (cross-realm `instanceof` would falsely fail).
    expect(type!.constructor.name).toBe(GraphQLObjectType.name);
    // And it genuinely exposes fields (a real object type, not a placeholder).
    expect(Object.keys(objectFieldTypes(schema, "Jobs"))).toContain("title");
  });

  it("lowers multiple collections independently (Jobs + Teams coexist)", () => {
    const def = withTypesAlias({
      collections: [
        jobsCollection(),
        { name: "teams", fields: [field("name", "ZodString")] },
      ],
    });
    const schema = schemaToPothos(def, emptyGroundedReader);
    expect(schema.getType("Jobs")).toBeTruthy();
    expect(schema.getType("Teams")).toBeTruthy();
    // Each gets its own root query field.
    const queryFields = Object.keys(schema.getQueryType()!.getFields());
    expect(queryFields).toEqual(expect.arrayContaining(["jobs", "teams"]));
  });
});

// --- schemaToPothos: execution reads through the grounded reader (FR-014) ----------------------

/** A GraphQL JSON response body. */
type GqlResult = { data?: Record<string, unknown>; errors?: { message: string }[] };

/**
 * Execute a query against the schema generated for `def`/`reader`, THROUGH the real graphql-yoga
 * Fetch handler. We deliberately do NOT call graphql-js's `graphql()` against a Pothos-built schema
 * here: Pothos and our test would each resolve their own copy of the pinned `graphql` package, and
 * graphql-js's cross-realm guard rejects a schema built by a different copy. Yoga uses the SAME
 * graphql instance Pothos built against, so executing through it is both correct AND a more faithful
 * end-to-end test of the surface the plugin actually contributes (§74.1).
 */
async function exec(
  def: DataDefinition,
  reader: CollectionReader,
  source: string,
): Promise<GqlResult> {
  const handler = buildGraphQLSurface(def, { reader });
  const res = await handler(
    new Request("http://localhost/graphql", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ query: source }),
    }),
  );
  return (await res.json()) as GqlResult;
}

describe("schemaToPothos — resolvers read ONLY grounded rows (FR-014, §5)", () => {
  it("returns exactly the rows the injected CollectionReader supplies", async () => {
    const rows = [
      { title: "Robotics Engineer", team: "robotics", remote: true, headcount: 3 },
      { title: "ML Researcher", team: "ml", remote: false, headcount: 1 },
    ];
    const reader: CollectionReader = { read: vi.fn(() => rows) };

    const result = await exec(jobsDefinition(), reader, `{ jobs { title team remote headcount } }`);

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ jobs: rows });
    expect(reader.read).toHaveBeenCalledTimes(1);
  });

  it("passes filterable args to the reader as an equality filter (Acceptance Scenario 2/3)", async () => {
    const reader: CollectionReader = {
      read: vi.fn(() => [{ title: "Robotics Engineer", team: "robotics" }]),
    };

    const result = await exec(jobsDefinition(), reader, `{ jobs(team: "robotics") { title team } }`);

    expect(result.errors).toBeUndefined();
    // The resolver normalizes the GraphQL arg to the SAME intent shape a REST `?team=robotics`
    // would resolve to: read('jobs', { team: 'robotics' }) (FR-010).
    expect(reader.read).toHaveBeenCalledWith("jobs", { team: "robotics" });
  });

  it("drops unset (null/absent) filter args so an unfiltered list passes no filter", async () => {
    const reader: CollectionReader = { read: vi.fn(() => []) };

    await exec(jobsDefinition(), reader, `{ jobs { title } }`);

    // No args supplied => filter is undefined, not `{}` (pickFilter drops empties).
    expect(reader.read).toHaveBeenCalledWith("jobs", undefined);
  });

  it("combines multiple filterable args into one equality filter", async () => {
    const reader: CollectionReader = { read: vi.fn(() => []) };

    await exec(jobsDefinition(), reader, `{ jobs(team: "robotics", remote: true) { title } }`);

    expect(reader.read).toHaveBeenCalledWith("jobs", { team: "robotics", remote: true });
  });

  it("emptyGroundedReader fails closed — returns no rows rather than inventing facts (FR-014)", async () => {
    const result = await exec(jobsDefinition(), emptyGroundedReader, `{ jobs { title } }`);
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ jobs: [] });
  });

  it("awaits an async reader (the runtime's grounded reader may be async)", async () => {
    const reader: CollectionReader = {
      read: vi.fn(async () => [{ title: "Async Role" }]),
    };
    const result = await exec(jobsDefinition(), reader, `{ jobs { title } }`);
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ jobs: [{ title: "Async Role" }] });
  });

  it("rejects a query for a field the data definition does not describe (FR-013)", async () => {
    const result = await exec(jobsDefinition(), emptyGroundedReader, `{ jobs { salary } }`);
    // GraphQL validation rejects the unknown field rather than fabricating it.
    expect(result.errors).toBeDefined();
    expect(result.errors![0].message).toMatch(/Cannot query field "salary"/);
  });
});

// --- buildGraphQLSurface / graphqlContribution: the real Fetch handler -------------------------

/** POST a GraphQL operation to the Fetch handler the contribution builds. */
async function post(
  handler: (req: Request) => Response | Promise<Response>,
  query: string,
): Promise<Response> {
  return handler(
    new Request("http://localhost/graphql", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ query }),
    }),
  );
}

describe("buildGraphQLSurface — graphql-yoga Fetch handler (§74.1, Fetch-native, no network)", () => {
  it("returns a Fetch handler that serves the generated schema over a Request/Response", async () => {
    const reader: CollectionReader = {
      read: vi.fn(() => [{ title: "Robotics Engineer", team: "robotics" }]),
    };
    const handler = buildGraphQLSurface(jobsDefinition(), { reader });

    const res = await post(handler, `{ jobs { title team } }`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data?: unknown; errors?: unknown };
    expect(json.errors).toBeUndefined();
    expect(json.data).toEqual({ jobs: [{ title: "Robotics Engineer", team: "robotics" }] });
    expect(reader.read).toHaveBeenCalledTimes(1);
  });

  it("defaults to the fs-grounded reader; fails closed to an empty list when no data repo is present", async () => {
    // No explicit reader and no `./data` repo at cwd: the default `localDataRepoReader` resolves no
    // rows and fails closed (empty list), so the schema is still introspectable before wiring while
    // a present repo would serve real grounded rows (covered by local-data-repo.test.ts).
    const handler = buildGraphQLSurface(jobsDefinition());
    const res = await post(handler, `{ jobs { title } }`);
    const json = (await res.json()) as { data?: unknown };
    expect(json.data).toEqual({ jobs: [] });
  });

  it("supports introspection so the schema is discoverable (the coexistence proof, FR-007)", async () => {
    const handler = buildGraphQLSurface(jobsDefinition());
    const res = await post(handler, getIntrospectionQuery());
    const json = (await res.json()) as {
      data?: { __schema?: { types: { name: string }[] } };
    };
    const typeNames = json.data?.__schema?.types.map((t) => t.name) ?? [];
    expect(typeNames).toContain("Jobs");
  });

  it("serves a 404 on the root path — the surface is mounted at /graphql, not / (NFR-006)", async () => {
    const handler = buildGraphQLSurface(jobsDefinition());
    const res = await handler(new Request("http://localhost/", { method: "GET" }));
    // graphqlEndpoint:'/graphql' keeps the route stable; '/' is not the GraphQL endpoint.
    expect(res.status).toBe(404);
  });
});

describe("graphqlContribution — the ProtocolContribution metadata (FR-008, FR-016, FR-017)", () => {
  it("mounts at the stable /graphql path", () => {
    expect(graphqlContribution.path).toBe("/graphql");
  });

  it("declares a READ-only capability in the MVP (act/mutations deferred, D11)", () => {
    expect(graphqlContribution.capabilities).toEqual(["read"]);
  });

  it("declares no external resource needs (reads through already-resolved providers, FR-016)", () => {
    expect(graphqlContribution.needs).toEqual({});
  });

  it("its build() returns a working Fetch handler from the one data definition (FR-002)", async () => {
    const handler = graphqlContribution.build(jobsDefinition());
    expect(typeof handler).toBe("function");
    const res = await post(handler, `{ jobs { title } }`);
    const json = (await res.json()) as { data?: unknown };
    // build() defaults to the fs-grounded reader; with no `./data` repo at cwd it fails closed to
    // an empty list. A present repo serves real grounded rows (asserted below + in local-data-repo).
    expect(json.data).toEqual({ jobs: [] });
  });

  it("its build() DEFAULTS to the fs-grounded reader and serves REAL grounded rows from a data repo", async () => {
    // The bug this closes: the contribution used to wire the EMPTY reader, so the registered GraphQL
    // surface served NOTHING by default while REST/MCP/llms-txt all defaulted to the fs-grounded
    // `localDataRepoReader`. Point the default contribution at a real on-disk data-repo fixture
    // (via the additive `localDataRepo` opt, NOT an injected reader) and assert it serves the
    // grounded rows — proving the default reader is the same creds-free fs reader the siblings use.
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-gql-contrib-"));
    try {
      const jobsDir = path.join(repo, "jobs");
      await fs.mkdir(jobsDir, { recursive: true });
      await fs.writeFile(
        path.join(jobsDir, "robotics-engineer.json"),
        JSON.stringify({ title: "Robotics Engineer", team: "robotics", remote: true }),
        "utf8",
      );
      await fs.writeFile(
        path.join(jobsDir, "ml-researcher.json"),
        JSON.stringify({ title: "ML Researcher", team: "ml", remote: false }),
        "utf8",
      );

      // No `reader` override — only the data-repo `root`. The DEFAULT reader (localDataRepoReader)
      // must be the one that grounds these rows, exactly as the sibling surfaces' default does.
      const handler = graphqlContribution.build(jobsDefinition(), { localDataRepo: { root: repo } });
      const res = await post(handler, `{ jobs { title team remote } }`);
      const json = (await res.json()) as GqlResult;

      expect(json.errors).toBeUndefined();
      const jobs = json.data?.jobs as { title: string }[];
      // Non-empty: the default contribution serves REAL grounded data, not the empty placeholder.
      expect(jobs).toHaveLength(2);
      expect(jobs.map((j) => j.title).sort()).toEqual(["ML Researcher", "Robotics Engineer"]);

      // And the filterable arg narrows through the SAME default fs reader (FR-010).
      const filtered = await post(handler, `{ jobs(team: "robotics") { title } }`);
      const filteredJson = (await filtered.json()) as GqlResult;
      expect(filteredJson.data?.jobs).toEqual([{ title: "Robotics Engineer" }]);
    } finally {
      await fs.rm(repo, { recursive: true, force: true });
    }
  });
});

// --- the default plugin: registration (Acceptance Scenario 5 / §74.1 "0 add graphql") ---------

/** A small fake accumulator/Registrar that records every point + added contribution. */
function fakeRegistrar() {
  const added: { point: unknown; item: unknown }[] = [];
  const reg: Registrar = {
    get: (point: unknown) => ({
      add: (item: unknown) => {
        added.push({ point, item });
        return undefined as never;
      },
    }),
  } as unknown as Registrar;
  return { reg, added };
}

describe("default plugin — register() contributes exactly one /graphql surface (Acceptance Scenario 5)", () => {
  it("is named @ever-zero/proto-graphql and exposes a register function", () => {
    expect(protoGraphqlPlugin.name).toBe("@ever-zero/proto-graphql");
    expect(typeof protoGraphqlPlugin.register).toBe("function");
  });

  it("adds exactly one ProtocolContribution, on ProtocolPoint, at path /graphql", () => {
    const { reg, added } = fakeRegistrar();
    protoGraphqlPlugin.register!(reg);

    expect(added).toHaveLength(1);
    expect(added[0].point).toBe(ProtocolPoint);
    const item = added[0].item as { path: string; build: unknown };
    expect(item.path).toBe("/graphql");
    expect(typeof item.build).toBe("function");
  });

  it("the adapted build(dataDefinition) yields a working /graphql Fetch handler", async () => {
    const { reg, added } = fakeRegistrar();
    protoGraphqlPlugin.register!(reg);

    const item = added[0].item as {
      build: (...args: unknown[]) => (req: Request) => Response | Promise<Response>;
    };
    // The kernel invokes build with the resolved data definition (§74.1).
    const handler = item.build(jobsDefinition());
    const res = await post(handler, `{ jobs { title } }`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data?: unknown };
    expect(json.data).toEqual({ jobs: [] });
  });

  it("touches the registrar exactly once, on ProtocolPoint (single audited registration boundary)", () => {
    const added: unknown[] = [];
    const getSpy = vi.fn((_point: unknown) => ({
      add: (item: unknown) => {
        added.push(item);
        return undefined as never;
      },
    }));
    protoGraphqlPlugin.register!({ get: getSpy } as unknown as Registrar);
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(getSpy).toHaveBeenCalledWith(ProtocolPoint);
    expect(added).toHaveLength(1);
  });
});
