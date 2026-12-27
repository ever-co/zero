/**
 * Focused unit coverage for the @ever-zero/core PRIMITIVE helpers the parameterised conformance suite
 * does not directly exercise: the ModelRef field helpers (FR-005/A3), the Output/Delta
 * constructors and Untrusted identity (FR-002/FR-004/NFR-007), the grammarFromSchema real GBNF
 * lowering (FR-011/D9), the canEmbed capability guard, the StandardSchema async validate path
 * (FR-013), and the datarepo URI/provenance edge branches.
 *
 * Everything is in-process: NO network, NO model/LLM, NO real git, NO real filesystem. The only
 * "providers" are tiny in-test fakes built on the package's own constructors.
 *
 * @ever-zero/core · packages/core/test/primitives.test.ts
 */

import { describe, it, expect } from "vitest";

import {
  // model field
  isStructuredModelRef,
  modelRefToString,
  // output / delta
  makeOutput,
  partial,
  toolCall,
  final,
  isFinal,
  isToolCall,
  isDelta,
  isPlanNode,
  // untrusted
  unwrap,
  isUntrusted,
  // grounding
  canEmbed,
  makeSourceRef,
  // decode / grammar
  grammarFromSchema,
  grammarFromJsonSchema,
  jsonSchemaToGbnf,
  gbnfOf,
  isJsonSchema,
  // schema
  validate,
  isSchemaSuccess,
  // datarepo
  dataRepoUri,
  parseDataRepoUri,
  dataRepoProvenance,
  DATA_REPO_URI_SCHEME,
} from "../src/index.js";
import type {
  ModelRef,
  GroundingProvider,
  StandardSchema,
  JsonSchema,
  Output,
  PlanNode,
} from "../src/index.js";
import { fakeSchema } from "./fakes.js";

// ---------------------------------------------------------------------------
// ModelRef — the swappable model FIELD (FR-005; underpins A3). modelRefToString
// is logging/cache-key plumbing only and MUST NOT validate or rewrite a bare ref.
// ---------------------------------------------------------------------------

describe("ModelRef field helpers (FR-005)", () => {
  it("isStructuredModelRef narrows the structured pair but rejects the string form", () => {
    const structured: ModelRef = { provider: "openai", model: "gpt-x" };
    const gateway: ModelRef = "openai/gpt-x";
    expect(isStructuredModelRef(structured)).toBe(true);
    expect(isStructuredModelRef(gateway)).toBe(false);
  });

  it("modelRefToString normalises the structured pair to provider/model", () => {
    expect(modelRefToString({ provider: "anthropic", model: "claude" })).toBe(
      "anthropic/claude",
    );
  });

  it("modelRefToString returns a gateway string unchanged (no validation, even w/o a slash)", () => {
    // A bare string with no "/" is returned verbatim — the gateway interprets it.
    expect(modelRefToString("openai/gpt-x")).toBe("openai/gpt-x");
    expect(modelRefToString("a-bare-model-id")).toBe("a-bare-model-id");
  });

  it("two different ModelRefs round-trip to two distinct strings (cache-key friendly)", () => {
    const a = modelRefToString({ provider: "p", model: "one" });
    const b = modelRefToString("p/two");
    expect(a).not.toBe(b);
  });
});

// ---------------------------------------------------------------------------
// Output / Delta constructors + the Untrusted brand on the final result
// (FR-002, FR-004, NFR-002, NFR-007).
// ---------------------------------------------------------------------------

