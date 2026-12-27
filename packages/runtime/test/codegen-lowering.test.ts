/**
 * The REAL Tier-3 codegen LOWERING: a deterministic IR→TSX codegen (029-self-healing-codegen, §9.3 /
 * §004-render-ir / §58). Re-audit #1/#2 — `codegenSourceFor` no longer serializes the IR to JSON and the
 * heal loop no longer relies on a synthetic `__forceHeal`/`BAD_PLAN_MARKER` failure.
 *
 * Asserts REAL behavior end-to-end through the REAL default seams (no mocks, no model, creds-free):
 *  - a well-formed plan lowers to GENUINE `react/jsx-runtime` component source that the default
 *    transpile seam compiles to CJS, the §58 gate clears, and the bounded sandbox loads;
 *  - the catalog vocabulary lowers to the SAME semantic elements the kit HTML renderer uses
 *    (Hero→<header>/<h1>, List→<ul>/<li>, Card→<article>/<h3>, Link→<a href>);
 *  - the lowering is DETERMINISTIC (byte-identical for a fixed plan; sorted prop keys);
 *  - a MALFORMED plan makes `codegenSourceFor` emit source that GENUINELY fails the transpile stage
 *    (a real diagnostic), NOT a synthetic marker — and that genuinely-failing source drives a REAL heal
 *    RE-RUN through the bounded controller (re-prompt → regenerate → recover), with the failing attempt
 *    classified `transpile:*` (a real compile failure, not `validate:banned-pattern` from the old probe).
 */

import { describe, it, expect } from "vitest";
import {
  lowerPlanToTsx,
  CodegenLoweringError,
  codegenSourceFor,
  compileToCjs,
  defaultTranspile,
  defaultPolicyGate,
  defaultSandbox,
  createDefaultHealDeps,
  createHealController,
  synthesizeWithHeal,
  DEFAULT_HEAL_PROFILE,
  DEFAULT_ESCALATION,
} from "../src/index.js";
import { makeOutput, type Output } from "@ever-zero/core";
import type {
  RenderPlan,
  HealContext,
  HealEvent,
  RequestBudgetHandle,
  SafetyProfileRef,
  Tier3Intent,
  AgentProvider,
  RenderRequest,
} from "../src/index.js";

const STRICT: SafetyProfileRef = { name: "strict" };

function plan(ir: unknown): RenderPlan {
  return { ir, provenance: [{ uri: "datarepo:facts/a.md", kind: "collection" }], links: [] };
}

// ---------------------------------------------------------------------------
// A · the lowering produces GENUINE compilable component source
// ---------------------------------------------------------------------------

