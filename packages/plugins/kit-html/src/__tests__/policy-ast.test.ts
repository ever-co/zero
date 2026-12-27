/**
 * AST-based §58 policy-gate banned-pattern analyzer (016, FR-004) — the M2 precision upgrade.
 *
 * Proves the four properties the spec-016 §58 upgrade promises, additively, without regressing the
 * existing source-level scanner:
 *   (a) the AST analyzer ALLOWS safe code the token scanner could wrongly flag — a component whose
 *       text/comment/data-string CONTAINS the word "eval" (etc.) is no longer a false positive;
 *   (b) the AST analyzer REJECTS a real `eval(...)` / `new Function(...)` / disallowed dynamic
 *       `import(...)` / banned member access that MUST be caught — at the syntax-node level, including
 *       obfuscations a line regex can miss (call split across lines, interior whitespace/comments);
 *   (c) the regex FALLBACK still rejects when the parser is FORCED unavailable (`bannedEngine:"regex"`)
 *       — the creds-free floor never regresses; and the forced-AST mode fails CLOSED when it cannot run;
 *   (d) the host/import allowlist + budget checks still behave exactly as before (engine-independent).
 *
 * No network, model, git, or filesystem — the analyzer is pure over an in-test source string.
 */

import { describe, expect, it } from "vitest";

import {
  analyze,
  analyzeBannedAst,
  resolveAstEngine,
  resetAstEngineForTest,
  setAstEngineForTest,
  createPolicyGate,
  STRICT,
  BALANCED,
  TRUSTED,
} from "../index.js";
import type {
  GeneratedCode,
  GateContext,
  BannedPatternSet,
  ModuleAllowlist,
  NetworkAllowlist,
  Budget,
} from "../index.js";
import { brandUntrusted } from "@ever-zero/core";
import type { Untrusted } from "@ever-zero/core";

// ---------------------------------------------------------------------------
// Helpers (mirror the conventions in kit-html.test.ts)
// ---------------------------------------------------------------------------

/** The full §58 minimum banned set (every rule active) so each spelling is exercised. */
const BANNED_ALL: BannedPatternSet = {
  eval: true,
  newFunction: true,
  rawFetch: true,
  cookieAccess: true,
  storageAccess: true,
  processAccess: true,
};
const OPEN_MODULES: ModuleAllowlist = { allow: [] };
const OPEN_NETWORK: NetworkAllowlist = { allow: [] };
const HUGE_BUDGET: Budget = {
  maxImports: 1000,
  maxExecutionMs: 1000,
  maxNodeCount: 1_000_000,
  perClientCap: { window: "minute", maxTier3: 9 },
  perRouteCap: { window: "minute", maxTier3: 9 },
};

/** Run `analyze` over a source under a banned set + the chosen engine; return the finding. */
function analyzeWith(
  source: string,
  engine: "auto" | "ast" | "regex" = "auto",
  banned: BannedPatternSet = BANNED_ALL,
) {
  return analyze(
    { source, origin: "tier-3" } as GeneratedCode,
    banned,
    OPEN_MODULES,
    OPEN_NETWORK,
    HUGE_BUDGET,
    { bannedEngine: engine },
  );
}

/** The AST analyzer's own rule id for a banned source (undefined ⇒ not banned by the AST). */
function astRuleId(source: string, banned: BannedPatternSet = STRICT.banned): string | undefined {
  const out = analyzeBannedAst(source, banned);
  return out.status === "analyzed" ? out.finding?.ruleId : undefined;
}

function genCode(source: string): Untrusted<GeneratedCode> {
  return brandUntrusted({ source, origin: "tier-3" });
}

// ===========================================================================
// Engine resolution
// ===========================================================================

describe("AST engine resolution (oxc-parser → typescript → none)", () => {
  it("resolves a real parser in this monorepo (typescript is always reachable)", () => {
    const engine = resolveAstEngine();
    // oxc-parser is NOT installed by default (dependency-light kit); typescript IS a dep of kit-html.
    expect(["oxc-parser", "typescript"]).toContain(engine);
    // The default install resolves the pure-JS typescript engine (no native bindings).
    expect(engine).toBe("typescript");
  });
});

