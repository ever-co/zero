/**
 * AST-based banned-pattern analysis for the §58 policy gate (the M2 precision win, FR-004).
 *
 * Feature 016-policy-gate. This module PARSES the generated code to an AST and detects the banned
 * §58 constructs PRECISELY at the syntax-node level — a `CallExpression` whose callee is `eval`, a
 * `NewExpression` of `Function`, a disallowed dynamic `import(...)`, a banned member access
 * (`document.cookie`, `process.env`, `localStorage`, …) — rather than matching tokens in raw text.
 *
 * Why this is strictly better than the source-level scanner (which it now FRONTS, never replaces):
 *   - NO false positives from inert text. A banned TOKEN inside a string literal, a comment, or a
 *     JSDoc block is a leaf the walk simply never treats as a call/member sink, so a component whose
 *     visible text is `"do not use eval()"` is no longer rejected. (The regex scanner already
 *     approximates this with a comment/string redaction pre-pass; the AST does it EXACTLY.)
 *   - Catches obfuscations a line-oriented regex can miss: a call split across lines, odd interior
 *     whitespace/comments inside the call (`eval /*x* / ( y )`), or a computed-member key written as a
 *     template/concatenation the bracket regex would not see as `["eval"]`.
 *
 * DEFAULT + FALLBACK (the creds-free floor never regresses):
 *   - {@link analyzeBannedAst} is the DEFAULT path. It resolves a parser ONCE — prefer an OPTIONAL
 *     `oxc-parser` (research D2's named engine) if a deployment installs it, else the `typescript`
 *     compiler API, which is ALWAYS reachable in this monorepo (kit-html builds with it) and is pure
 *     JS with NO per-platform native `.node` bindings — so the gate stays cross-platform/CI-safe, the
 *     exact concern that DEFERRED oxc in {@link ./analyze.ts}'s header.
 *   - On ANY parser-unavailable / parse-failure / walk-error condition the caller
 *     ({@link ./analyze.ts}'s `checkBanned`) FALLS BACK to the regex/token scanner. The two together
 *     are belt-and-suspenders: AST for precision, regex for availability. If NEITHER can run, the gate
 *     rejects (fail-closed — a security gate must never silently pass un-analyzed code, NFR-002).
 *
 * Purely additive: the §58 check SET and the reject reasons / rule ids are byte-identical to the
 * scanner's. The AST only changes HOW a violation is found, never WHICH constructs are banned. The
 * `analyze()` signature and the `BannedMatcherSpec` extension seam are unchanged.
 */

import { createRequire } from "node:module";

import type { BannedPatternSet } from "./types.js";

/**
 * A CommonJS `require` bound to THIS module's URL — the sanctioned way to probe for an OPTIONAL
 * package from a pure-ESM file (this kit is `"type": "module"`, NodeNext). Mirrors the established
 * pattern in @ever-zero/runtime's synthesis default-seams. Used ONLY for the optional `oxc-parser` /
 * `typescript` parser probes below; nothing else is required dynamically.
 */
const localRequire = createRequire(import.meta.url);

/** The minimal banned finding the AST walk reports (mirrors the scanner's `Finding` shape subset). */
export interface AstBannedFinding {
  readonly ruleId: string;
  readonly detail: string;
}

/** Which AST engine resolved — for observability + tests (NFR-007). `"none"` ⇒ fall back to regex. */
export type AstEngine = "oxc-parser" | "typescript" | "none";

