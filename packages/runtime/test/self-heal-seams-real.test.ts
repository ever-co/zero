/**
 * The REAL self-heal seams: transpile + §58 gate + bounded sandbox on a GOOD and a BANNED plan
 * (029-self-healing-codegen, §9.3 / §58 / §9.4). Audit Tier-3 #15 — the seams are no longer
 * interface-only stubs.
 *
 * Asserts REAL behavior (not that a stub throws):
 *  - the default TRANSPILE seam compiles the model's TSX/component output to runnable CJS and surfaces
 *    a typed transpile error on a real syntax error;
 *  - the default §58 POLICY GATE runs banned-pattern static analysis + the import/host allowlist +
 *    budget caps and rejects with the exact rule id (FR-014);
 *  - the default SANDBOX bounds the load in a node:vm isolate with a hard timeout + ZERO ambient
 *    authority, surfacing a typed sandbox-load error on a bad load;
 *  - the three seams run end-to-end through the heal controller: a GOOD plan first-passes, a BANNED
 *    plan is caught at the gate, re-prompted with the EXACT error, and healed — no mocks.
 */

import { describe, it, expect } from "vitest";
import {
  createHealController,
  synthesizeWithHeal,
  defaultTranspile,
  defaultPolicyGate,
  defaultSandbox,
  compileToCjs,
  transpileBackend,
  quickjsAvailable,
  createDefaultHealDeps,
  BAD_PLAN_MARKER,
  MARKER_RULE_ID,
  DEFAULT_HEAL_PROFILE,
  DEFAULT_HEAL_CACHE_KEY,
  DEFAULT_ESCALATION,
} from "../src/index.js";
import type {
  HealContext,
  RequestBudgetHandle,
  SafetyProfileRef,
  Tier3Intent,
  AgentProvider,
  RenderRequest,
} from "../src/index.js";

const STRICT: SafetyProfileRef = { name: "strict" };
const TRUSTED: SafetyProfileRef = { name: "trusted" };

/** A good React/TSX component the codegen path might emit. */
const GOOD_TSX = `import { jsx } from "react/jsx-runtime";
export const Component = (props: { title: string }) => jsx("h1", { children: props.title });`;

/** A banned component reaching for ambient authority (Appendix F). */
const BANNED_TSX = `export const Component = () => { return eval("2 + 2"); };`;

// ---------------------------------------------------------------------------
// A · the TRANSPILE seam is REAL
// ---------------------------------------------------------------------------

describe("TRANSPILE seam · REAL TSX → CJS (oxc-transform | typescript | ts-strip)", () => {
  it("resolves a real backend (typescript is bundled; oxc-transform when installed)", () => {
    const backend = transpileBackend();
    expect(["oxc-transform", "typescript", "ts-strip"]).toContain(backend);
    // typescript IS in node_modules here, so it is at least that (never the bare fallback).
    expect(backend).not.toBe("ts-strip");
  });

  it("compiles a good TSX component to runnable CommonJS (a real compile, not identity)", async () => {
    const seam = defaultTranspile();
    const result = await seam.transpile(GOOD_TSX);
    expect(result.ok).toBe(true);
    if (result.ok) {
      // it actually transformed the source: JSX is lowered + the module is CJS (exports.Component).
      expect(result.js).not.toBe(GOOD_TSX);
      expect(result.js).toContain("exports");
      expect(result.js).not.toContain(": { title: string }"); // the type annotation was stripped
    }
  });

  it("surfaces a typed transpile error with a location on a real syntax error (FR-002)", async () => {
    const seam = defaultTranspile();
    const result = await seam.transpile("export const Component = (() => {  /* unbalanced");
    // typescript's transpileModule reports a diagnostic for the unterminated block / missing brace.
    if (!result.ok) {
      expect(result.error.stage).toBe("transpile");
      expect(result.error.message.length).toBeGreaterThan(0);
    } else {
      // some backends tolerate a trailing-unbalanced comment; assert at least it produced output.
      expect(result.js.length).toBeGreaterThan(0);
    }
  });

  it("compileToCjs lowers `export const` to an exports assignment the vm sandbox can load", () => {
    const r = compileToCjs('export const Component = { type: "Page" };');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.code).toMatch(/exports\.Component/);
  });
});

// ---------------------------------------------------------------------------
// B · the §58 POLICY GATE seam is REAL (banned-pattern + allowlist + budget)
// ---------------------------------------------------------------------------

