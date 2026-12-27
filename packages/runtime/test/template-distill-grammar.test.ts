/**
 * Tier-2 distillation REAL behaviour (re-audit #8): the template BODY extraction + the
 * constrained-decode GRAMMAR derivation are now real, not a binding-only counter.
 *
 * These tests assert REAL behaviour, not shape:
 *   - body extraction lifts a reusable structural SKELETON out of a recurring plan, blanking the
 *     per-request FACTS into typed SLOTS at their exact IR paths (technology-not-facts, P1);
 *   - grammar derivation bounds the fill to the kit — the allowed node types + prop keys + the
 *     schema-VERIFIED node shape + the typed slot productions (constrained decoding, P3);
 *   - distillWithGrammar attaches a real body + grammar, and templateFill BINDS them onto the
 *     AgentProvider call so the small-model fill is genuinely bounded (the agent RECEIVES them).
 *
 * Creds-free: the grammar is derived from the schema/body; the only model is the offline fake agent.
 */

import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  extractTemplateBody,
  deriveGrammar,
  isIrNode,
  distill,
  distillWithGrammar,
  templateFill,
  TemplateRegistry,
  intentShape,
  DEFAULT_RENDER_KIT_SCHEMA,
} from "../src/index.js";
import type {
  RenderPlan,
  TemplateBody,
  DistilledTemplate,
  AgentProvider,
  RenderRequest,
} from "../src/index.js";

const versions = { modelVersion: "m0", kitVersion: "k0" };

/** A realistic recurring job-listing plan: a Page with a heading + a list of two job cards. */
function jobsPlan(): RenderPlan {
  return {
    ir: {
      type: "Page",
      props: { title: "Robotics jobs", count: 2 },
      children: [
        { type: "Heading", props: { text: "Open roles", level: 1 }, children: [] },
        {
          type: "List",
          props: { ordered: false },
          children: [
            { type: "Card", props: { label: "Senior Rust Engineer", remote: true }, children: [] },
            { type: "Card", props: { label: "Robotics PM", remote: false }, children: [] },
          ],
        },
      ],
    },
    provenance: [{ uri: "datarepo:jobs/robotics.md", kind: "collection" }],
    links: [
      { toRoute: "/jobs/senior-rust", resolved: false },
      { toRoute: "/jobs/robotics-pm", resolved: false },
    ],
  };
}

const request: RenderRequest = {
  route: "/jobs",
  intent: { collection: "jobs", filters: { team: "robotics" }, locale: "en-US" },
  audience: "human-html",
  visitorClass: { locale: "en-US", role: "anon" },
  requester: "human",
  seed: 7,
};

// ---------------------------------------------------------------------------
// (a) Template BODY extraction — a REAL reusable skeleton, facts → slots.
// ---------------------------------------------------------------------------

