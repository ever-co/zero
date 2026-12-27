/**
 * AST-based §58 policy-gate banned-pattern analyzer — the oxc-parser ESTree walk (016, FR-004).
 *
 * The DEFAULT install of this dependency-light kit resolves the pure-JS `typescript` engine (no
 * native bindings), so {@link walkEs} — the ESTree walk that runs ONLY when the OPTIONAL
 * `oxc-parser` native parser is installed — is otherwise dormant. These tests drive that REAL walk
 * end-to-end through {@link analyzeBannedAst} by injecting a stand-in `oxc-parser` module
 * (`setOxcModuleForTest`) whose `parseSync` returns genuine ESTree-shaped programs, then asserting
 * every banned §58 construct is caught at the syntax-node level exactly as the typescript engine
 * catches it. The walk is engine-neutral over ESTree JSON, so feeding it real ESTree IS testing the
 * production logic — only the parser boundary (the optional external binding) is stood in for.
 *
 * No network, model, git, or filesystem.
 */

import { afterEach, describe, expect, it } from "vitest";

import {
  analyzeBannedAst,
  resetAstEngineForTest,
  setOxcModuleForTest,
} from "../policy/index.js";
import type { BannedPatternSet } from "../policy/index.js";

// ---------------------------------------------------------------------------
// ESTree node builders (the shape oxc-parser's parseSync emits — Program > body).
// ---------------------------------------------------------------------------

type Node = Record<string, unknown>;

const ident = (name: string): Node => ({ type: "Identifier", name });
const lit = (value: unknown): Node => ({ type: "Literal", value });
/** A computed member `obj["key"]` (string-literal key) or a dotted member `obj.key`. */
const member = (object: Node, prop: Node, computed = false): Node => ({
  type: "MemberExpression",
  object,
  property: prop,
  computed,
});
const call = (callee: Node, args: Node[] = []): Node => ({
  type: "CallExpression",
  callee,
  arguments: args,
});
const newExpr = (callee: Node, args: Node[] = []): Node => ({
  type: "NewExpression",
  callee,
  arguments: args,
});
/** A statement wrapper so the walk descends through arbitrary object keys (FR-004 deep walk). */
const stmt = (expression: Node): Node => ({ type: "ExpressionStatement", expression });
const program = (...body: Node[]): Node => ({ type: "Program", body });

/**
 * Inject a stand-in oxc module whose `parseSync` returns the supplied ESTree program verbatim,
 * ignoring the source text — so a test can drive {@link walkEs} with an EXACT ESTree shape.
 */
function injectEstree(prog: Node): void {
  setOxcModuleForTest({
    parseSync: () => ({ program: prog }),
  });
}

const BANNED_ALL: BannedPatternSet = {
  eval: true,
  newFunction: true,
  rawFetch: true,
  cookieAccess: true,
  storageAccess: true,
  processAccess: true,
  extra: [
    { id: "no-dynamic-import", description: "no dynamic import()" },
    { id: "no-worker-ctor", description: "no Worker/SharedWorker constructor" },
    { id: "no-websocket", description: "no WebSocket constructor" },
  ],
};

/** Run the oxc/ESTree arm of analyzeBannedAst over a program; return the ruleId (or undefined). */
function ruleFor(prog: Node, banned: BannedPatternSet = BANNED_ALL): string | undefined {
  injectEstree(prog);
  const out = analyzeBannedAst("/* ignored — parser is stubbed */", banned);
  expect(out.status).toBe("analyzed");
  return out.status === "analyzed" ? out.finding?.ruleId : undefined;
}

afterEach(() => {
  resetAstEngineForTest();
});

// ===========================================================================
// CallExpression sinks
// ===========================================================================

describe("walkEs — CallExpression banned constructs", () => {
  it("flags bare eval(...)", () => {
    expect(ruleFor(program(stmt(call(ident("eval"), [ident("payload")]))))).toBe("eval");
  });

  it("flags global-qualified window.eval(...) (dotted MemberExpression callee)", () => {
    expect(ruleFor(program(stmt(call(member(ident("window"), ident("eval"))))))).toBe("eval");
  });

  it('flags computed-key global self["eval"](...) (computed MemberExpression callee)', () => {
    expect(
      ruleFor(program(stmt(call(member(ident("self"), lit("eval"), true))))),
    ).toBe("eval");
  });

  it("flags bare Function(...) called without new", () => {
    expect(
      ruleFor(program(stmt(call(ident("Function"), [lit("a"), lit("return a")])))),
    ).toBe("newFunction");
  });

  it("flags bare fetch(...)", () => {
    expect(ruleFor(program(stmt(call(ident("fetch"), [ident("url")]))))).toBe("rawFetch");
  });

  it("flags globalThis.fetch(...) (global-qualified callee resolves via esMemberKey)", () => {
    expect(
      ruleFor(program(stmt(call(member(ident("globalThis"), ident("fetch")))))),
    ).toBe("rawFetch");
  });

  it("flags navigator.sendBeacon(...) (the dotted egress surface)", () => {
    expect(
      ruleFor(
        program(stmt(call(member(ident("navigator"), ident("sendBeacon")), [ident("u")]))),
      ),
    ).toBe("rawFetch");
  });

  it("flags a dynamic import(...) spelled as an Import callee", () => {
    expect(
      ruleFor(program(stmt(call({ type: "Import" }, [lit("./mod.js")])))),
    ).toBe("no-dynamic-import");
  });

  it("flags a dynamic import spelled as ImportExpression", () => {
    expect(
      ruleFor(program(stmt({ type: "ImportExpression", source: lit("./m.js") }))),
    ).toBe("no-dynamic-import");
  });
});