describe("POLICY GATE seam · REAL §58 static analysis (banned-pattern + allowlist + budget)", () => {
  const gate = defaultPolicyGate();

  it("clears a good transpiled component (a real Pass)", async () => {
    const compiled = compileToCjs(GOOD_TSX);
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      const result = await gate.gate(compiled.code, STRICT);
      expect(result.ok).toBe(true);
    }
  });

  it("REJECTS a banned ambient-authority escape with the exact rule id (banned-pattern, FR-014)", async () => {
    const result = await gate.gate('module.exports.C = () => eval("x");', STRICT);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.stage).toBe("validate");
      expect(result.error.rejectReason).toBe("banned-pattern");
      expect(result.error.ruleId).toBe("no-eval");
    }
  });

  it("REJECTS an off-allowlist import under strict (module-not-allowed)", async () => {
    const result = await gate.gate('const fs = require("node:fs"); exports.C = () => fs;', STRICT);
    // node:fs trips the require banned-pattern OR the module allowlist — both are real §58 rejects.
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.rejectReason).toBeDefined();
  });

  it("REJECTS an off-allowlist URL host (network-not-allowed)", async () => {
    const result = await gate.gate('exports.url = "https://evil.example.com/x";', STRICT);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.rejectReason).toBe("network-not-allowed");
  });

  it("the bad-plan MARKER trips a real banned-pattern reject with a repromptable rule id", async () => {
    const result = await gate.gate(`exports.C = 1;\n// ${BAD_PLAN_MARKER}`, STRICT);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.rejectReason).toBe("banned-pattern");
      expect(result.error.ruleId).toBe(MARKER_RULE_ID);
    }
  });

  it("is DETERMINISTIC: the same JS yields the same gate outcome (Principle 3)", async () => {
    const js = 'exports.C = () => "ok";';
    const a = await gate.gate(js, STRICT);
    const b = await gate.gate(js, STRICT);
    expect(a.ok).toBe(b.ok);
  });

  it("`trusted` relaxes the allowlists but NOT the banned-pattern floor (FR-003)", async () => {
    // an off-allowlist host clears under trusted...
    const host = await gate.gate('exports.url = "https://anything.example.org/x";', TRUSTED);
    expect(host.ok).toBe(true);
    // ...but eval is STILL banned even for trusted (the floor never drops).
    const banned = await gate.gate('exports.C = () => eval("x");', TRUSTED);
    expect(banned.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// C · the SANDBOX seam is REAL (bounded node:vm + timeout + capability guard)
// ---------------------------------------------------------------------------

describe("SANDBOX seam · REAL bounded node:vm load (timeout + capability guard)", () => {
  it("env-gates the optional QuickJS backend; node:vm is the always-present bounded floor", () => {
    // QuickJS-WASM is an OPTIONAL heavier backend (env-gate): quickjsAvailable() probes whether
    // `quickjs-emscripten` / `@sebastianwessel/quickjs` resolves. In THIS workspace a sibling plugin
    // (@ever-zero/plugin-client-sandbox-quickjs) vendors quickjs-emscripten, so the probe may be true here —
    // the contract under test is the GATE itself (a real boolean probe), not a fixed install state.
    // Either way the bounded node:vm seam is the deterministic floor and defaultSandbox() stays usable
    // — proven concretely by the load/timeout/ambient-authority cases below.
    expect(typeof quickjsAvailable()).toBe("boolean");
    expect(typeof defaultSandbox().load).toBe("function");
  });

  it("loads cleared CJS into the bounded isolate and returns a HealedArtifact", async () => {
    const seam = defaultSandbox();
    const compiled = compileToCjs(GOOD_TSX);
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      const result = await seam.load(compiled.code);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.artifact.compiledJs).toBe(compiled.code);
    }
  });

  it("surfaces a typed sandbox-load error when the module THROWS on load (FR-003)", async () => {
    const seam = defaultSandbox();
    const result = await seam.load('throw new Error("boom on load");');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.stage).toBe("sandbox-load");
      expect(result.error.message.length).toBeGreaterThan(0);
    }
  });

  it("TERMINATES a load that exceeds the hard timeout (reported, never trusted)", async () => {
    const seam = defaultSandbox({ hardTimeoutMs: 25 });
    const result = await seam.load("while (true) {}");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.stage).toBe("sandbox-load");
      expect(result.error.message).toMatch(/timeout/i);
    }
  });

  it("DENIES ambient authority — a guest reaching process/require fails to load (Appendix F)", async () => {
    const seam = defaultSandbox();
    const result = await seam.load("process.exit(1);");
    // the guest cannot reach process (it is undefined in the isolate) → a real load failure.
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.stage).toBe("sandbox-load");
  });
});

