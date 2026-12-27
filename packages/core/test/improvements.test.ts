/**
 * Unit coverage for the ADDITIVE flagship-hardening helpers added to @ever-zero/core: the new structural
 * guards, complement narrowers, brand constructors, validation predicates, and small derivation /
 * normalisation utilities. Every helper here is a NEW, optional surface — existing callers are
 * unaffected — so this file purely ADDS coverage; it weakens nothing.
 *
 * Everything is in-process: NO network, NO model/LLM, NO real git, NO real filesystem. The only
 * "providers" are tiny in-test fakes built on the package's own constructors.
 *
 * @ever-zero/core · packages/core/test/improvements.test.ts
 */

import { describe, it, expect } from "vitest";

import {
  // untrusted
  brandUntrusted,
  unwrap,
  mapUntrusted,
  // schema
  isSchemaSuccess,
  isSchemaFailure,
  getSchemaVendor,
  isStandardSchema,
  validateSync,
  // model field
  isStructuredModelRef,
  isModelRef,
  modelRefToString,
  parseModelRef,
  // output / delta
  makeOutput,
  partial,
  final,
  isFinal,
  isPartial,
  isDelta,
  isPlanNode,
  isOutputPayload,
  // grounding
  makeSourceRef,
  isVector,
  isSourceRefPayload,
  // data-repo
  DATA_REPO_URI_SCHEME,
  DATA_REPO_URI_PREFIX,
  isDataRepoUri,
  normalizeRepoPath,
  dataRepoUri,
  // agentic — memory
  MEMORY_OPS,
  isMemoryOp,
  // agentic — tools
  isStopTool,
  isExecutableTool,
  isToolDef,
  // agentic — loop
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  defaultStopCondition,
  DEFAULT_STEP_COUNT,
  isValidStepCount,
  isStopCondition,
  resolveStopCondition,
  // agentic — gate
  ALLOW,
  deny,
  isAllowed,
  // agentic — skills
  validateSkillManifest,
  isValidSkillDescription,
  // policy — gate
  isGatePass,
  isGateReject,
  makeSri,
  makeHost,
  // policy — profile / placement
  PLACEMENT_FLOOR,
  EXECUTION_PROFILE_NAMES,
  EXECUTION_PLACEMENTS,
  CLIENT_BOUNDARIES,
  isClientPlacement,
  isWellFormedPlacement,
  // policy — runtime capabilities
  supportsClientExecution,
  supportsClientModel,
} from "../src/index.js";
import type {
  StandardSchema,
  ToolDef,
  GateResult,
  GatePass,
  GateReject,
  SriManifest,
  PlacementDecision,
  ClientRuntimeCapabilities,
  Host,
} from "../src/index.js";
import { fakeSchema } from "./fakes.js";

// ---------------------------------------------------------------------------
// untrusted — mapUntrusted preserves the brand without an intermediate unwrap.
// ---------------------------------------------------------------------------

describe("mapUntrusted (brand-preserving transform)", () => {
  it("applies the mapper and re-brands; the result stays Untrusted (no laundered trust)", () => {
    const branded = brandUntrusted({ n: 2 });
    const mapped = mapUntrusted(branded, (x) => ({ n: x.n * 10 }));
    // The result is the transformed value, still requiring unwrap to read as trusted.
    expect(unwrap(mapped)).toEqual({ n: 20 });
  });

  it("identity mapper yields the SAME inner value reference (no surprise copy)", () => {
    const inner = { id: "x" };
    const mapped = mapUntrusted(brandUntrusted(inner), (x) => x);
    expect(unwrap(mapped)).toBe(inner);
  });
});

// ---------------------------------------------------------------------------
// schema — complement guard, vendor read, structural guard, sync fast path.
// ---------------------------------------------------------------------------