describe("extractTemplateBody: lifts a reusable skeleton + typed slots (§8, P1)", () => {
  it("blanks every fact leaf to null in the skeleton (technology, not facts)", () => {
    const body = extractTemplateBody(jobsPlan());
    // The skeleton preserves the node-type TREE but carries no fact strings/numbers.
    const json = JSON.stringify(body.skeleton);
    expect(json).not.toContain("Robotics jobs");
    expect(json).not.toContain("Senior Rust Engineer");
    expect(json).not.toContain("Robotics PM");
    expect(json).not.toContain("Open roles");
    // Structural discriminators ARE kept — the layout is the reusable technology.
    expect(json).toContain('"Page"');
    expect(json).toContain('"Card"');
    // Every fact-bearing prop leaf was blanked to null (the slot placeholder).
    const skel = body.skeleton as { props: Record<string, unknown> };
    expect(skel.props.title).toBeNull();
    expect(skel.props.count).toBeNull();
  });

  it("records a typed SLOT at each varying leaf's exact IR path", () => {
    const body = extractTemplateBody(jobsPlan());
    const byPath = new Map(body.slots.map((s) => [s.path, s.kind]));
    // Top-level props.
    expect(byPath.get("props.title")).toBe("string");
    expect(byPath.get("props.count")).toBe("number");
    // First child (Heading) props.
    expect(byPath.get("children.0.props.text")).toBe("string");
    expect(byPath.get("children.0.props.level")).toBe("number");
    // Deeply-nested card props (children.1 = List → children.0/1 = Card).
    expect(byPath.get("children.1.children.0.props.label")).toBe("string");
    expect(byPath.get("children.1.children.0.props.remote")).toBe("boolean");
    expect(byPath.get("children.1.children.1.props.label")).toBe("string");
    // No slot was invented for a structural (`type`) discriminator.
    expect([...byPath.keys()].some((p) => p.endsWith(".type") || p === "type")).toBe(false);
  });

  it("collects the node-type vocabulary + the emitted link route skeleton", () => {
    const body = extractTemplateBody(jobsPlan());
    expect(body.nodeTypes).toEqual(["Card", "Heading", "List", "Page"]); // sorted, de-duped
    expect(body.linkRoutes).toEqual(["/jobs/robotics-pm", "/jobs/senior-rust"]); // sorted, de-duped
  });

  it("is deterministic + value-independent: two siblings of the SAME shape distill an identical body", () => {
    // The body is the reusable technology — different FACTS, same shape ⇒ byte-identical body.
    const a = extractTemplateBody(jobsPlan());
    const other = jobsPlan();
    (other.ir as { props: { title: string } }).props.title = "Design jobs";
    (other.ir as { children: { children: { props: { label: string } }[] }[] }).children[1]!.children[0]!.props.label =
      "Staff Designer";
    const b = extractTemplateBody(other);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it("throws when the plan IR is not a render-kit node (a template needs structure, FR-009)", () => {
    const bad: RenderPlan = { ir: "not-a-node", provenance: [], links: [] };
    expect(() => extractTemplateBody(bad)).toThrow(/not a render-kit node/i);
    expect(isIrNode("x")).toBe(false);
    expect(isIrNode({ type: "Page" })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// (b) GRAMMAR derivation — bound the fill to the kit (§8, P3).
// ---------------------------------------------------------------------------

describe("deriveGrammar: bounds the fill to the kit schema (constrained decoding, P3)", () => {
  it("derives the allowed node-type + prop-key vocabulary from the body", async () => {
    const body = extractTemplateBody(jobsPlan());
    const grammar = await deriveGrammar(body, DEFAULT_RENDER_KIT_SCHEMA);
    // The fill may only emit the kit vocabulary observed in the recurring plan.
    expect(grammar.allowedNodeTypes).toEqual(["Card", "Heading", "List", "Page"]);
    expect(grammar.allowedPropKeys).toEqual(
      ["count", "label", "level", "ordered", "remote", "text", "title"], // union, sorted
    );
    // The typed slot productions mirror the body's slots (the leaves the model fills).
    expect(grammar.slots).toEqual(body.slots);
    // The node shape is the kit invariant the schema enforces.
    expect(grammar.nodeShape).toEqual({ typeRequired: true, propsKind: "object", childrenKind: "array" });
  });

  it("is schema-BOUNDED against the default kit schema (it really probed the schema, not a flag)", async () => {
    const body = extractTemplateBody(jobsPlan());
    // The default schema enforces {type:string,...} — a type-less object is rejected — so the
    // grammar's structural bound is schema-VERIFIED.
    const bounded = await deriveGrammar(body, DEFAULT_RENDER_KIT_SCHEMA);
    expect(bounded.schemaBounded).toBe(true);

    // A schema that does NOT enforce the node invariant (accepts a type-less object) is detected as
    // NOT node-bounding — the probe is behavioural, not a hard-coded true.
    const permissive = z.any();
    const notBounded = await deriveGrammar(body, permissive);
    expect(notBounded.schemaBounded).toBe(false);

    // No schema at all ⇒ body-only bound (still bounds the vocabulary, but unverified structurally).
    const noSchema = await deriveGrammar(body);
    expect(noSchema.schemaBounded).toBe(false);
    expect(noSchema.allowedNodeTypes).toEqual(body.nodeTypes); // still bounded to the body
  });
});

// ---------------------------------------------------------------------------
// distillWithGrammar — the full 1→2 distill attaches a real body + grammar.
// ---------------------------------------------------------------------------

describe("distillWithGrammar: distill attaches a REAL body + grammar (not just a binding)", () => {
  it("registers a template carrying the extracted body and the kit-bounded grammar", async () => {
    const registry = new TemplateRegistry();
    const shape = intentShape("/jobs", ["team"]);
    const tpl = await distillWithGrammar(shape, versions, registry, jobsPlan(), DEFAULT_RENDER_KIT_SCHEMA);

    expect(tpl.intentShape).toBe(shape);
    // A REAL body — not undefined, with the slots + node types.
    expect(tpl.body).toBeDefined();
    expect(tpl.body!.slots.length).toBeGreaterThan(0);
    expect(tpl.body!.nodeTypes).toContain("Page");
    // A REAL grammar, schema-bounded.
    expect(tpl.grammar).toBeDefined();
    expect(tpl.grammar!.schemaBounded).toBe(true);
    expect(tpl.grammar!.allowedNodeTypes).toEqual(tpl.body!.nodeTypes);
    // The selector picks it (the registry was written) and the body rides along.
    const fit = registry.fit(shape, versions.modelVersion, versions.kitVersion);
    expect(fit).toBe(tpl);
    expect(fit!.body).toBeDefined();
  });

  it("the binding-only distill still works AND can carry a body from a sample plan (additive)", () => {
    const registry = new TemplateRegistry();
    const shape = intentShape("/jobs", ["team"]);
    // Prior 3-arg call: a binding, no body (back-compat).
    const bindingOnly = distill(shape, versions, registry);
    expect(bindingOnly.body).toBeUndefined();
    expect(bindingOnly.grammar).toBeUndefined();
    // 4-arg call with a sample plan: a real body, synchronously (no grammar without the async probe).
    const withBody = distill(shape, versions, registry, { samplePlan: jobsPlan() });
    expect(withBody.body).toBeDefined();
    expect(withBody.body!.nodeTypes).toContain("Card");
  });
});

// ---------------------------------------------------------------------------
// templateFill — BINDS the distilled body + grammar onto the AgentProvider call.
// ---------------------------------------------------------------------------

describe("templateFill: binds the body + grammar onto the model call (the fill is bounded, P3)", () => {
  /** An agent that captures the providerOptions it was called with, then yields a canned plan. */
  function capturingAgent(captured: { opts?: Record<string, unknown> }): AgentProvider {
    const out = jobsPlan();
    return {
      async generate() {
        return out as unknown as never;
      },
      async *stream(_req: unknown, opts?: { providerOptions?: Record<string, unknown> }) {
        captured.opts = opts?.providerOptions;
        yield out as unknown as never;
      },
    };
  }

  it("passes the distilled body + the derived grammar to the AgentProvider (not just the id)", async () => {
    const registry = new TemplateRegistry();
    const shape = intentShape("/jobs", ["team"]);
    const tpl = await distillWithGrammar(shape, versions, registry, jobsPlan(), DEFAULT_RENDER_KIT_SCHEMA);

    const captured: { opts?: Record<string, unknown> } = {};
    const result = await templateFill(capturingAgent(captured), request, tpl, { seed: 7 });

    expect(result.templateId).toBe(tpl.id);
    // The fill BOUND the template binding…
    expect(captured.opts).toMatchObject({ templateId: tpl.id, intentShape: shape });
    // …AND the real body + grammar (the constrained-decode binding — was: only providerOptions id).
    const body = captured.opts!.templateBody as TemplateBody;
    expect(body).toBeDefined();
    expect(body.nodeTypes).toContain("Page");
    const grammar = captured.opts!.grammar as DistilledTemplate["grammar"];
    expect(grammar).toBeDefined();
    expect(grammar!.schemaBounded).toBe(true);
    expect(grammar!.allowedNodeTypes).toEqual(body.nodeTypes);
  });

  it("derives + binds a grammar from a kit schema when the template carries only a body", async () => {
    // A body-only template (e.g. from the synchronous distill path) + a kit schema at fill time ⇒
    // templateFill derives the grammar itself, so the fill is STILL bounded to the kit.
    const registry = new TemplateRegistry();
    const shape = intentShape("/jobs", ["team"]);
    const tpl = distill(shape, versions, registry, { samplePlan: jobsPlan() });
    expect(tpl.grammar).toBeUndefined(); // no grammar yet

    const captured: { opts?: Record<string, unknown> } = {};
    await templateFill(capturingAgent(captured), request, tpl, { seed: 7 }, {
      kitSchema: DEFAULT_RENDER_KIT_SCHEMA,
    });
    const grammar = captured.opts!.grammar as DistilledTemplate["grammar"];
    expect(grammar).toBeDefined();
    expect(grammar!.schemaBounded).toBe(true);
  });

  it("a binding-only template (no body) still fills — additive, prior behaviour preserved", async () => {
    const registry = new TemplateRegistry();
    const shape = intentShape("/jobs", ["team"]);
    const tpl = distill(shape, versions, registry); // no body, no grammar
    const captured: { opts?: Record<string, unknown> } = {};
    const result = await templateFill(capturingAgent(captured), request, tpl, { seed: 7 });
    expect(result.templateId).toBe(tpl.id);
    // Only the binding rode along — no body/grammar keys (unchanged for binding-only templates).
    expect(captured.opts).toEqual({ templateId: tpl.id, intentShape: shape });
  });
});