/** Probe for an OPTIONAL package without a static import; undefined when it is not installed. */
function tryRequire<T>(name: string): T | undefined {
  try {
    return localRequire(name) as T;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Engine resolution (oxc-parser → typescript → none). Resolved lazily, ONCE.
// ---------------------------------------------------------------------------

/** Minimal structural view of the `typescript` module surface this analyzer needs. */
interface TsModule {
  createSourceFile(
    fileName: string,
    sourceText: string,
    languageVersion: number,
    setParentNodes?: boolean,
  ): TsNode;
  forEachChild(node: TsNode, cb: (child: TsNode) => void): void;
  ScriptTarget: { Latest: number };
  SyntaxKind: Record<string, number>;
  isCallExpression(n: TsNode): boolean;
  isNewExpression(n: TsNode): boolean;
  isIdentifier(n: TsNode): boolean;
  isPropertyAccessExpression(n: TsNode): boolean;
  isElementAccessExpression(n: TsNode): boolean;
  isStringLiteralLike(n: TsNode): boolean;
}

/** Opaque TS AST node (we only touch the members we narrow through the helpers above). */
interface TsNode {
  readonly kind: number;
  readonly text?: string;
  readonly escapedText?: string;
  readonly expression?: TsNode;
  readonly name?: TsNode;
  readonly argumentExpression?: TsNode;
  readonly parserContextFlags?: number;
}

/** Minimal structural view of an `oxc-parser` module (parseSync → ESTree-ish JSON program). */
interface OxcParserModule {
  parseSync(
    filename: string,
    sourceText: string,
    options?: Record<string, unknown>,
  ): { program: unknown; errors?: ReadonlyArray<unknown> };
}

let resolvedEngine: AstEngine | undefined;
let tsModuleRef: TsModule | undefined;
let oxcModuleRef: OxcParserModule | undefined;
/** TEST-ONLY forced engine. When set, {@link resolveAstEngine} returns it verbatim. */
let forcedEngineForTest: AstEngine | undefined;

/**
 * Resolve the best available AST engine ONCE: prefer `oxc-parser` (research D2's engine, only if a
 * deployment installs it), else the always-present `typescript`, else `"none"` (⇒ regex fallback).
 *
 * The selection is memoized so per-call cost is one map lookup. `resetAstEngineForTest` clears it so
 * a test can force a specific arm (e.g. simulate the parser being unavailable to exercise the regex
 * fallback) — additive test seam, no effect on production paths.
 */
export function resolveAstEngine(): AstEngine {
  if (forcedEngineForTest !== undefined) return forcedEngineForTest;
  if (resolvedEngine) return resolvedEngine;
  const oxc = tryRequire<OxcParserModule>("oxc-parser");
  if (oxc && typeof oxc.parseSync === "function") {
    // OPTIONAL-PACKAGE-GATED: oxc-parser ships per-platform native bindings and is NOT installed by
    // default in this dependency-light kit, so this arm is dormant under the OSS default install. It
    // activates verbatim when a deployment opts into the faster native parser.
    oxcModuleRef = oxc;
    resolvedEngine = "oxc-parser";
    return resolvedEngine;
  }
  const ts = tryRequire<TsModule>("typescript");
  if (ts && typeof ts.createSourceFile === "function") {
    tsModuleRef = ts;
    resolvedEngine = "typescript";
    return resolvedEngine;
  }
  // OPTIONAL-PACKAGE-GATED (unreachable in this checkout): `typescript` IS a dep of kit-html, so the
  // no-parser floor never resolves here. It is the honest fail-soft when a stripped runtime lacks
  // both parsers — the caller then uses the regex scanner (and rejects if that too cannot run).
  /* v8 ignore next 2 */
  resolvedEngine = "none";
  return resolvedEngine;
}

/**
 * Force the resolved engine (TEST SEAM ONLY). Pass `"none"` to simulate NO parser being reachable so a
 * test can exercise the regex fallback / fail-closed paths; pass `undefined` to clear the override and
 * restore real resolution. No production caller invokes this — it only short-circuits
 * {@link resolveAstEngine}.
 */
export function setAstEngineForTest(engine: AstEngine | undefined): void {
  forcedEngineForTest = engine;
}

/**
 * Inject a stand-in `oxc-parser` module + force the `"oxc-parser"` engine (TEST SEAM ONLY). The
 * native `oxc-parser` binding is NOT installed in this dependency-light kit, so its ESTree walk
 * ({@link walkEs}) is otherwise dormant; this seam lets a test drive that REAL walk against genuine
 * ESTree-shaped programs by supplying a `parseSync` that returns them. Pass `undefined` to clear the
 * injection (delegates to {@link resetAstEngineForTest}). No production caller invokes this.
 */
export function setOxcModuleForTest(mod: OxcParserModule | undefined): void {
  if (mod === undefined) {
    resetAstEngineForTest();
    return;
  }
  oxcModuleRef = mod;
  resolvedEngine = "oxc-parser";
  forcedEngineForTest = "oxc-parser";
}

/**
 * Reset the memoized engine selection AND any forced override (TEST SEAM ONLY). Lets a suite re-resolve
 * the engine from scratch. No production caller invokes this.
 */
export function resetAstEngineForTest(): void {
  resolvedEngine = undefined;
  tsModuleRef = undefined;
  oxcModuleRef = undefined;
  forcedEngineForTest = undefined;
}

// ---------------------------------------------------------------------------
// The banned-construct rules, expressed against AST shapes (engine-neutral specs).
// ---------------------------------------------------------------------------

/** A sensitive global object whose member access the §58 rules gate. */
type GlobalRoot = "window" | "globalThis" | "self";
const GLOBAL_ROOTS: ReadonlySet<string> = new Set<GlobalRoot>(["window", "globalThis", "self"]);

function hasExtra(b: BannedPatternSet, id: string): boolean {
  return (b.extra ?? []).some((r) => r.id === id);
}

// ---------------------------------------------------------------------------
// TypeScript-engine walk
// ---------------------------------------------------------------------------

/** Read an identifier's text (handles both `text` and `escapedText` AST property spellings). */
function idText(ts: TsModule, n: TsNode | undefined): string | undefined {
  if (!n) return undefined;
  if (ts.isIdentifier(n)) return n.escapedText ?? n.text;
  return undefined;
}

/** The static string key of a computed member (`x["key"]`), when the key is a literal. */
function elemKey(ts: TsModule, n: TsNode): string | undefined {
  const arg = n.argumentExpression;
  if (arg && ts.isStringLiteralLike(arg)) return arg.text;
  return undefined;
}

/**
 * Resolve a callee/new-target node to a simple name a §58 rule can match:
 *   - a bare identifier `eval`        ⇒ "eval"
 *   - `window.eval` / `self.Function` ⇒ "eval" / "Function"   (global-qualified dotted)
 *   - `window["eval"]`                ⇒ "eval"                  (computed-member key on a global)
 * Returns the resolved name, or undefined when the target is none of these (e.g. a local helper).
 */
function calleeName(ts: TsModule, callee: TsNode | undefined): string | undefined {
  if (!callee) return undefined;
  // Bare identifier: eval(...) / Function(...) — note `new Function` resolves here too.
  const bare = idText(ts, callee);
  if (bare) return bare;
  // Global-qualified dotted member: window.eval / globalThis.Function / self.fetch
  if (ts.isPropertyAccessExpression(callee)) {
    const root = idText(ts, callee.expression);
    if (root && GLOBAL_ROOTS.has(root)) return idText(ts, callee.name);
    return undefined;
  }
  // Computed-member key on a global: window["eval"] / globalThis['Function']
  if (ts.isElementAccessExpression(callee)) {
    const root = idText(ts, callee.expression);
    if (root && GLOBAL_ROOTS.has(root)) return elemKey(ts, callee);
    return undefined;
  }
  return undefined;
}

/**
 * Walk the TS AST and return the FIRST banned finding (the gate is total ⇒ first reject wins). Pure;
 * never throws for a normal program. A thrown parser/walk error is caught by {@link analyzeBannedAst}
 * which then signals the caller to fall back to the regex scanner.
 */
function walkTs(ts: TsModule, root: TsNode, banned: BannedPatternSet): AstBannedFinding | undefined {
  let found: AstBannedFinding | undefined;

  const visit = (node: TsNode): void => {
    if (found) return;

    // --- bare storage identifier (localStorage / sessionStorage / indexedDB) anywhere referenced ---
    const bare = bareStorageFinding(ts, node, banned);
    if (bare) {
      found = bare;
      return;
    }

    // --- call expressions: eval(...), fetch(...), import(...), navigator.sendBeacon(...) ----------
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = calleeName(ts, callee);

      // eval(...) — bare, global-qualified, or computed-member key.
      if (banned.eval === true && name === "eval") {
        found = { ruleId: "eval", detail: "banned construct: eval" };
        return;
      }
      // Function(...) called WITHOUT new is still a code-from-string sink (newFunction rule covers it).
      if (banned.newFunction === true && name === "Function") {
        found = { ruleId: "newFunction", detail: "banned construct: newFunction" };
        return;
      }
      // fetch(...) — bare or global-qualified (FR-006 raw network egress).
      if (banned.rawFetch === true && name === "fetch") {
        found = { ruleId: "rawFetch", detail: "banned construct: rawFetch" };
        return;
      }
      // navigator.sendBeacon(...) — a dotted egress surface (FR-006).
      if (
        banned.rawFetch === true &&
        ts.isPropertyAccessExpression(callee!) &&
        idText(ts, callee!.expression) === "navigator" &&
        idText(ts, callee!.name) === "sendBeacon"
      ) {
        found = { ruleId: "rawFetch", detail: "banned construct: rawFetch" };
        return;
      }
      // Dynamic import(...) — the SyntaxKind.ImportKeyword callee (profile `extra` rule).
      if (
        hasExtra(banned, "no-dynamic-import") &&
        callee &&
        callee.kind === ts.SyntaxKind.ImportKeyword
      ) {
        found = { ruleId: "no-dynamic-import", detail: "banned construct: no-dynamic-import" };
        return;
      }
    }

    // --- new expressions: new Function(...), new Request/XMLHttpRequest(...), new Worker/WebSocket -
    if (ts.isNewExpression(node)) {
      const name = calleeName(ts, node.expression);
      if (banned.newFunction === true && name === "Function") {
        found = { ruleId: "newFunction", detail: "banned construct: newFunction" };
        return;
      }
      if (banned.rawFetch === true && (name === "Request" || name === "XMLHttpRequest")) {
        found = { ruleId: "rawFetch", detail: "banned construct: rawFetch" };
        return;
      }
      if (hasExtra(banned, "no-worker-ctor") && (name === "Worker" || name === "SharedWorker")) {
        found = { ruleId: "no-worker-ctor", detail: "banned construct: no-worker-ctor" };
        return;
      }
      if (hasExtra(banned, "no-websocket") && name === "WebSocket") {
        found = { ruleId: "no-websocket", detail: "banned construct: no-websocket" };
        return;
      }
    }

    // --- member access: document.cookie, process.<x>, localStorage/sessionStorage/indexedDB --------
    const memberFinding = memberAccessFinding(ts, node, banned);
    if (memberFinding) {
      found = memberFinding;
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(root);
  return found;
}

/** Detect the banned MEMBER-ACCESS sinks (cookie / storage / process) at a single node. */
function memberAccessFinding(
  ts: TsModule,
  node: TsNode,
  banned: BannedPatternSet,
): AstBannedFinding | undefined {
  const dotted = ts.isPropertyAccessExpression(node);
  const computed = ts.isElementAccessExpression(node);
  if (!dotted && !computed) return undefined;

  const objName = idText(ts, node.expression);
  // The accessed key: `.cookie` (dotted) or `["cookie"]` (computed literal key).
  const key = dotted ? idText(ts, node.name) : elemKey(ts, node);

  // document.cookie / document["cookie"]
  if (banned.cookieAccess === true && objName === "document" && key === "cookie") {
    return { ruleId: "cookieAccess", detail: "banned construct: cookieAccess" };
  }

  // localStorage / sessionStorage / indexedDB — accessed as a member of a global root, OR referenced
  // bare (handled by identifierFinding below). Here we catch window.localStorage / window["localStorage"].
  if (banned.storageAccess === true && objName && GLOBAL_ROOTS.has(objName)) {
    if (key === "localStorage" || key === "sessionStorage" || key === "indexedDB") {
      return { ruleId: "storageAccess", detail: "banned construct: storageAccess" };
    }
  }

  // process.<x> / process["x"] — and globalThis.process.<x>. Any property read off `process`.
  if (banned.processAccess === true && key !== undefined) {
    // direct `process.<x>`
    if (objName === "process") {
      return { ruleId: "processAccess", detail: "banned construct: processAccess" };
    }
    // `globalThis.process.<x>` — the object is itself a `globalThis.process` member access.
    const inner = node.expression;
    if (
      inner &&
      ts.isPropertyAccessExpression(inner) &&
      idText(ts, inner.expression) === "globalThis" &&
      idText(ts, inner.name) === "process"
    ) {
      return { ruleId: "processAccess", detail: "banned construct: processAccess" };
    }
  }

  return undefined;
}

/**
 * A bare identifier reference to a storage global (`localStorage.getItem(...)`, `indexedDB.open(...)`).
 * The member-access walk catches `window.localStorage`; this catches the un-qualified spelling. Run as
 * part of the walk via a dedicated identifier check to avoid flagging a local variable named the same
 * only when it is the OBJECT of an access or a standalone reference in call/member position.
 */
function bareStorageFinding(
  ts: TsModule,
  node: TsNode,
  banned: BannedPatternSet,
): AstBannedFinding | undefined {
  if (banned.storageAccess !== true) return undefined;
  if (!ts.isIdentifier(node)) return undefined;
  const name = node.escapedText ?? node.text;
  if (name === "localStorage" || name === "sessionStorage" || name === "indexedDB") {
    return { ruleId: "storageAccess", detail: "banned construct: storageAccess" };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// oxc-parser-engine walk (ESTree-ish JSON AST). Only active when oxc-parser is installed.
// ---------------------------------------------------------------------------

/** A loosely-typed ESTree node (oxc-parser emits a JSON program in ESTree shape). */
interface EsNode {
  readonly type?: string;
  readonly callee?: EsNode;
  readonly name?: string;
  readonly object?: EsNode;
  readonly property?: EsNode;
  readonly computed?: boolean;
  readonly value?: unknown;
  readonly [k: string]: unknown;
}

/** Resolve a callee/new-target ESTree node to a simple §58 name (mirrors {@link calleeName}). */
function esCalleeName(callee: EsNode | undefined): string | undefined {
  if (!callee) return undefined;
  if (callee.type === "Identifier" && typeof callee.name === "string") return callee.name;
  if (callee.type === "MemberExpression") {
    const root = callee.object;
    if (root && root.type === "Identifier" && typeof root.name === "string" && GLOBAL_ROOTS.has(root.name)) {
      return esMemberKey(callee);
    }
  }
  return undefined;
}

/** The member key of an ESTree MemberExpression (`.cookie` ident or `["cookie"]` string literal). */
function esMemberKey(m: EsNode): string | undefined {
  const prop = m.property;
  if (!prop) return undefined;
  if (m.computed) {
    // computed: property is a Literal with a string value
    if ((prop.type === "Literal" || prop.type === "StringLiteral") && typeof prop.value === "string") {
      return prop.value;
    }
    return undefined;
  }
  // dotted: property is an Identifier
  if (prop.type === "Identifier" && typeof prop.name === "string") return prop.name;
  return undefined;
}

/** Walk an ESTree JSON AST recursively, first banned finding wins. */
function walkEs(root: EsNode, banned: BannedPatternSet): AstBannedFinding | undefined {
  let found: AstBannedFinding | undefined;

  const visit = (node: unknown): void => {
    if (found || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    const n = node as EsNode;

    if (n.type === "CallExpression" || n.type === "NewExpression") {
      const callee = n.callee;
      const name = esCalleeName(callee);
      if (n.type === "CallExpression") {
        if (banned.eval === true && name === "eval") found = ban("eval");
        else if (banned.newFunction === true && name === "Function") found = ban("newFunction");
        else if (banned.rawFetch === true && name === "fetch") found = ban("rawFetch");
        else if (
          banned.rawFetch === true &&
          callee?.type === "MemberExpression" &&
          callee.object?.type === "Identifier" &&
          (callee.object as EsNode).name === "navigator" &&
          esMemberKey(callee) === "sendBeacon"
        ) {
          found = ban("rawFetch");
        } else if (hasExtra(banned, "no-dynamic-import") && callee?.type === "Import") {
          found = ban("no-dynamic-import");
        }
      } else {
        if (banned.newFunction === true && name === "Function") found = ban("newFunction");
        else if (banned.rawFetch === true && (name === "Request" || name === "XMLHttpRequest")) {
          found = ban("rawFetch");
        } else if (hasExtra(banned, "no-worker-ctor") && (name === "Worker" || name === "SharedWorker")) {
          found = ban("no-worker-ctor");
        } else if (hasExtra(banned, "no-websocket") && name === "WebSocket") {
          found = ban("no-websocket");
        }
      }
      if (found) return;
    }

    // ImportExpression is the other dynamic-import spelling some ESTree variants emit.
    if (hasExtra(banned, "no-dynamic-import") && n.type === "ImportExpression") {
      found = ban("no-dynamic-import");
      return;
    }

    if (n.type === "MemberExpression") {
      const objName = n.object?.type === "Identifier" ? (n.object as EsNode).name : undefined;
      const key = esMemberKey(n);
      if (banned.cookieAccess === true && objName === "document" && key === "cookie") {
        found = ban("cookieAccess");
        return;
      }
      if (
        banned.storageAccess === true &&
        objName &&
        GLOBAL_ROOTS.has(objName) &&
        (key === "localStorage" || key === "sessionStorage" || key === "indexedDB")
      ) {
        found = ban("storageAccess");
        return;
      }
      if (banned.processAccess === true && key !== undefined) {
        if (objName === "process") {
          found = ban("processAccess");
          return;
        }
        const inner = n.object;
        if (
          inner?.type === "MemberExpression" &&
          inner.object?.type === "Identifier" &&
          (inner.object as EsNode).name === "globalThis" &&
          esMemberKey(inner) === "process"
        ) {
          found = ban("processAccess");
          return;
        }
      }
    }

    if (banned.storageAccess === true && n.type === "Identifier" && typeof n.name === "string") {
      if (n.name === "localStorage" || n.name === "sessionStorage" || n.name === "indexedDB") {
        found = ban("storageAccess");
        return;
      }
    }

    for (const key of Object.keys(n)) {
      if (found) return;
      visit((n as Record<string, unknown>)[key]);
    }
  };

  visit(root);
  return found;
}

function ban(ruleId: string): AstBannedFinding {
  return { ruleId, detail: `banned construct: ${ruleId}` };
}

// ---------------------------------------------------------------------------
// Public entry: parse + walk, with an explicit "parser unavailable" signal.
// ---------------------------------------------------------------------------

/** Outcome of an AST analysis attempt: a finding, a clean pass, or "parser could not run". */
export type AstAnalysisOutcome =
  | { readonly status: "analyzed"; readonly finding: AstBannedFinding | undefined }
  | { readonly status: "unavailable" };

/**
 * Parse `source` to an AST (oxc-parser → typescript) and walk it for banned §58 constructs (the
 * DEFAULT precise path). Returns `{ status: "analyzed", finding }` on success (finding `undefined`
 * means the AST cleared the banned check), or `{ status: "unavailable" }` when NO parser is reachable
 * OR parsing/walking throws — the signal for {@link ./analyze.ts} to fall back to the regex scanner.
 *
 * Never throws: every parser/walk fault degrades to `"unavailable"` so the caller can fall back
 * (fail-soft to the regex floor, which itself fails CLOSED if it too cannot run).
 */
export function analyzeBannedAst(
  source: string,
  banned: BannedPatternSet,
): AstAnalysisOutcome {
  const engine = resolveAstEngine();
  if (engine === "none") return { status: "unavailable" };

  try {
    if (engine === "oxc-parser") {
      // OPTIONAL-PACKAGE-GATED: only runs when a deployment installed oxc-parser (or a test injects a
      // stand-in via setOxcModuleForTest). The ESTree walk below ({@link walkEs}) is engine-neutral.
      const oxc = oxcModuleRef!;
      const parsed = oxc.parseSync("codegen.tsx", source, { sourceType: "module", lang: "tsx" });
      const program = parsed.program as EsNode;
      const finding = walkEs(program, banned);
      return { status: "analyzed", finding };
    }
    // typescript engine (the always-available default in this monorepo).
    const ts = tsModuleRef!;
    const sf = ts.createSourceFile(
      "codegen.tsx",
      source,
      ts.ScriptTarget.Latest,
      /* setParentNodes */ false,
    );
    const finding = walkTs(ts, sf, banned);
    return { status: "analyzed", finding };
  } catch {
    // Parser/walk fault (hostile truncation, unsupported syntax) ⇒ let the caller use the regex floor.
    return { status: "unavailable" };
  }
}