describe("StandardSchema helpers (isSchemaFailure / getSchemaVendor / isStandardSchema / validateSync)", () => {
  const numSchema: StandardSchema<{ n: number }> = {
    "~standard": {
      version: 1,
      vendor: "fake",
      validate: (value) =>
        typeof value === "object" && value !== null && typeof (value as { n?: unknown }).n === "number"
          ? { value: value as { n: number } }
          : { issues: [{ message: "expected { n: number }" }] },
    },
  };

  it("isSchemaFailure is the exact complement of isSchemaSuccess", () => {
    const ok = validateSync(numSchema, { n: 1 })!;
    const bad = validateSync(numSchema, { n: "no" })!;
    expect(isSchemaSuccess(ok)).toBe(true);
    expect(isSchemaFailure(ok)).toBe(false);
    expect(isSchemaSuccess(bad)).toBe(false);
    expect(isSchemaFailure(bad)).toBe(true);
    if (isSchemaFailure(bad)) expect(bad.issues[0]!.message).toContain("expected");
  });

  it("getSchemaVendor reads the recording-only vendor tag", () => {
    expect(getSchemaVendor(numSchema)).toBe("fake");
    expect(getSchemaVendor(fakeSchema)).toBe("fake");
  });

  it("isStandardSchema accepts a conforming carrier and rejects non-schemas", () => {
    expect(isStandardSchema(numSchema)).toBe(true);
    expect(isStandardSchema(fakeSchema)).toBe(true);
    expect(isStandardSchema(null)).toBe(false);
    expect(isStandardSchema({})).toBe(false);
    expect(isStandardSchema({ "~standard": { version: 2, vendor: "x", validate: () => ({}) } })).toBe(false);
    expect(isStandardSchema({ "~standard": { version: 1, vendor: 1, validate: () => ({}) } })).toBe(false);
  });

  it("validateSync returns a sync result directly and undefined for an async validator", () => {
    const result = validateSync(numSchema, { n: 5 });
    expect(result).toBeDefined();
    expect(isSchemaSuccess(result!)).toBe(true);

    const asyncSchema: StandardSchema<{ ok: boolean }> = {
      "~standard": {
        version: 1,
        vendor: "fake-async",
        validate: async () => ({ value: { ok: true } }),
      },
    };
    expect(validateSync(asyncSchema, { ok: true })).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// model field — isModelRef guard, parseModelRef, hardened isStructuredModelRef.
// ---------------------------------------------------------------------------

describe("ModelRef helpers (isModelRef / parseModelRef)", () => {
  it("isModelRef accepts a non-empty string and a structured pair; rejects junk", () => {
    expect(isModelRef("openai/gpt-x")).toBe(true);
    expect(isModelRef("bare")).toBe(true);
    expect(isModelRef({ provider: "p", model: "m" })).toBe(true);
    expect(isModelRef("")).toBe(false);
    expect(isModelRef(null)).toBe(false);
    expect(isModelRef({ provider: "p" })).toBe(false); // missing model
    expect(isModelRef(42)).toBe(false);
  });

  it("isStructuredModelRef rejects a malformed object lacking string provider/model", () => {
    expect(isStructuredModelRef({ provider: "p", model: "m" })).toBe(true);
    // a non-conforming object is no longer mis-narrowed as structured.
    expect(isStructuredModelRef({ provider: 1, model: 2 } as unknown as never)).toBe(false);
  });

  it("parseModelRef splits a gateway string on the FIRST slash, keeping a namespaced model", () => {
    expect(parseModelRef("openai/gpt-x")).toEqual({ provider: "openai", model: "gpt-x" });
    expect(parseModelRef("vertex/google/gemini")).toEqual({ provider: "vertex", model: "google/gemini" });
    expect(parseModelRef({ provider: "anthropic", model: "claude" })).toEqual({
      provider: "anthropic",
      model: "claude",
    });
  });

  it("parseModelRef returns undefined for a bare string with no usable separator", () => {
    expect(parseModelRef("bare-model")).toBeUndefined();
    expect(parseModelRef("/leading")).toBeUndefined();
    expect(parseModelRef("trailing/")).toBeUndefined();
  });

  it("parseModelRef round-trips with modelRefToString for a structured ref", () => {
    const parsed = parseModelRef("p/m")!;
    expect(modelRefToString(parsed)).toBe("p/m");
  });
});

// ---------------------------------------------------------------------------
// output — isPartial / isDelta / isOutputPayload complement and structural guards.
// ---------------------------------------------------------------------------

describe("Output / Delta guards (isPartial / isDelta / isOutputPayload)", () => {
  const plan = { type: "Card", props: {}, children: [] };
  const out = makeOutput({ plan, schema: fakeSchema });

  it("isPartial is the complement of isFinal over a Delta", () => {
    const p = partial({ chunk: 1 });
    const f = final(out);
    expect(isPartial(p)).toBe(true);
    expect(isPartial(f)).toBe(false);
    expect(isFinal(p)).toBe(false);
    expect(isFinal(f)).toBe(true);
  });

  it("isDelta accepts well-formed partial/final and rejects malformed values", () => {
    expect(isDelta(partial({ x: 1 }))).toBe(true);
    expect(isDelta(final(out))).toBe(true);
    expect(isDelta({ kind: "partial" })).toBe(false); // missing patch
    expect(isDelta({ kind: "final" })).toBe(false); // missing output
    expect(isDelta({ kind: "other" })).toBe(false);
    expect(isDelta(null)).toBe(false);
    expect(isDelta("partial")).toBe(false);
  });

  it("isOutputPayload accepts a plan+schema payload and rejects markup/prose", () => {
    expect(isOutputPayload(out)).toBe(true);
    expect(isOutputPayload({ plan, schema: fakeSchema })).toBe(true);
    expect(isOutputPayload({ plan })).toBe(false); // no schema
    expect(isOutputPayload({ schema: fakeSchema })).toBe(false); // no plan
    expect(isOutputPayload({ plan: "<div/>", schema: fakeSchema })).toBe(false); // markup, not a node
    expect(isOutputPayload(null)).toBe(false);
    expect(isPlanNode((out as { plan: unknown }).plan)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// grounding — isVector / isSourceRefPayload structural guards.
// ---------------------------------------------------------------------------

describe("Grounding guards (isVector / isSourceRefPayload)", () => {
  it("isVector accepts number[] and Float32Array; rejects mixed/non-arrays", () => {
    expect(isVector([0.1, 0.2, 0.3])).toBe(true);
    expect(isVector(new Float32Array([1, 2]))).toBe(true);
    expect(isVector([])).toBe(true);
    expect(isVector([1, "x", 3])).toBe(false);
    expect(isVector("not a vector")).toBe(false);
    expect(isVector(null)).toBe(false);
  });

  it("isSourceRefPayload requires a string id; provenance fields stay optional", () => {
    expect(isSourceRefPayload(makeSourceRef({ id: "f1" }))).toBe(true);
    expect(isSourceRefPayload({ id: "f1", snippet: "x" })).toBe(true);
    expect(isSourceRefPayload({ snippet: "x" })).toBe(false); // no id
    expect(isSourceRefPayload({ id: 1 })).toBe(false); // id not a string
    expect(isSourceRefPayload(null)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// data-repo — prefix constant, isDataRepoUri, hardened normalizeRepoPath.
// ---------------------------------------------------------------------------

describe("data-repo additions (DATA_REPO_URI_PREFIX / isDataRepoUri / normalize hardening)", () => {
  it("DATA_REPO_URI_PREFIX is scheme + ':' and matches the composed URI", () => {
    expect(DATA_REPO_URI_PREFIX).toBe(`${DATA_REPO_URI_SCHEME}:`);
    expect(dataRepoUri({ path: "a/b.md" }).startsWith(DATA_REPO_URI_PREFIX)).toBe(true);
  });

  it("isDataRepoUri recognises the scheme and rejects others", () => {
    expect(isDataRepoUri("datarepo:a/b.md")).toBe(true);
    expect(isDataRepoUri("https://example.com")).toBe(false);
    expect(isDataRepoUri("")).toBe(false);
  });

  it("normalizeRepoPath keeps all previously-documented outputs (backward-compatible)", () => {
    expect(normalizeRepoPath("\\jobs\\\\2026\\ever.md")).toBe("jobs/2026/ever.md");
    expect(normalizeRepoPath("./a/b")).toBe("a/b");
    expect(normalizeRepoPath("/a/b")).toBe("a/b");
    expect(normalizeRepoPath("a/b.md")).toBe("a/b.md");
  });

  it("normalizeRepoPath now strips REPEATED leading prefixes + traversal escapes (hardening)", () => {
    expect(normalizeRepoPath("././a/b")).toBe("a/b");
    expect(normalizeRepoPath("//a/b")).toBe("a/b");
    expect(normalizeRepoPath("../a/b")).toBe("a/b"); // path-traversal escape dropped
    expect(normalizeRepoPath("../../etc/passwd")).toBe("etc/passwd");
    expect(normalizeRepoPath("..\\..\\x")).toBe("x");
  });
});

// ---------------------------------------------------------------------------
// memory — MEMORY_OPS set + isMemoryOp guard.
// ---------------------------------------------------------------------------

describe("Memory op helpers (MEMORY_OPS / isMemoryOp)", () => {
  it("MEMORY_OPS is the exhaustive CRUD set", () => {
    expect([...MEMORY_OPS].sort()).toEqual(["delete", "read", "update", "write"]);
  });
  it("isMemoryOp narrows valid ops and rejects others", () => {
    for (const op of MEMORY_OPS) expect(isMemoryOp(op)).toBe(true);
    expect(isMemoryOp("list")).toBe(false);
    expect(isMemoryOp(null)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// tools — isExecutableTool complement + isToolDef structural guard.
// ---------------------------------------------------------------------------

describe("Tool guards (isExecutableTool / isToolDef)", () => {
  const callable: ToolDef = {
    name: "fetch",
    inputSchema: fakeSchema,
    source: "wired",
    async execute() {
      return {};
    },
  };
  const stop: ToolDef = { name: "done", inputSchema: fakeSchema, source: "plugin" };

  it("isExecutableTool is the exact complement of isStopTool", () => {
    expect(isExecutableTool(callable)).toBe(true);
    expect(isStopTool(callable)).toBe(false);
    expect(isExecutableTool(stop)).toBe(false);
    expect(isStopTool(stop)).toBe(true);
  });

  it("isExecutableTool narrows so execute is callable without assertion", async () => {
    if (isExecutableTool(callable)) {
      await expect(callable.execute({})).resolves.toEqual({});
    }
  });

  it("isToolDef accepts a well-formed tool and rejects malformed input", () => {
    expect(isToolDef(callable)).toBe(true);
    expect(isToolDef(stop)).toBe(true);
    expect(isToolDef({ name: "x", inputSchema: fakeSchema })).toBe(false); // no source
    expect(isToolDef({ name: "x", inputSchema: fakeSchema, source: "bogus" })).toBe(false);
    expect(isToolDef({ inputSchema: fakeSchema, source: "plugin" })).toBe(false); // no name
    expect(isToolDef(null)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// loop — isValidStepCount / isStopCondition / resolveStopCondition.
// ---------------------------------------------------------------------------

describe("Loop helpers (isValidStepCount / isStopCondition / resolveStopCondition)", () => {
  it("isValidStepCount accepts positive integers only", () => {
    expect(isValidStepCount(1)).toBe(true);
    expect(isValidStepCount(20)).toBe(true);
    expect(isValidStepCount(0)).toBe(false);
    expect(isValidStepCount(-3)).toBe(false);
    expect(isValidStepCount(2.5)).toBe(false);
    expect(isValidStepCount(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidStepCount(Number.NaN)).toBe(false);
  });

  it("isStopCondition validates each discriminated terminator's payload", () => {
    expect(isStopCondition(stepCountIs(5))).toBe(true);
    expect(isStopCondition(hasToolCall("x"))).toBe(true);
    expect(isStopCondition(isLoopFinished())).toBe(true);
    expect(isStopCondition({ kind: "stepCount" })).toBe(false); // no n
    expect(isStopCondition({ kind: "hasToolCall" })).toBe(false); // no name
    expect(isStopCondition({ kind: "other" })).toBe(false);
    expect(isStopCondition(null)).toBe(false);
  });

  it("resolveStopCondition falls back to the default budget when stopWhen is absent", () => {
    expect(resolveStopCondition()).toBe(defaultStopCondition);
    expect(resolveStopCondition(undefined)).toEqual({ kind: "stepCount", n: DEFAULT_STEP_COUNT });
    const explicit = stepCountIs(3);
    expect(resolveStopCondition(explicit)).toBe(explicit);
  });
});

// ---------------------------------------------------------------------------
// gate (agentic) — ALLOW / deny / isAllowed constructors + guard.
// ---------------------------------------------------------------------------

describe("Agentic gate helpers (ALLOW / deny / isAllowed)", () => {
  it("ALLOW is a frozen allow decision; deny is attributable", () => {
    expect(ALLOW.allow).toBe(true);
    expect(Object.isFrozen(ALLOW)).toBe(true);
    const d = deny("blocked by profile");
    expect(d.allow).toBe(false);
    expect(d.reason).toBe("blocked by profile");
  });

  it("isAllowed narrows on the allow flag", () => {
    expect(isAllowed(ALLOW)).toBe(true);
    expect(isAllowed(deny("x"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// skills — configurable descriptionMax (defaults to the open standard).
// ---------------------------------------------------------------------------

describe("Skill validation configurability (additive descriptionMax)", () => {
  it("isValidSkillDescription honours a stricter custom cap, default unchanged", () => {
    expect(isValidSkillDescription("hello")).toBe(true); // default 1024
    expect(isValidSkillDescription("hello", 3)).toBe(false); // custom stricter cap
    expect(isValidSkillDescription("hi", 3)).toBe(true);
  });

  it("validateSkillManifest applies a stricter descriptionMax when supplied", () => {
    const lenient = validateSkillManifest({ name: "ok-name", description: "a longer description" });
    expect(lenient.ok).toBe(true);
    const strict = validateSkillManifest({ name: "ok-name", description: "a longer description" }, 5);
    expect(strict.ok).toBe(false);
    if (!strict.ok) expect(strict.issues.join(" ")).toMatch(/description/);
  });
});

// ---------------------------------------------------------------------------
// policy gate — isGateReject complement + makeSri / makeHost brand constructors.
// ---------------------------------------------------------------------------

describe("Policy gate helpers (isGateReject / makeSri / makeHost)", () => {
  const manifest: SriManifest = { generatedAt: "2026-01-01T00:00:00Z", deps: [] };
  const pass: GatePass = { ok: true, manifest };
  const reject: GateReject = { ok: false, reason: "banned-pattern" };

  it("isGateReject is the exact complement of isGatePass", () => {
    const p: GateResult = pass;
    const r: GateResult = reject;
    expect(isGatePass(p)).toBe(true);
    expect(isGateReject(p)).toBe(false);
    expect(isGatePass(r)).toBe(false);
    expect(isGateReject(r)).toBe(true);
    if (isGateReject(r)) expect(r.reason).toBe("banned-pattern");
  });

  it("makeSri / makeHost brand strings for use in manifests and allowlists", () => {
    const sri = makeSri("sha384-abc");
    const host = makeHost("api.example.com");
    expect(sri).toBe("sha384-abc"); // brand erases at runtime
    expect(host).toBe("api.example.com");
    const egress: Host[] = [host]; // typechecks as a Host[] without a raw cast
    expect(egress[0]).toBe("api.example.com");
  });
});

// ---------------------------------------------------------------------------
// placement / profile — exhaustive value sets + placement guards.
// ---------------------------------------------------------------------------

describe("Placement value-sets & guards", () => {
  it("EXECUTION_PLACEMENTS is ladder-ordered and complete", () => {
    expect(EXECUTION_PLACEMENTS).toEqual(["server-edge", "server-sandbox", "client"]);
  });

  it("CLIENT_BOUNDARIES never includes an iframe (FR-017)", () => {
    expect(CLIENT_BOUNDARIES).toEqual(["worker", "worker-quickjs", "worker-ses"]);
    expect(CLIENT_BOUNDARIES).not.toContain("iframe" as never);
  });

  it("EXECUTION_PROFILE_NAMES omits any iframe profile (FR-017)", () => {
    expect(EXECUTION_PROFILE_NAMES).toEqual([
      "standard",
      "sandbox-worker",
      "sandbox-shadowrealm",
      "isolated-vm",
    ]);
    expect(EXECUTION_PROFILE_NAMES).not.toContain("sandbox-iframe" as never);
  });

  it("isClientPlacement / isWellFormedPlacement check the boundary-iff-client invariant", () => {
    const cleared: GatePass = { ok: true, manifest: { generatedAt: "t", deps: [] } };
    const client: PlacementDecision = {
      placement: "client",
      boundary: "worker",
      reason: "client-eligible",
      cleared,
    };
    const server: PlacementDecision = {
      placement: "server-edge",
      reason: "default-server",
      cleared,
    };
    expect(isClientPlacement(client)).toBe(true);
    expect(isClientPlacement(server)).toBe(false);
    expect(isWellFormedPlacement(client)).toBe(true);
    expect(isWellFormedPlacement(server)).toBe(true);
    // malformed: server placement carrying a boundary
    const malformed: PlacementDecision = { ...server, boundary: "worker" };
    expect(isWellFormedPlacement(malformed)).toBe(false);
    // malformed: client placement missing a boundary
    const malformedClient: PlacementDecision = { placement: "client", reason: "client-eligible", cleared };
    expect(isWellFormedPlacement(malformedClient)).toBe(false);
  });

  it("PLACEMENT_FLOOR is unchanged (sanity that the additions did not touch it)", () => {
    expect(PLACEMENT_FLOOR.noIframeEver).toBe(true);
    expect(PLACEMENT_FLOOR.gateBeforeExecution).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// runtime capabilities — supportsClientExecution / supportsClientModel rules.
// ---------------------------------------------------------------------------

describe("Client runtime capability derivations", () => {
  const full: ClientRuntimeCapabilities = {
    worker: true,
    webgpu: true,
    webllm: true,
    promptApi: true,
    trustedTypesEnforced: true,
  };
  const workerOnly: ClientRuntimeCapabilities = {
    worker: true,
    webgpu: false,
    webllm: false,
    promptApi: false,
    trustedTypesEnforced: false,
  };
  const none: ClientRuntimeCapabilities = {
    worker: false,
    webgpu: false,
    webllm: false,
    promptApi: false,
    trustedTypesEnforced: false,
  };

  it("supportsClientExecution requires only a Worker boundary (FR-007/008)", () => {
    expect(supportsClientExecution(full)).toBe(true);
    expect(supportsClientExecution(workerOnly)).toBe(true);
    expect(supportsClientExecution(none)).toBe(false);
  });

  it("supportsClientModel requires Worker + (WebGPU+WebLLM OR Prompt API) (FR-007/014)", () => {
    expect(supportsClientModel(full)).toBe(true);
    expect(supportsClientModel(workerOnly)).toBe(false); // no model backend
    expect(supportsClientModel({ ...workerOnly, promptApi: true })).toBe(true);
    expect(supportsClientModel({ ...workerOnly, webgpu: true, webllm: true })).toBe(true);
    expect(supportsClientModel({ ...workerOnly, webgpu: true })).toBe(false); // webllm missing
    expect(supportsClientModel({ ...none, promptApi: true })).toBe(false); // no worker
  });
});