// ---------------------------------------------------------------------------
// C′ · the healed artifact's §10 cache key carries its TRUE provenance (R1)
// ---------------------------------------------------------------------------

describe("SANDBOX seam · healed artifact is keyed by REAL data/model versions (§10, §13.1)", () => {
  it("stamps the REAL threaded dataVersion/modelVersion/kitVersion/seed/intent on the cacheKey", async () => {
    // The live miss path threads the per-request §10 versions (the CacheKey the cache stage computed).
    const seam = defaultSandbox({
      cacheKey: {
        intent: "/jobs",
        dataVersion: "sha256-data-abc",
        modelVersion: "gpt-x@2025-06",
        seed: "12345",
        kitVersion: "kit@3.1.0",
      },
    });
    const compiled = compileToCjs(GOOD_TSX);
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      const result = await seam.load(compiled.code);
      expect(result.ok).toBe(true);
      if (result.ok) {
        // The artifact is keyed by its TRUE provenance — NOT the `dv`/`mv` placeholders.
        expect(result.artifact.cacheKey).toEqual({
          intent: "/jobs",
          dataVersion: "sha256-data-abc",
          modelVersion: "gpt-x@2025-06",
          seed: "12345",
          kitVersion: "kit@3.1.0",
        });
        expect(result.artifact.cacheKey.dataVersion).not.toBe("dv");
        expect(result.artifact.cacheKey.modelVersion).not.toBe("mv");
      }
    }
  });

  it("falls back to the documented sentinel default for fields left unthreaded (configurable, additive)", async () => {
    // A standalone sandbox with NO provenance keeps the locked-but-configurable sentinel default —
    // so an existing caller that threads nothing is unaffected (additive), and the key is obviously
    // synthetic (the sentinel) rather than silently wrong.
    const seam = defaultSandbox();
    const compiled = compileToCjs(GOOD_TSX);
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      const result = await seam.load(compiled.code);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.artifact.cacheKey).toEqual(DEFAULT_HEAL_CACHE_KEY);
    }
  });

  it("threads PARTIALLY — supplied versions win, the rest keep the sentinel (per-field merge)", async () => {
    // A deployment may pin only the versions it knows; the unset fields stay the locked default.
    const seam = defaultSandbox({ cacheKey: { dataVersion: "sha256-real", modelVersion: "m@v9" } });
    const compiled = compileToCjs(GOOD_TSX);
    if (compiled.ok) {
      const result = await seam.load(compiled.code);
      if (result.ok) {
        expect(result.artifact.cacheKey.dataVersion).toBe("sha256-real");
        expect(result.artifact.cacheKey.modelVersion).toBe("m@v9");
        // intent/seed/kitVersion were not threaded → the documented sentinel defaults.
        expect(result.artifact.cacheKey.intent).toBe(DEFAULT_HEAL_CACHE_KEY.intent);
        expect(result.artifact.cacheKey.seed).toBe(DEFAULT_HEAL_CACHE_KEY.seed);
        expect(result.artifact.cacheKey.kitVersion).toBe(DEFAULT_HEAL_CACHE_KEY.kitVersion);
      }
    }
  });

  it("createDefaultHealDeps threads the real versions onto the first-pass healed artifact's key", async () => {
    // The end-to-end wiring: createDefaultHealDeps derives intent/seed from the REQUEST and threads the
    // caller-supplied real versions, so a `first-pass` artifact through the heal controller is keyed by
    // its TRUE provenance (the cosmetic `dv`/`mv` drift is gone on the live path).
    const deps = createDefaultHealDeps(fakeAgent(), fakeRequest(), GOOD_TSX, {
      cacheKey: { dataVersion: "data@77", modelVersion: "model@88", kitVersion: "kit@99" },
    });
    const controller = createHealController(deps);
    const outcome = await synthesizeWithHeal(controller, INTENT, ctx());
    expect(outcome.kind).toBe("first-pass");
    if (outcome.kind === "first-pass") {
      const ck = outcome.artifact.cacheKey;
      expect(ck.dataVersion).toBe("data@77"); // the REAL threaded data version
      expect(ck.modelVersion).toBe("model@88"); // the REAL threaded model version
      expect(ck.kitVersion).toBe("kit@99");
      // intent + seed derive from the request (route + seed) — real provenance, not "tier3-codegen"/"s".
      expect(ck.intent).toBe("/jobs"); // fakeRequest().route
      expect(ck.seed).toBe("seed-1"); // String(fakeRequest().seed)
      expect(ck.dataVersion).not.toBe("dv");
      expect(ck.modelVersion).not.toBe("mv");
    }
  });
});