// ===========================================================================
// NewExpression sinks
// ===========================================================================

describe("walkEs — NewExpression banned constructs", () => {
  it("flags new Function(...)", () => {
    expect(
      ruleFor(program(stmt(newExpr(ident("Function"), [lit("a")])))),
    ).toBe("newFunction");
  });

  it("flags new Request(...)", () => {
    expect(ruleFor(program(stmt(newExpr(ident("Request"), [lit("/x")]))))).toBe("rawFetch");
  });

  it("flags new XMLHttpRequest()", () => {
    expect(ruleFor(program(stmt(newExpr(ident("XMLHttpRequest")))))).toBe("rawFetch");
  });

  it("flags new Worker(...) under the no-worker-ctor extra", () => {
    expect(ruleFor(program(stmt(newExpr(ident("Worker"), [lit("w.js")]))))).toBe(
      "no-worker-ctor",
    );
  });

  it("flags new SharedWorker(...) under the no-worker-ctor extra", () => {
    expect(ruleFor(program(stmt(newExpr(ident("SharedWorker")))))).toBe("no-worker-ctor");
  });

  it("flags new WebSocket(...) under the no-websocket extra", () => {
    expect(ruleFor(program(stmt(newExpr(ident("WebSocket"), [lit("wss://x")]))))).toBe(
      "no-websocket",
    );
  });
});

// ===========================================================================
// MemberExpression sinks (cookie / storage / process)
// ===========================================================================

describe("walkEs — MemberExpression banned constructs", () => {
  it("flags document.cookie (dotted)", () => {
    expect(ruleFor(program(stmt(member(ident("document"), ident("cookie")))))).toBe(
      "cookieAccess",
    );
  });

  it('flags document["cookie"] (computed)', () => {
    expect(ruleFor(program(stmt(member(ident("document"), lit("cookie"), true))))).toBe(
      "cookieAccess",
    );
  });

  it("flags window.localStorage (global-qualified storage)", () => {
    expect(
      ruleFor(program(stmt(member(ident("window"), ident("localStorage"))))),
    ).toBe("storageAccess");
  });

  it("flags process.env (direct process member)", () => {
    expect(ruleFor(program(stmt(member(ident("process"), ident("env")))))).toBe(
      "processAccess",
    );
  });

  it("flags globalThis.process.env (nested process member)", () => {
    const gtProcess = member(ident("globalThis"), ident("process"));
    expect(ruleFor(program(stmt(member(gtProcess, ident("env")))))).toBe("processAccess");
  });
});

// ===========================================================================
// Bare storage identifier reference
// ===========================================================================

describe("walkEs — bare storage identifier reference", () => {
  it("flags a bare localStorage identifier", () => {
    expect(
      ruleFor(program(stmt(call(member(ident("localStorage"), ident("getItem")), [lit("k")])))),
    ).toBe("storageAccess");
  });

  it("flags a bare indexedDB identifier", () => {
    expect(ruleFor(program(stmt(member(ident("indexedDB"), ident("open")))))).toBe(
      "storageAccess",
    );
  });
});

// ===========================================================================
// Clean code passes; selective rule gating
// ===========================================================================