// ===========================================================================
// (b) REAL violations are caught precisely at the AST level
// ===========================================================================

describe("(b) AST REJECTS real banned constructs", () => {
  const realInCode: ReadonlyArray<readonly [string, string, string]> = [
    ["eval()", "const x = eval(payload);", "eval"],
    ["Function() without new", 'const f = Function("a", "return a");', "newFunction"],
    ["new Function()", 'const f = new Function("a", "return a");', "newFunction"],
    ["fetch()", "await fetch(remoteUrl);", "rawFetch"],
    ["new Request()", 'const r = new Request("/x");', "rawFetch"],
    ["new XMLHttpRequest()", "const r = new XMLHttpRequest();", "rawFetch"],
    ["navigator.sendBeacon()", "navigator.sendBeacon(u, d);", "rawFetch"],
    ["document.cookie (dotted)", "const c = document.cookie;", "cookieAccess"],
    ['document["cookie"] (computed)', 'document["cookie"] = "a=b";', "cookieAccess"],
    ["localStorage (bare)", "localStorage.setItem(k, v);", "storageAccess"],
    ["window.sessionStorage (qualified)", "window.sessionStorage.clear();", "storageAccess"],
    ["process.env (dotted)", "const s = process.env.SECRET;", "processAccess"],
    ["process['env'] (computed)", "const p = process['env'];", "processAccess"],
    ["globalThis.process.env", "const s = globalThis.process.env.X;", "processAccess"],
  ];
  it.each(realInCode)("%s ⇒ banned (%s) via AST", (_label, src, ruleId) => {
    expect(astRuleId(src, BANNED_ALL)).toBe(ruleId);
  });

  it("computed-member-key bypass on a global is caught (window['eval'])", () => {
    expect(astRuleId('window["eval"](payload);', BANNED_ALL)).toBe("eval");
    expect(astRuleId("self['eval'](payload);", BANNED_ALL)).toBe("eval");
    expect(astRuleId('new window["Function"]();', BANNED_ALL)).toBe("newFunction");
  });

  it("catches a dynamic import() under a profile that bans it (strict no-dynamic-import)", () => {
    // STRICT carries the `no-dynamic-import` extra rule.
    expect(astRuleId('const m = import("./mod");', STRICT.banned)).toBe("no-dynamic-import");
    // TRUSTED does NOT carry it ⇒ a dynamic import is not a banned-pattern there.
    expect(astRuleId('const m = import("./mod");', TRUSTED.banned)).toBeUndefined();
  });

  it("catches Worker / WebSocket constructors under strict (extra rules)", () => {
    expect(astRuleId("new Worker('w.js');", STRICT.banned)).toBe("no-worker-ctor");
    expect(astRuleId("new self.Worker('w.js');", STRICT.banned)).toBe("no-worker-ctor");
    expect(astRuleId("new WebSocket('wss://x');", STRICT.banned)).toBe("no-websocket");
  });

  it("catches an obfuscation a line regex can miss: a call split across lines + interior comment", () => {
    // The eval call is broken across newlines with an interior comment — token-exact at the AST level.
    const split = "eval /* sneaky */ (\n  payload\n);";
    expect(astRuleId(split, BANNED_ALL)).toBe("eval");
  });
});

// ===========================================================================
// (a) THE PRECISION WIN: banned tokens inside strings/comments are NOT flagged
// ===========================================================================