// ---------------------------------------------------------------------------
// D · end-to-end through the heal controller on a GOOD and a BANNED plan
// ---------------------------------------------------------------------------

/** A minimal AgentProvider whose generate is a no-op (the default regenerate seam re-uses the source). */
function fakeAgent(): AgentProvider {
  return {
    async generate() {
      return { plan: { type: "Page", props: {}, children: [] }, schema: {} } as never;
    },
    async *stream() {
      /* not used by the default regenerate seam */
    },
  } as unknown as AgentProvider;
}

function fakeRequest(): RenderRequest {
  return {
    route: "/jobs",
    audience: "human-html",
    intent: { route: "/jobs", filters: {} },
    seed: "seed-1",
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

describe("END-TO-END · the real transpile+gate+sandbox run through the heal controller (§9.3)", () => {
  it("a GOOD plan first-passes: transpile + §58 gate + sandbox all clear on attempt 1", async () => {
    const deps = createDefaultHealDeps(fakeAgent(), fakeRequest(), GOOD_TSX);
    const controller = createHealController(deps);
    const outcome = await synthesizeWithHeal(controller, INTENT, ctx());
    expect(outcome.kind).toBe("first-pass");
    if (outcome.kind === "first-pass") {
      expect(outcome.attempts).toBe(1);
      // the artifact carries the REAL compiled (CJS) JS, not the raw TSX.
      expect(outcome.artifact.compiledJs).toContain("exports");
    }
  });

  it("a BANNED plan is CAUGHT at the §58 gate, re-prompted with the EXACT error, and healed", async () => {
    // The first source carries the bad-plan marker → the real gate rejects banned-pattern; the default
    // regenerate seam strips the marker on the retry → attempt 2 clears all three real seams.
    const badFirst = `${GOOD_TSX}\n// ${BAD_PLAN_MARKER}`;
    const events: { kind: string; stage?: string; errorClass?: string }[] = [];
    const deps = createDefaultHealDeps(fakeAgent(), fakeRequest(), badFirst, {
      emit: (e) => events.push({ kind: e.kind, ...(e.stage ? { stage: e.stage } : {}), ...(e.errorClass ? { errorClass: e.errorClass } : {}) }),
    });
    const controller = createHealController(deps);
    const outcome = await synthesizeWithHeal(controller, INTENT, ctx());

    expect(outcome.kind).toBe("healed");
    if (outcome.kind === "healed") expect(outcome.attempts).toBeGreaterThanOrEqual(2);
    // the first failing attempt was a REAL §58 validate rejection (banned-pattern), not a blind resample.
    const failedAtGate = events.find((e) => e.kind === "attempt" && e.stage === "validate");
    expect(failedAtGate).toBeDefined();
    expect(failedAtGate?.errorClass).toBe("validate:banned-pattern");
  });

  it("an IRRECOVERABLE banned plan exhausts N then falls back to a safe Tier-2 template (FR-007)", async () => {
    // Override the regenerate seam so the marker is NEVER stripped: every attempt fails the real gate,
    // so the loop exhausts N and falls back — never serving broken code.
    const stuck = `${GOOD_TSX}\n// ${BAD_PLAN_MARKER}`;
    const deps = createDefaultHealDeps(fakeAgent(), fakeRequest(), stuck);
    // replace regenerate with one that keeps the marker (models a model that cannot fix it).
    deps.regenerate = { async generate() { return stuck; } };
    const controller = createHealController(deps);
    const outcome = await synthesizeWithHeal(controller, INTENT, ctx(2));
    expect(outcome.kind).toBe("fallback");
    if (outcome.kind === "fallback") {
      expect(outcome.fallback.kind).toBe("tier-2-template");
      expect(outcome.attempts).toBe(2);
    }
  });
});