describe("Output / Delta constructors (FR-002/FR-004)", () => {
  const plan: PlanNode = { type: "Card", props: { title: "hi" }, children: [] };

  it("makeOutput brands the SAME payload reference (Untrusted is type-only, no copy)", () => {
    const payload = { plan, schema: fakeSchema };
    const out = makeOutput(payload);
    // brand erases at runtime → identical reference, identical fields.
    expect(unwrap(out)).toBe(payload);
    expect(out.plan).toBe(plan);
    expect(isUntrusted(out)).toBe(true);
  });

  it("an Output's plan is a structured IR node, never a string of markup/prose (FR-004)", () => {
    const out: Output = makeOutput({ plan, schema: fakeSchema });
    expect(typeof out).not.toBe("string");
    expect(isPlanNode(out.plan)).toBe(true);
  });

  it("isPlanNode rejects raw strings and bare prose objects (FR-004 guard)", () => {
    expect(isPlanNode("<div>markup</div>")).toBe(false);
    expect(isPlanNode("just some prose")).toBe(false);
    expect(isPlanNode(null)).toBe(false);
    expect(isPlanNode({ props: {} })).toBe(false); // missing `type`
    expect(isPlanNode({ type: "X" })).toBe(false); // missing `props`
    expect(isPlanNode({ type: "X", props: undefined })).toBe(true); // props present (any value)
  });

  it("partial() and final() build correctly-discriminated deltas; isFinal narrows", () => {
    const p = partial({ chunk: 1 });
    const out = makeOutput({ plan, schema: fakeSchema });
    const f = final(out);

    expect(p.kind).toBe("partial");
    expect(isFinal(p)).toBe(false);

    expect(f.kind).toBe("final");
    expect(isFinal(f)).toBe(true);
    if (isFinal(f)) expect(f.output).toBe(out); // narrowing exposes `.output`
  });

  it("toolCall() builds the optional bounded-loop delta; isToolCall narrows; isDelta accepts it", () => {
    const t = toolCall("search");
    expect(t.kind).toBe("tool-call");
    expect(isToolCall(t)).toBe(true);
    if (isToolCall(t)) expect(t.name).toBe("search"); // narrowing exposes `.name`
    // It is NOT a final (never terminal) and IS a structurally-valid Delta.
    expect(isFinal(t)).toBe(false);
    expect(isDelta(t)).toBe(true);
    expect(isDelta({ kind: "tool-call" })).toBe(false); // a tool-call delta MUST carry a string name
  });
});

// ---------------------------------------------------------------------------
// grammarFromSchema / grammarFromJsonSchema — the REAL creds-free JSON-Schema → GBNF
// lowering (FR-011/FR-016/D9). Core lowers the structural schema to a real GBNF document
// the token-masking engine consumes; an opaque validator falls back to the generic JSON
// `value` grammar. No XGrammar/llguidance import — core only EMITS the grammar string.
// ---------------------------------------------------------------------------

/**
 * A real soundness check on the emitted GBNF: every lowercase rule NAME referenced on a rule's
 * right-hand side must be DEFINED (appear as the LHS of some `name ::= ...` line). A masking engine
 * would fault on an undefined reference, so a closed grammar is the floor of "this GBNF is usable".
 * Quoted literals and bracket char-classes are stripped first so only bare identifiers count.
 */
function everyReferencedRuleIsDefined(gbnf: string): boolean {
  const defined = new Set<string>();
  for (const line of gbnf.split("\n")) {
    const m = /^([A-Za-z][\w-]*)\s*::=/.exec(line);
    if (m) defined.add(m[1]!);
  }
  for (const line of gbnf.split("\n")) {
    const arrow = line.indexOf("::=");
    if (arrow === -1) continue;
    // Strip string literals (between unescaped quotes) and char-classes [ ... ] from the RHS.
    const rhs = line
      .slice(arrow + 3)
      .replace(/"(?:[^"\\]|\\.)*"/g, " ")
      .replace(/\[[^\]]*\]/g, " ");
    for (const ref of rhs.matchAll(/[A-Za-z][\w-]*/g)) {
      if (!defined.has(ref[0])) return false;
    }
  }
  return true;
}