describe("IR→TSX lowering · genuine component source (not a JSON serialization)", () => {
  it("lowers a well-formed plan to a react/jsx-runtime component module (real code)", () => {
    const src = lowerPlanToTsx({ type: "Page", props: { label: "Home" }, children: [] });
    // It is REAL component source: it imports the jsx factory + exports a function component — NOT a
    // `export const Component = { ...JSON... }` serialization of the IR (the old paper artifact).
    expect(src).toContain('import { jsx');
    expect(src).toContain('from "react/jsx-runtime"');
    expect(src).toContain("export const Component = () =>");
    expect(src).toContain("export default Component;");
    expect(src).not.toMatch(/export const Component = \{/); // not a JSON object literal
  });

  it("compiles to CJS, clears the §58 gate, and loads in the bounded sandbox (end-to-end, real seams)", async () => {
    const src = lowerPlanToTsx({
      type: "Hero",
      props: { title: "Welcome", subtitle: "join us" },
      children: [{ type: "Card", props: { heading: "Role" }, children: [] }],
    });
    const compiled = compileToCjs(src);
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      // The JSX was actually lowered (CJS exports, no raw TSX) — a real transpile, not identity.
      expect(compiled.code).toContain("exports");
      const gate = await defaultPolicyGate().gate(compiled.code, STRICT);
      expect(gate.ok).toBe(true);
      const load = await defaultSandbox().load(compiled.code);
      expect(load.ok).toBe(true);
    }
  });

  it("maps the catalog vocabulary to the SAME semantic elements the kit HTML renderer uses", () => {
    const src = lowerPlanToTsx({
      type: "Hero",
      props: { title: "T" },
      children: [
        {
          type: "List",
          props: {},
          children: [
            { type: "Card", props: { heading: "C" }, children: [] },
            { type: "Link", props: { label: "Apply", href: "/apply" }, children: [] },
          ],
        },
      ],
    });
    expect(src).toContain('jsx("h1"'); // Hero lifts its title into an <h1>
    expect(src).toMatch(/jsxs?\("header"/); // ...inside a <header> (jsxs: it has >1 child)
    expect(src).toContain('"ul"'); // List → <ul>
    expect(src).toContain('"li"'); // ...with each child in an <li>
    expect(src).toContain('jsx("h3"'); // Card → <article> with an <h3> heading
    expect(src).toContain('"article"');
    expect(src).toContain('"a"'); // Link → <a> ...
    expect(src).toContain('href: "/apply"'); // ...with a real href attribute
  });

  it("exposes scalar props as inert data-prop-* attributes (the HTML renderer's carriage)", () => {
    const src = lowerPlanToTsx({
      type: "Section",
      props: { active: true, count: 3, label: "Jobs" },
      children: [],
    });
    expect(src).toContain('"data-prop-active": true');
    expect(src).toContain('"data-prop-count": 3');
    // `label` is BOTH a data-prop and the recognized heading text (Section → <h2>).
    expect(src).toContain('jsx("h2"');
  });

  it("is DETERMINISTIC: a fixed plan lowers to byte-identical source, with sorted prop keys (NFR-001)", () => {
    const ir = { type: "Card", props: { zeta: "z", alpha: "a", heading: "H" }, children: [] };
    const a = lowerPlanToTsx(ir);
    const b = lowerPlanToTsx(structuredClone(ir));
    expect(a).toBe(b);
    // sorted: alpha before heading before zeta in the data-prop carriage.
    expect(a.indexOf("data-prop-alpha")).toBeLessThan(a.indexOf("data-prop-heading"));
    expect(a.indexOf("data-prop-heading")).toBeLessThan(a.indexOf("data-prop-zeta"));
  });

  it("an UNKNOWN component lowers to the generic <section> carriage (never breaks codegen)", () => {
    const src = lowerPlanToTsx({ type: "TotallyCustomThing", props: { label: "x" }, children: [] });
    expect(src).toContain('"section"'); // generic fallback, exactly like the HTML renderer
    const compiled = compileToCjs(src);
    expect(compiled.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// B · a MALFORMED plan genuinely fails (no synthetic marker)
// ---------------------------------------------------------------------------

describe("IR→TSX lowering · a malformed plan yields source that GENUINELY fails (real, not a probe)", () => {
  it("throws a typed CodegenLoweringError for a primitive IR", () => {
    expect(() => lowerPlanToTsx("i-am-not-a-node")).toThrow(CodegenLoweringError);
    expect(() => lowerPlanToTsx(42)).toThrow(CodegenLoweringError);
    expect(() => lowerPlanToTsx(null)).toThrow(CodegenLoweringError);
  });

  it("throws for a node with a missing / non-string / empty `type`", () => {
    expect(() => lowerPlanToTsx({ props: {} })).toThrow(CodegenLoweringError);
    expect(() => lowerPlanToTsx({ type: 7, props: {} })).toThrow(CodegenLoweringError);
    expect(() => lowerPlanToTsx({ type: "", props: {} })).toThrow(CodegenLoweringError);
  });

  it("throws for a non-scalar prop value the codegen cannot lower to an attribute", () => {
    expect(() =>
      lowerPlanToTsx({ type: "Page", props: { nested: { deep: true } }, children: [] }),
    ).toThrow(CodegenLoweringError);
  });

  it("codegenSourceFor emits source that REALLY fails the transpile stage (a real diagnostic, NOT a marker)", async () => {
    const src = codegenSourceFor(plan("not-a-render-kit-node"));
    // It is NOT the old serialization, and it does NOT carry a synthetic marker — it carries the real
    // lowering reason in a comment above source that genuinely cannot transpile.
    expect(src).toContain("codegen lowering failed:");
    expect(src).not.toContain("__EVER_BAD_PLAN__");
    const result = await defaultTranspile().transpile(src);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.stage).toBe("transpile"); // a REAL compile failure (not validate-marker)
      expect(result.error.message.length).toBeGreaterThan(0);
    }
  });

  it("ignores the legacy `__forceHeal` prop — a plan carrying it now lowers + compiles CLEANLY", async () => {
    // The old synthetic probe is inert: a structurally-fine plan that merely carries __forceHeal lowers
    // to valid source (it is just another scalar prop), proving the heal no longer hinges on the probe.
    const src = codegenSourceFor(plan({ type: "Page", props: { label: "x", __forceHeal: true }, children: [] }));
    expect(src).not.toContain("codegen lowering failed");
    const result = await defaultTranspile().transpile(src);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const gate = await defaultPolicyGate().gate(result.js, STRICT);
      expect(gate.ok).toBe(true); // it clears the gate — no marker, no forced failure
    }
  });
});

// ---------------------------------------------------------------------------
// C · the genuinely-failing source drives a REAL heal RE-RUN (not the probe)
// ---------------------------------------------------------------------------

function fakeRequest(): RenderRequest {
  return {
    route: "/jobs",
    audience: "human-html",
    intent: { route: "/jobs", filters: {} },
    seed: 7,
  } as unknown as RenderRequest;
}

function looseBudget(): RequestBudgetHandle {
  return { wouldExceed: () => false, remainingMs: () => 10_000, remainingCost: () => 1 };
}

function ctx(maxAttempts = 3): HealContext {
  return {
    budget: { maxAttempts, requestBudget: looseBudget() },
    policy: DEFAULT_ESCALATION,
    profile: DEFAULT_HEAL_PROFILE,
    seed: "seed-1",
    routeId: "/jobs",
  };
}

const INTENT: Tier3Intent = { id: "/jobs" };

/** An Agent whose `generate` (the regenerate path) returns a CLEAN plan — the honest recovery edge. */
function recoveringAgent(cleanIr: unknown): AgentProvider {
  return {
    async generate(): Promise<Output> {
      return makeOutput({ plan: cleanIr as never, schema: {} as never });
    },
    async *stream() {
      /* unused on the regenerate path */
    },
  } as unknown as AgentProvider;
}

describe("the lowered source drives a REAL heal RE-RUN (§9.3) — a malformed first pass, not a marker", () => {
  it("the un-lowerable first source FAILS transpile, the loop re-prompts, regenerates, and HEALS", async () => {
    // First source: the REAL codegen lowering of an un-lowerable plan (a non-scalar prop) → genuinely
    // fails transpile. The recovering agent regenerates a CLEAN plan → attempt 2 lowers to valid code.
    const firstSource = codegenSourceFor(
      plan({ type: "Page", props: { broken: { nested: true } }, children: [] }),
    );
    const events: HealEvent[] = [];
    const deps = createDefaultHealDeps(
      recoveringAgent({ type: "Page", props: { label: "ok" }, children: [] }),
      fakeRequest(),
      firstSource,
      { emit: (e) => events.push(e) },
    );
    const controller = createHealController(deps);
    const outcome = await synthesizeWithHeal(controller, INTENT, ctx());

    expect(outcome.kind).toBe("healed");
    if (outcome.kind === "healed") expect(outcome.attempts).toBeGreaterThanOrEqual(2);

    // The first failing attempt was a REAL transpile rejection (NOT the old validate:banned-pattern
    // marker, NOT a blind resample) — the genuine diagnostic the loop re-prompted with (FR-002).
    const failed = events.find((e) => e.kind === "attempt" && e.stage === "transpile");
    expect(failed).toBeDefined();
    expect(failed?.errorClass).toMatch(/^transpile:/);
  });

  it("an IRRECOVERABLE malformed plan exhausts N then falls back to a safe template — never broken code", async () => {
    // The agent keeps regenerating an un-lowerable plan, so every attempt fails transpile for real → the
    // bounded loop exhausts N and falls back to a valid-by-construction template (FR-007), never serving
    // the broken source.
    const firstSource = codegenSourceFor(
      plan({ type: "Page", props: { broken: { nested: true } }, children: [] }),
    );
    const deps = createDefaultHealDeps(
      recoveringAgent({ type: "Page", props: { stillBroken: { nested: true } }, children: [] }),
      fakeRequest(),
      firstSource,
    );
    const controller = createHealController(deps);
    const outcome = await synthesizeWithHeal(controller, INTENT, ctx(2));
    expect(outcome.kind).toBe("fallback");
    if (outcome.kind === "fallback") {
      expect(outcome.fallback.kind).toBe("tier-2-template");
      expect(outcome.attempts).toBe(2);
    }
  });
});