describe("(a) AST ALLOWS safe code where the token only appears as inert text", () => {
  const inertText: ReadonlyArray<readonly [string, string]> = [
    ["eval in line comment", "// never call eval(userInput) here\nexport const x = 1;"],
    ["eval in block comment", "/* eval(x) is forbidden by policy */\nexport const x = 1;"],
    ["eval in a data string", 'export const help = "do not use eval() in app code";'],
    ["new Function in comment", "// example: new Function('a') — banned\nexport const x = 1;"],
    ["fetch in a data string", 'export const doc = "call fetch() to load data";'],
    ["document.cookie in string", 'export const note = "document.cookie is blocked";'],
    ["localStorage in comment", "/* localStorage is denied on this tier */\nexport const z = 1;"],
    ["process.env in string", 'export const tip = "read process.env at boot only";'],
    [
      "a bracketed bypass that is itself just string data",
      'export const sample = "window[\\"eval\\"]() would be blocked";',
    ],
    [
      "a JSDoc mentioning every sink",
      "/**\n * Banned: eval(), new Function(), fetch(), document.cookie,\n * localStorage, process.env. Documentation only.\n */\nexport const ok = 1;",
    ],
  ];
  it.each(inertText)("%s ⇒ NOT banned by AST", (_label, src) => {
    expect(astRuleId(src, BANNED_ALL)).toBeUndefined();
  });

  it("the SAME token is inert in a string but caught one line later in code (positional, exact)", () => {
    const inertOnly = 'export const label = "press eval to run";';
    expect(astRuleId(inertOnly, BANNED_ALL)).toBeUndefined();
    expect(astRuleId(`${inertOnly}\neval(payload);`, BANNED_ALL)).toBe("eval");
  });

  it("does NOT flag a property merely NAMED like a sink on an unrelated object", () => {
    // `obj.eval` (a normal property read, not a call) and a method called `evaluate` are safe.
    expect(astRuleId("const r = config.evaluate(input);", BANNED_ALL)).toBeUndefined();
    // A local function named `fetchData` is not the global `fetch`.
    expect(astRuleId("fetchData(url);", BANNED_ALL)).toBeUndefined();
  });

  it("clean inert code passes every profile via AST", () => {
    expect(astRuleId("export const x = 1;", STRICT.banned)).toBeUndefined();
    expect(astRuleId("import { render } from 'solid-js/web';", BALANCED.banned)).toBeUndefined();
  });
});

// ===========================================================================
// (c) the regex FALLBACK still rejects when the parser is forced unavailable
// ===========================================================================

describe("(c) regex fallback + fail-closed", () => {
  it("`bannedEngine:'regex'` rejects a real eval (the source-level floor still works)", () => {
    const f = analyzeWith("const x = eval(payload);", "regex");
    expect(f?.reason).toBe("banned-pattern");
    expect(f?.ruleId).toBe("eval");
  });

  it("the regex floor catches the computed-member bypass (scanStrings carve-out preserved)", () => {
    expect(analyzeWith('window["eval"](payload);', "regex")?.ruleId).toBe("eval");
    expect(analyzeWith("const p = process['env'];", "regex")?.ruleId).toBe("processAccess");
  });

  it("when the AST engine is UNAVAILABLE, `auto` falls back to the regex floor (rejects real eval)", () => {
    // Simulate NO parser being reachable.
    setAstEngineForTest("none");
    try {
      expect(resolveAstEngine()).toBe("none");
      // The AST returns "unavailable" ⇒ auto falls back to the regex scanner, which still rejects.
      const f = analyzeWith("const x = eval(payload);", "auto");
      expect(f?.reason).toBe("banned-pattern");
      expect(f?.ruleId).toBe("eval");
      // …and the regex floor still IGNORES a banned token that is only inert string data.
      expect(analyzeWith('export const note = "eval() is blocked";', "auto")).toBeUndefined();
    } finally {
      resetAstEngineForTest();
    }
  });

  it("forced `bannedEngine:'ast'` fails CLOSED when no parser can run (never silently passes)", () => {
    setAstEngineForTest("none");
    try {
      // Even CLEAN code is rejected when forced-AST cannot run — fail-closed, no silent pass.
      const f = analyzeWith("export const x = 1;", "ast");
      expect(f?.reason).toBe("banned-pattern");
      expect(f?.ruleId).toBe("ast-unavailable");
    } finally {
      resetAstEngineForTest();
    }
  });

  it("AST and regex agree on the rule id for the canonical sinks (engine-independent contract)", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["const x = eval(p);", "eval"],
      ['const f = new Function("x");', "newFunction"],
      ["await fetch(u);", "rawFetch"],
      ["const c = document.cookie;", "cookieAccess"],
      ["localStorage.clear();", "storageAccess"],
      ["const s = process.env.X;", "processAccess"],
    ];
    for (const [src, ruleId] of cases) {
      expect(analyzeWith(src, "ast")?.ruleId).toBe(ruleId);
      expect(analyzeWith(src, "regex")?.ruleId).toBe(ruleId);
    }
  });
});