describe("walkEs — clean code + selective gating", () => {
  it("returns undefined (clean) for benign code", () => {
    // A safe call to a local helper + a member read of a local object.
    const prog = program(
      stmt(call(ident("renderHero"), [ident("props")])),
      stmt(member(ident("data"), ident("title"))),
    );
    expect(ruleFor(prog)).toBeUndefined();
  });

  it("does NOT flag eval when the eval rule is disabled (rule-gated)", () => {
    // A deliberately PARTIAL set (only rawFetch active) — the walk reads each flag as `=== true`, so a
    // subset is a valid runtime input even though the published type pins all six on. Cast for the test.
    const onlyFetch = { rawFetch: true } as unknown as BannedPatternSet;
    expect(ruleFor(program(stmt(call(ident("eval"), [ident("x")]))), onlyFetch)).toBeUndefined();
  });

  it("does NOT flag a member access off a non-global object (e.g. obj.cookie)", () => {
    // cookie key but the object is not `document` ⇒ not a cookieAccess sink.
    expect(ruleFor(program(stmt(member(ident("jar"), ident("cookie")))))).toBeUndefined();
  });

  it("does NOT flag window.localStorage when storageAccess is disabled", () => {
    const noStorage = { eval: true } as unknown as BannedPatternSet;
    expect(
      ruleFor(program(stmt(member(ident("window"), ident("localStorage")))), noStorage),
    ).toBeUndefined();
  });

  it("ignores arrays + null + primitive children while walking (deep-walk robustness)", () => {
    // body holds a null, an array of statements, and a primitive-bearing node.
    const weird: Node = {
      type: "Program",
      body: [
        null as unknown as Node,
        [stmt(call(ident("safe")))] as unknown as Node,
        { type: "Literal", value: 42 },
        stmt(call(ident("eval"), [lit("p")])),
      ],
    };
    expect(ruleFor(weird)).toBe("eval");
  });
});

// ===========================================================================
// esCalleeName / esMemberKey edge branches
// ===========================================================================

describe("walkEs — callee/member resolution edges", () => {
  it("does NOT resolve a member callee whose root is a non-global object", () => {
    // helpers.eval(...) — root `helpers` is not window/globalThis/self ⇒ esCalleeName returns undefined.
    expect(
      ruleFor(program(stmt(call(member(ident("helpers"), ident("eval")))))),
    ).toBeUndefined();
  });

  it("does NOT resolve a computed member callee with a non-literal key", () => {
    // window[k](...) — computed key is an Identifier, not a string literal ⇒ unresolved.
    expect(
      ruleFor(program(stmt(call(member(ident("window"), ident("k"), true))))),
    ).toBeUndefined();
  });

  it("resolves a computed string-literal key on a global (window['Function'])", () => {
    expect(
      ruleFor(program(stmt(newExpr(member(ident("window"), lit("Function"), true))))),
    ).toBe("newFunction");
  });
});

// ===========================================================================
// typescript-engine (the DEFAULT) un-resolved-callee/member edges — these run
// over REAL source through the always-present typescript parser (NO injection),
// exercising calleeName/elemKey/memberAccessFinding's "returns undefined" arms.
// ===========================================================================

describe("typescript engine — un-resolved callee/member edges (default parser)", () => {
  function tsRule(source: string, banned: BannedPatternSet = BANNED_ALL): string | undefined {
    // No oxc injection ⇒ resolveAstEngine() picks the always-present typescript engine.
    resetAstEngineForTest();
    const out = analyzeBannedAst(source, banned);
    expect(out.status).toBe("analyzed");
    return out.status === "analyzed" ? out.finding?.ruleId : undefined;
  }

  it("does NOT resolve a computed-member callee with a NON-literal key (window[k]())", () => {
    // elemKey returns undefined for a non-string-literal computed key ⇒ calleeName undefined ⇒ clean.
    expect(tsRule("const k = 'eval'; window[k](payload);")).toBeUndefined();
  });

  it("does NOT resolve a computed-member callee on a NON-global root (helpers['eval']())", () => {
    // calleeName's element-access arm returns undefined when the root is not a global.
    expect(tsRule('helpers["eval"](payload);')).toBeUndefined();
  });

  it("does NOT resolve a dotted-member callee on a NON-global root (helpers.eval())", () => {
    // calleeName's property-access arm returns undefined when the root is not a global.
    expect(tsRule("helpers.eval(payload);")).toBeUndefined();
  });

  it("catches window['localStorage'] (computed storage key on a global)", () => {
    expect(tsRule('const s = window["localStorage"];')).toBe("storageAccess");
  });

  it("does NOT flag a computed-member read with a non-literal key (obj[k])", () => {
    // memberAccessFinding's elemKey is undefined ⇒ no cookie/storage/process match.
    expect(tsRule("const k = 'cookie'; const c = document[k];")).toBeUndefined();
  });
});

// ===========================================================================
// analyzeBannedAst — the parse/walk fault arm degrades to "unavailable"
// ===========================================================================

describe("analyzeBannedAst — fail-soft on a parser/walk fault", () => {
  it("returns { status: 'unavailable' } when the injected parser throws", () => {
    setOxcModuleForTest({
      parseSync: () => {
        throw new Error("hostile truncation");
      },
    });
    const out = analyzeBannedAst("eval(x)", BANNED_ALL);
    expect(out.status).toBe("unavailable");
  });
});