describe("grammarFromSchema · real JSON-Schema → GBNF lowering (FR-011/D9)", () => {
  it("brands an Untrusted Grammar carrier whose gbnf is a real GBNF document", () => {
    const grammar = grammarFromSchema(fakeSchema);
    expect(isUntrusted(grammar)).toBe(true);
    const gbnf = gbnfOf(grammar);
    // A real GBNF document: a `root` rule plus the JSON primitive rules the engine masks against.
    expect(gbnf).toMatch(/^root ::= /m);
    expect(gbnf).toMatch(/^value ::= /m);
    expect(gbnf).toContain("string ::=");
    expect(unwrap(grammar).format).toBe("gbnf");
  });

  it("an OPAQUE validator (no exposed structure) lowers to the generic JSON value grammar", () => {
    // fakeSchema exposes no JSON-Schema structure → the conservative `value` fallback (still real GBNF).
    const gbnf = gbnfOf(grammarFromSchema(fakeSchema));
    expect(gbnf).toMatch(/^root ::= ws value$/m);
    // The source schema is carried through so a structural-extracting adapter can still read it.
    expect(unwrap(grammarFromSchema(fakeSchema)).source).toBe(fakeSchema);
  });

  it("lowers an OBJECT JSON-Schema to a GBNF rule that pins the required keys (real constraint)", () => {
    const schema: JsonSchema = {
      type: "object",
      properties: {
        title: { type: "string" },
        count: { type: "integer" },
        status: { enum: ["open", "closed"] },
      },
      required: ["title", "status"],
      additionalProperties: false,
    };
    const gbnf = jsonSchemaToGbnf(schema);
    // The required keys appear as GBNF string literals, in declared order, inside a `{ ... }` rule.
    expect(gbnf).toContain('"title"');
    expect(gbnf).toContain('"status"');
    // The enum lowered to a literal alternation — the ONLY accepted values for `status`.
    expect(gbnf).toContain('"\\"open\\""');
    expect(gbnf).toContain('"\\"closed\\""');
    // A closed object opens with `{` and the first required key precedes the second.
    expect(gbnf.indexOf('"title"')).toBeLessThan(gbnf.indexOf('"status"'));
    // A declared-but-OPTIONAL property is still permitted (conservative: never reject a valid doc).
    expect(gbnf).toContain('"count"');
    // Real GBNF: every referenced rule resolves (root + primitives present).
    expect(gbnf).toMatch(/^root ::= /m);
    expect(gbnf).toMatch(/^object ::= /m);
    // Every rule name referenced in the body is DEFINED somewhere in the document (a closed grammar).
    expect(everyReferencedRuleIsDefined(gbnf)).toBe(true);
  });

  it("a DIFFERENT schema lowers to a DIFFERENT GBNF (real structural lowering, not a constant)", () => {
    const a = jsonSchemaToGbnf({ type: "object", properties: { a: { type: "string" } }, required: ["a"] });
    const b = jsonSchemaToGbnf({ type: "object", properties: { b: { type: "number" } }, required: ["b"] });
    expect(a).not.toBe(b);
    expect(a).toContain('"a"');
    expect(b).toContain('"b"');
  });

  it("grammarFromJsonSchema lowers an ARRAY schema and is DETERMINISTIC (same in → same GBNF)", () => {
    const schema: JsonSchema = { type: "array", items: { type: "string" } };
    const g1 = gbnfOf(grammarFromJsonSchema(schema));
    const g2 = gbnfOf(grammarFromJsonSchema(schema));
    expect(g1).toBe(g2); // pure + deterministic (Principle 3)
    // The array rule constrains items to the string grammar (a named arr-* rule referencing string).
    expect(g1).toMatch(/arr-\d+ ::= "\[" ws \( string/);
  });

  it("lowers a CONST schema to a single literal — the tightest possible constraint", () => {
    const gbnf = jsonSchemaToGbnf({ const: "exact" });
    expect(gbnf).toMatch(/^root ::= ws "\\"exact\\""$/m);
  });

  it("isJsonSchema guards the structural shape (and rejects an opaque validator/non-object)", () => {
    expect(isJsonSchema({ type: "object" })).toBe(true);
    expect(isJsonSchema({ enum: [1, 2] })).toBe(true);
    expect(isJsonSchema(fakeSchema)).toBe(false); // a ~standard validator is not a JSON-Schema
    expect(isJsonSchema(null)).toBe(false);
    expect(isJsonSchema("string")).toBe(false);
  });

  it("a Standard-Schema that EXPOSES a jsonSchema is lowered structurally (not the value fallback)", () => {
    // A validator that attaches its JSON-Schema under `jsonSchema` (a common convention) is lowered
    // to the structural grammar, proving core reads exposed structure without importing the validator.
    const structural = {
      ...fakeSchema,
      jsonSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    } as unknown as StandardSchema<unknown>;
    const gbnf = gbnfOf(grammarFromSchema(structural));
    expect(gbnf).toContain('"id"');
    expect(gbnf).not.toMatch(/^root ::= ws value$/m); // it lowered structurally, not the fallback
  });
});

// ---------------------------------------------------------------------------
// canEmbed — the optional-embedding capability guard. A provider WITHOUT
// embed is still a valid GroundingProvider; the guard must report that honestly.
// ---------------------------------------------------------------------------

describe("canEmbed capability guard", () => {
  const noEmbed: GroundingProvider = {
    async retrieve() {
      return [];
    },
  };
  const withEmbed: GroundingProvider = {
    async retrieve() {
      return [];
    },
    async embed(text: string) {
      return Array.from(text).map((c) => c.charCodeAt(0));
    },
  };

  it("returns false for an embed-less provider (still a valid GroundingProvider)", () => {
    expect(canEmbed(noEmbed)).toBe(false);
  });

  it("returns true and narrows to the embed surface when present", async () => {
    expect(canEmbed(withEmbed)).toBe(true);
    if (canEmbed(withEmbed)) {
      const v = await withEmbed.embed("ab"); // narrowed: embed is non-optional here
      expect(v).toEqual([97, 98]);
    }
  });
});

// ---------------------------------------------------------------------------
// StandardSchema async validate path (FR-013) — validate() normalises a
// possibly-async validator to a Promise; isSchemaSuccess discriminates. No
// validator library is imported; the schema's own validate is the only code run.
// ---------------------------------------------------------------------------

describe("StandardSchema async validate (FR-013)", () => {
  const asyncSchema: StandardSchema<{ ok: boolean }> = {
    "~standard": {
      version: 1,
      vendor: "fake-async",
      validate: async (value: unknown) => {
        await Promise.resolve();
        if (
          typeof value === "object" &&
          value !== null &&
          typeof (value as { ok?: unknown }).ok === "boolean"
        ) {
          return { value: value as { ok: boolean } };
        }
        return { issues: [{ message: "expected { ok: boolean }", path: ["ok"] }] };
      },
    },
  };

  it("awaits an async validator and reports success", async () => {
    const result = await validate(asyncSchema, { ok: true });
    expect(isSchemaSuccess(result)).toBe(true);
    if (isSchemaSuccess(result)) expect(result.value.ok).toBe(true);
  });

  it("awaits an async validator and surfaces issues (with a path) — never throws", async () => {
    const result = await validate(asyncSchema, { ok: "nope" });
    expect(isSchemaSuccess(result)).toBe(false);
    if (!isSchemaSuccess(result)) {
      expect(result.issues[0]!.message).toContain("expected");
      expect(result.issues[0]!.path).toEqual(["ok"]);
    }
  });
});

// ---------------------------------------------------------------------------
// datarepo URI / provenance edge branches (data-repo.ts) not covered elsewhere:
// version-less round-trip, an embedded "@" in the path, and the
// dataRepoProvenance branch that OMITS dataVersion when it is undefined.
// ---------------------------------------------------------------------------

describe("datarepo URI / provenance edge cases", () => {
  it("round-trips a version-less URI (datarepo:<path> with no @)", () => {
    const uri = dataRepoUri({ path: "jobs/ever.md" });
    expect(uri).toBe(`${DATA_REPO_URI_SCHEME}:jobs/ever.md`);
    expect(parseDataRepoUri(uri)).toEqual({ path: "jobs/ever.md" });
  });

  it("splits on the LAST @ so a path containing '@' keeps its @ in the path", () => {
    const back = parseDataRepoUri(`${DATA_REPO_URI_SCHEME}:a/@scope/pkg.md@v9`);
    expect(back).toEqual({ path: "a/@scope/pkg.md", dataVersion: "v9" });
  });

  it("parseDataRepoUri returns undefined for the wrong scheme", () => {
    expect(parseDataRepoUri("file:///etc/passwd")).toBeUndefined();
    expect(parseDataRepoUri("")).toBeUndefined();
  });

  it("dataRepoProvenance OMITS dataVersion when it is undefined (only uri present)", () => {
    const prov = dataRepoProvenance({ path: "a/b.md" });
    expect(prov.uri).toBe(`${DATA_REPO_URI_SCHEME}:a/b.md`);
    expect("dataVersion" in prov).toBe(false);
  });

  it("provenance composes into a SourceRef that stays Untrusted and method-free", () => {
    const ref = makeSourceRef({ id: "f1", ...dataRepoProvenance({ path: "a/b.md", dataVersion: "v1" }) });
    expect(ref.id).toBe("f1");
    expect(ref.uri).toBe(`${DATA_REPO_URI_SCHEME}:a/b.md@v1`);
    expect(ref.dataVersion).toBe("v1");
    const record = ref as unknown as Record<string, unknown>;
    for (const k of Object.keys(ref as object)) {
      expect(typeof record[k]).not.toBe("function");
    }
  });
});