// ===========================================================================
// (d) the host/import allowlist + budget checks are unchanged (engine-independent)
// ===========================================================================

describe("(d) allowlist + budget checks behave as before under the AST engine", () => {
  it("a disallowed import is still rejected (module specifier lives inside quotes)", () => {
    const f = analyze(
      { source: "import x from 'lodash';", origin: "tier-3" } as GeneratedCode,
      BANNED_ALL,
      { allow: ["solid-js"] },
      OPEN_NETWORK,
      HUGE_BUDGET,
      { bannedEngine: "auto" },
    );
    expect(f?.reason).toBe("module-not-allowed");
    expect(f?.ruleId).toBe("lodash");
  });

  it("an allowlisted import (incl. a subpath) still passes", () => {
    const f = analyze(
      { source: "import { render } from 'solid-js/web';", origin: "tier-3" } as GeneratedCode,
      BALANCED.banned,
      BALANCED.modules,
      BALANCED.network,
      BALANCED.budget,
    );
    expect(f).toBeUndefined();
  });

  it("a disallowed network host is still rejected (URL lives inside a string literal)", () => {
    const f = analyze(
      { source: 'const u = "https://evil.example.com/x";', origin: "tier-3" } as GeneratedCode,
      BANNED_ALL,
      OPEN_MODULES,
      { allow: [] },
      HUGE_BUDGET,
    );
    expect(f?.reason).toBe("network-not-allowed");
    expect(f?.ruleId).toBe("evil.example.com");
  });

  it("the import budget is still enforced", () => {
    const f = analyze(
      { source: "import a from 'solid-js';", origin: "tier-3" } as GeneratedCode,
      TRUSTED.banned,
      TRUSTED.modules,
      TRUSTED.network,
      STRICT.budget,
    );
    expect(f?.reason).toBe("budget-exceeded");
    expect(f?.ruleId).toBe("maxImports");
  });
});

// ===========================================================================
// Gate wiring: the AST path flows through createPolicyGate; the bannedEngine option threads through.
// ===========================================================================

describe("createPolicyGate with the AST analyzer", () => {
  const ctx: GateContext = {
    routeId: "/x",
    clientId: "c",
    spend: { clientOverCap: false, routeOverCap: false },
  };
  const fixedNow = () => new Date("2026-01-01T00:00:00.000Z");

  it("REJECTS a real eval (default engine = AST) and passes clean code", async () => {
    const gate = createPolicyGate({ now: fixedNow });
    const bad = await gate.gate(genCode("const x = eval('boom');"), STRICT, ctx);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toBe("banned-pattern");

    const good = await gate.gate(genCode("export const x = 1;"), BALANCED, ctx);
    expect(good.ok).toBe(true);
  });

  it("does NOT reject a component whose text merely CONTAINS 'eval' (the false-positive fix)", async () => {
    const gate = createPolicyGate({ now: fixedNow });
    const out = await gate.gate(
      genCode('export const banner = "We never run eval() on your data.";'),
      STRICT,
      ctx,
    );
    expect(out.ok).toBe(true);
  });

  it("threads `bannedEngine:'regex'` through the gate (fallback floor still rejects)", async () => {
    const gate = createPolicyGate({ now: fixedNow, bannedEngine: "regex" });
    const out = await gate.gate(genCode("const x = eval('boom');"), STRICT, ctx);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe("banned-pattern");
  });
});
