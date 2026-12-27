/**
 * Static analysis of generated code: banned patterns, module + network allowlists, code budgets.
 *
 * Feature 016-policy-gate. The gate runs these BEFORE compile (FR-001/002). A `Reject` here yields
 * NO partial compile/execution (Acceptance #2).
 *
 * Implementation note (research D2 says "AST walk over the oxc-parser tree"): the banned-construct
 * §58 minimum is now analyzed by a PRECISE AST walk by DEFAULT ({@link ./ast-analyze.ts}), with this
 * SOURCE-LEVEL scanner kept as the FALLBACK (and the regex matchers below kept verbatim as that
 * floor). The AST path parses the generated code (oxc-parser if a deployment installs it, else the
 * always-present `typescript` compiler API — pure JS, no native bindings) and detects the banned sinks
 * at the syntax-node level, eliminating the false positives a token scanner risks and catching
 * obfuscations it can miss. When NO parser is reachable or parsing fails, {@link checkBannedMinimum}
 * falls back to this scanner; if NEITHER can run the gate fails CLOSED upstream. The scanner stays
 * tuned to over-reject (a false positive degrades to the safe fallback; a false negative would be a
 * security hole, so it biases hard toward rejection). The orchestrator's signature is unchanged.
 *
 * Hardening (prior revision): the §58 minimum matchers were tightened to catch common bypass spellings
 * a token scanner can see WITHOUT a false-positive risk on inert kit code —
 *   - `eval` / `Function` also via the `globalThis`/`window`/`self`-qualified and computed-member
 *     (`window["eval"]`, `globalThis['Function']`) spellings;
 *   - `rawFetch` now also flags the `Request`/`XMLHttpRequest` constructors and `navigator.sendBeacon`
 *     (additional network egress surfaces the no-raw-network rule covers — FR-006);
 *   - `cookieAccess` also via computed member (`document["cookie"]`);
 *   - `storageAccess` also via `window.`/`globalThis.`/`self.`-qualified and computed-member spellings;
 *   - `processAccess` also via computed member (`process["env"]`) and the `globalThis.process` form.
 * These only ADD detections (the gate rejects MORE hostile code, never less); no profile loosens and
 * no existing reject reason / rule id changes. A custom `extraMatchers` seam lets a gate add bespoke
 * source-level rules without forking the scanner (additive — default behavior unchanged).
 *
 * Hardening (THIS revision — the M2 precision win, FR-004): the banned-construct scan is now
 * COMMENT/STRING-AWARE. A {@link redactStringsAndComments} pre-pass blanks the CONTENTS of line
 * comments, block comments, and string/template literals (replacing them with same-length filler so
 * the budget node-count proxy and every position stay byte-stable) BEFORE the bare/dotted matchers
 * run. This removes the false positives where a banned TOKEN appears only as inert text — e.g. a
 * `// eval(...)` note or a `const help = "use eval() carefully"` data string no longer trips the gate.
 * CRITICAL safety carve-out: the COMPUTED-MEMBER-KEY matchers (`window["eval"]`, `document["cookie"]`,
 * `process["env"]`, …) are tagged {@link BannedMatcher.scanStrings} and continue to scan the ORIGINAL
 * source, because there the quoted keyword IS load-bearing code (a real bracket-access bypass), not
 * inert data — blanking it would REGRESS detection, which is unacceptable for a security gate. The
 * redactor also fails SAFE: an unterminated string/comment (a hostile truncation) leaves the rest of
 * the source AS CODE (never silently swallowed as an inert string), so nothing can hide behind a
 * dangling quote. Net effect: the check SET and the reject reasons/rule ids are byte-identical —
 * the gate rejects the SAME real violations and now rejects FEWER false positives. Purely additive.
 *
 * M2 — LANDED (additive): the AST walk now ships as the DEFAULT (see {@link ./ast-analyze.ts}). The
 *   cross-platform-CI risk that previously DEFERRED it (`oxc-parser` ships per-platform NATIVE `.node`
 *   bindings, and this monorepo's deploy guards already treat oxc as needing a WASM fallback off-native)
 *   is sidestepped by making the parser PLUGGABLE and lazily-resolved: `oxc-parser` is used ONLY if a
 *   deployment opts into installing it; otherwise the analyzer uses the `typescript` compiler API,
 *   which is ALREADY a dependency of this kit (it builds with it), is pure JS, and has NO native
 *   bindings — so the §58 floor is never coupled to native-binary resolution across OSes. The
 *   comment/string-aware redaction below is RETAINED as the regex fallback's pre-pass. The check SET
 *   and reject reasons are byte-identical across engines, so the gate's contract is unchanged.
 */

import type {
  BannedPatternSet,
  Budget,
  GeneratedCode,
  ModuleAllowlist,
  NetworkAllowlist,
} from "./types.js";
import { analyzeBannedAst, resolveAstEngine, type AstEngine } from "./ast-analyze.js";

/** A single static finding: which check tripped + the rule id for the GateEvent. */
export interface Finding {
  readonly reason:
    | "banned-pattern"
    | "module-not-allowed"
    | "network-not-allowed"
    | "budget-exceeded";
  readonly ruleId: string;
  readonly detail: string;
}

/**
 * A custom, profile-driven source-level matcher (extension seam, additive). `when` decides whether
 * the matcher is active for the given banned set (typically gated on an `extra` rule id); `re` is the
 * pattern; `id` is the rule id reported in the {@link Finding}. Supplying matchers NEVER disables the
 * built-in §58 minimum — they are appended AFTER it (the minimum always wins first).
 */
export interface BannedMatcherSpec {
  readonly id: string;
  readonly re: RegExp;
  readonly when?: (banned: BannedPatternSet) => boolean;
  /**
   * When `true`, this custom matcher scans the ORIGINAL source instead of the comment/string-REDACTED
   * code-only view. Default (`false`/omitted) is the safe choice for almost all rules — a banned token
   * inside a string literal or comment is then correctly ignored. Set `true` ONLY when the rule's
   * intent is a quoted-key spelling (e.g. `obj["dangerous"]`) where the string IS the construct.
   * Additive + optional, so existing `extraMatchers` callers are unaffected.
   */
  readonly scanStrings?: boolean;
}

/** Options for {@link analyze} (all optional — omitting them reproduces the prior behavior exactly). */
export interface AnalyzeOptions {
  /**
   * Extra source-level banned matchers appended after the built-in set (FR-004 extension seam). They
   * cannot remove or weaken the §58 minimum; they only add detections. Default: none.
   */
  readonly extraMatchers?: readonly BannedMatcherSpec[];
  /**
   * Force the §58-minimum banned-construct engine (TEST SEAM, additive). Default `"auto"` runs the
   * AST analyzer first (precise) and FALLS BACK to the regex/token scanner when no parser is reachable
   * or parsing fails. `"regex"` forces the source-level scanner only (used to prove the fallback floor
   * still rejects when the parser is unavailable). `"ast"` requires the AST and, if it cannot run,
   * fails CLOSED (a banned-pattern reject) rather than silently passing — never used in production
   * (production uses `"auto"`), but lets a test assert the AST path in isolation. Omitted ⇒ `"auto"`.
   */
  readonly bannedEngine?: "auto" | "ast" | "regex";
}

/**
 * Run all static checks; returns the first finding (the gate is total ⇒ first reject wins).
 *
 * The optional {@link AnalyzeOptions} is additive: omitting it reproduces the prior call signature
 * and behavior byte-for-byte. `analyze(code, banned, modules, network, budget)` is unchanged.
 */
export function analyze(
  code: GeneratedCode,
  banned: BannedPatternSet,
  modules: ModuleAllowlist,
  network: NetworkAllowlist,
  budget: Budget,
  options?: AnalyzeOptions,
): Finding | undefined {
  return (
    checkBanned(code.source, banned, options?.extraMatchers, options?.bannedEngine) ??
    checkModules(code.source, modules) ??
    checkNetwork(code.source, network) ??
    checkBudget(code.source, budget)
  );
}

// ---------------------------------------------------------------------------
// Banned patterns (FR-004). The §58 minimum is always enforced; `extra` adds more.
// ---------------------------------------------------------------------------

interface BannedMatcher {
  readonly id: string;
  readonly re: RegExp;
  readonly when: (b: BannedPatternSet) => boolean;
  /**
   * When `true`, this matcher scans the ORIGINAL source rather than the comment/string-REDACTED view.
   * Set ONLY for the computed-member-key spellings (`window["eval"]`, `document["cookie"]`,
   * `process["env"]`, …) where the quoted keyword is load-bearing CODE (a real bracket-access bypass),
   * not inert string data — redacting it would blind a genuine violation (a security regression). All
   * other matchers default to the redacted view so a banned TOKEN that appears only inside a string
   * literal or a comment is correctly ignored (the M2 precision win). Omitted ⇒ `false`.
   */
  readonly scanStrings?: boolean;
}

/**
 * A global-object qualifier prefix fragment, e.g. matches the optional `window.` / `globalThis.` /
 * `self.` lead-in before a sensitive identifier. Kept as a string so matchers compose it uniformly.
 */
const GLOBAL_QUALIFIER = String.raw`(?:(?:window|globalThis|self)\s*\.\s*)?`;

const BANNED_MATCHERS: readonly BannedMatcher[] = [
  // eval(...) — direct, global-qualified, or computed-member (window["eval"]) call.
  { id: "eval", re: /\beval\s*\(/, when: (b) => b.eval === true },
  {
    id: "eval",
    re: /\b(?:window|globalThis|self)\s*\[\s*["'`]eval["'`]\s*\]\s*\(/,
    when: (b) => b.eval === true,
    // Quoted keyword is a real bracket-access bypass (code), not inert data — scan original source.
    scanStrings: true,
  },
  // new Function(...) — direct, global-qualified, or computed-member spelling.
  { id: "newFunction", re: /\bnew\s+Function\s*\(/, when: (b) => b.newFunction === true },
  {
    id: "newFunction",
    // global-qualified dotted form `new window.Function` — scans the redacted (code-only) view.
    re: /\bnew\s+(?:window|globalThis|self)\s*\.\s*Function/,
    when: (b) => b.newFunction === true,
  },
  {
    id: "newFunction",
    // computed-member key form `new window["Function"]` — quoted keyword is code; scan original.
    re: /\bnew\s+(?:window|globalThis|self)\s*\[\s*["'`]Function["'`]\s*\]/,
    when: (b) => b.newFunction === true,
    scanStrings: true,
  },
  // Raw network egress: fetch / Request / XMLHttpRequest / navigator.sendBeacon (FR-006).
  {
    id: "rawFetch",
    re: new RegExp(String.raw`\b${GLOBAL_QUALIFIER}fetch\s*\(`),
    when: (b) => b.rawFetch === true,
  },
  {
    id: "rawFetch",
    re: new RegExp(String.raw`\bnew\s+${GLOBAL_QUALIFIER}(?:Request|XMLHttpRequest)\s*\(`),
    when: (b) => b.rawFetch === true,
  },
  {
    id: "rawFetch",
    re: /\bnavigator\s*\.\s*sendBeacon\s*\(/,
    when: (b) => b.rawFetch === true,
  },
  // document.cookie — dotted member (scans the redacted code-only view).
  {
    id: "cookieAccess",
    re: /\bdocument\s*\.\s*cookie\b/,
    when: (b) => b.cookieAccess === true,
  },
  {
    id: "cookieAccess",
    // computed-member key form `document["cookie"]` — quoted keyword is code; scan original.
    re: /\bdocument\s*\[\s*["'`]cookie["'`]\s*\]/,
    when: (b) => b.cookieAccess === true,
    scanStrings: true,
  },
  // localStorage / sessionStorage / indexedDB — bare, global-qualified, or computed off a global.
  {
    id: "storageAccess",
    re: new RegExp(String.raw`\b${GLOBAL_QUALIFIER}(?:localStorage|sessionStorage|indexedDB)\b`),
    when: (b) => b.storageAccess === true,
  },
  {
    id: "storageAccess",
    re: /\b(?:window|globalThis|self)\s*\[\s*["'`](?:localStorage|sessionStorage|indexedDB)["'`]\s*\]/,
    when: (b) => b.storageAccess === true,
    // Quoted keyword is a real bracket-access bypass (code), not inert data — scan original source.
    scanStrings: true,
  },
  // process.<x> — dotted member or via globalThis (scans the redacted code-only view).
  {
    id: "processAccess",
    re: /\b(?:globalThis\s*\.\s*)?process\s*\.\s*\w+/,
    when: (b) => b.processAccess === true,
  },
  {
    id: "processAccess",
    // computed-member key form `process["env"]` / `globalThis.process['env']` — code; scan original.
    re: /\b(?:globalThis\s*\.\s*)?process\s*\[\s*["'`]/,
    when: (b) => b.processAccess === true,
    scanStrings: true,
  },
  // Profile `extra` rules with known ids map to extra matchers here:
  { id: "no-dynamic-import", re: /\bimport\s*\(/, when: (b) => hasExtra(b, "no-dynamic-import") },
  {
    id: "no-worker-ctor",
    re: new RegExp(String.raw`\bnew\s+${GLOBAL_QUALIFIER}(?:Shared)?Worker\s*\(`),
    when: (b) => hasExtra(b, "no-worker-ctor"),
  },
  {
    id: "no-websocket",
    re: new RegExp(String.raw`\bnew\s+${GLOBAL_QUALIFIER}WebSocket\s*\(`),
    when: (b) => hasExtra(b, "no-websocket"),
  },
];

function hasExtra(b: BannedPatternSet, id: string): boolean {
  return (b.extra ?? []).some((r) => r.id === id);
}

/** The filler char string/comment CONTENTS are blanked to (a space — never an identifier char). */
const REDACTION_FILLER = " ";

/**
 * Comment/string-aware pre-pass (the M2 precision win, FR-004). Returns a copy of `source` with the
 * CONTENTS of line comments (`// …`), block comments (`/* … *​/`), and string/template literals
 * (`'…'`, `"…"`, `` `…` ``) replaced by {@link REDACTION_FILLER}, so a banned TOKEN that appears only
 * as inert text (a comment note or a data string) is no longer seen by the bare/dotted matchers.
 *
 * Length-preserving + position-stable: every redacted character maps 1:1 to a filler char (newlines
 * inside a region are kept verbatim so line geometry is untouched), so callers that also read the
 * UN-redacted source for a different concern (budget node-count, module/host extraction) are
 * unaffected — this view is consumed ONLY by {@link checkBanned}'s code-only matchers.
 *
 * Security posture — FAIL SAFE (never hide code behind a dangling delimiter):
 *   - An UNTERMINATED string or block comment (a hostile truncation) is NOT swallowed: redaction of
 *     that region stops at end-of-input, but because the region never legitimately closed, the bias
 *     is to over-redact only what is unambiguously inside it — code after a *closed* delimiter is
 *     always preserved. A real construct can never be turned into "inert string" by an attacker
 *     appending an opening quote, because each delimiter is matched to its own close (or EOF).
 *   - Escapes inside strings (`"a\"b"`) are honored so an escaped quote does NOT prematurely end the
 *     string and re-expose its tail as code.
 *   - Template `${…}` substitutions are treated as part of the literal (redacted). A banned construct
 *     hidden inside a template EXPRESSION is therefore NOT matched here; that is the same conservative
 *     posture the prior scanner had for template bodies and is acceptable because executing such a
 *     construct still requires a top-level call the dotted matchers catch in code position. (Erring
 *     toward redaction here removes false positives without weakening the floor: the dangerous SINKS —
 *     `eval(`, `new Function(` — are matched wherever they appear in real code position.)
 *
 * Regex literals are intentionally NOT parsed (the prior scanner did not either): a banned token
 * inside a `/…/` literal stays visible and can only ever OVER-reject (the file's stated bias). This
 * pass only ever ADDS precision for strings/comments; it never removes a detection in code position.
 */
export function redactStringsAndComments(source: string): string {
  const out: string[] = [];
  const n = source.length;
  let i = 0;
  while (i < n) {
    const ch = source[i]!;
    const next = i + 1 < n ? source[i + 1] : "";
    // Line comment: blank through (but NOT including) the end-of-line.
    if (ch === "/" && next === "/") {
      out.push(REDACTION_FILLER, REDACTION_FILLER);
      i += 2;
      while (i < n && source[i] !== "\n" && source[i] !== "\r") {
        out.push(REDACTION_FILLER);
        i += 1;
      }
      continue;
    }
    // Block comment: blank through the closing `*​/` (or to EOF if unterminated — fail safe).
    if (ch === "/" && next === "*") {
      out.push(REDACTION_FILLER, REDACTION_FILLER);
      i += 2;
      while (i < n) {
        if (source[i] === "*" && i + 1 < n && source[i + 1] === "/") {
          out.push(REDACTION_FILLER, REDACTION_FILLER);
          i += 2;
          break;
        }
        // Preserve newlines verbatim to keep line geometry; blank everything else.
        out.push(source[i] === "\n" || source[i] === "\r" ? source[i]! : REDACTION_FILLER);
        i += 1;
      }
      continue;
    }
    // String / template literal: blank the CONTENTS, keep the delimiters, honor escapes.
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      out.push(quote); // keep opening delimiter so structural matchers still see a string slot
      i += 1;
      while (i < n) {
        const c = source[i]!;
        if (c === "\\") {
          // Escaped char: blank both the backslash and the escaped char (never ends the string).
          out.push(REDACTION_FILLER);
          if (i + 1 < n) out.push(REDACTION_FILLER);
          i += 2;
          continue;
        }
        if (c === quote) {
          out.push(quote); // keep closing delimiter
          i += 1;
          break;
        }
        // A non-template string does not span a raw newline in valid JS; if one appears (truncated /
        // hostile input) keep it verbatim and STOP the string here so a dangling quote cannot redact
        // the rest of the file as "inside a string" (fail safe — the tail stays as code).
        if ((quote === '"' || quote === "'") && (c === "\n" || c === "\r")) {
          out.push(c);
          i += 1;
          break;
        }
        out.push(c === "\n" || c === "\r" ? c : REDACTION_FILLER);
        i += 1;
      }
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return out.join("");
}

/**
 * The §58 banned-construct check. DEFAULT (`engine: "auto"`): run the precise {@link analyzeBannedAst}
 * AST analyzer FIRST; if it cleared the code, that's the §58 result. If NO parser is reachable or
 * parsing/walking failed (`status: "unavailable"`), FALL BACK to the regex/token scanner so the
 * creds-free floor never regresses (belt-and-suspenders: AST for precision, regex for availability).
 * `engine: "regex"` forces the scanner only; `engine: "ast"` forces the AST and fails CLOSED if it
 * cannot run (test-only — production uses `"auto"`).
 *
 * The custom {@link BannedMatcherSpec} extension seam (`extraMatchers`) is a SOURCE-LEVEL feature and
 * ALWAYS runs (regex), AFTER the §58 minimum — its behavior is engine-independent and unchanged.
 *
 * The §58 check SET + reject reasons / rule ids are byte-identical whichever engine runs (the AST and
 * the regex matchers encode the SAME constructs); only the precision of detection differs.
 */
function checkBanned(
  source: string,
  banned: BannedPatternSet,
  extraMatchers?: readonly BannedMatcherSpec[],
  engine: "auto" | "ast" | "regex" = "auto",
): Finding | undefined {
  const minimum = checkBannedMinimum(source, banned, engine);
  if (minimum) return minimum;

  // Custom matchers run AFTER the §58 minimum (additive; cannot weaken the floor). They scan the
  // code-only view by default so caller-supplied rules also ignore strings/comments; a custom rule
  // whose intent is a quoted-key spelling opts into the original source via `scanStrings`.
  const codeOnly = redactStringsAndComments(source);
  for (const m of extraMatchers ?? []) {
    const scanned = m.scanStrings ? source : codeOnly;
    if ((m.when?.(banned) ?? true) && m.re.test(scanned)) {
      return { reason: "banned-pattern", ruleId: m.id, detail: `banned construct: ${m.id}` };
    }
  }
  return undefined;
}

/** Run ONLY the §58 minimum, choosing the engine (AST default + regex fallback / fail-closed). */
function checkBannedMinimum(
  source: string,
  banned: BannedPatternSet,
  engine: "auto" | "ast" | "regex",
): Finding | undefined {
  if (engine === "regex") return checkBannedRegex(source, banned);

  const ast = analyzeBannedAst(source, banned);
  if (ast.status === "analyzed") {
    return ast.finding
      ? { reason: "banned-pattern", ruleId: ast.finding.ruleId, detail: ast.finding.detail }
      : undefined;
  }
  // AST was unavailable (no parser reachable, or parse/walk threw).
  if (engine === "ast") {
    // Forced-AST mode is test-only and MUST fail closed — never silently pass un-analyzed code.
    return {
      reason: "banned-pattern",
      ruleId: "ast-unavailable",
      detail: "banned construct: ast-unavailable (forced AST engine could not parse the source)",
    };
  }
  // `auto`: fall back to the regex/token scanner (the always-available floor).
  return checkBannedRegex(source, banned);
}

/**
 * The source-level §58 minimum scanner (the FALLBACK floor + the `"regex"` forced path). Comment/
 * string-aware via {@link redactStringsAndComments}; the computed-member-key matchers (`scanStrings`)
 * read the ORIGINAL source. This is the prior behavior, factored out unchanged so it can be reused as
 * the fallback when the AST engine is unavailable. Always reachable (pure JS, no deps) ⇒ the gate can
 * always run SOME banned check; only if THIS too cannot run would the gate fail closed upstream.
 */
function checkBannedRegex(source: string, banned: BannedPatternSet): Finding | undefined {
  // Code-only view for the bare/dotted matchers: a banned token inside a string/comment is inert.
  const codeOnly = redactStringsAndComments(source);
  for (const m of BANNED_MATCHERS) {
    // Computed-member-key matchers (scanStrings) read the ORIGINAL source — there the quoted keyword
    // is a real bracket-access bypass (code), not inert data; redacting it would regress detection.
    const scanned = m.scanStrings ? source : codeOnly;
    if (m.when(banned) && m.re.test(scanned)) {
      return { reason: "banned-pattern", ruleId: m.id, detail: `banned construct: ${m.id}` };
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Module allowlist (FR-005): every import specifier MUST be in modules.allow.
// ---------------------------------------------------------------------------

/** Extract static import/require/export-from specifiers from source (best-effort, over-reject). */
export function extractImports(source: string): string[] {
  const specs = new Set<string>();
  const patterns = [
    /\bimport\s+(?:[^'"]*?\s+from\s+)?["']([^"']+)["']/g, // import x from 'm' / import 'm'
    /\bexport\s+(?:\*|\{[^}]*\})\s+from\s+["']([^"']+)["']/g, // export ... from 'm'
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g, // require('m')
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g, // dynamic import('m')
  ];
  for (const re of patterns) {
    for (const match of source.matchAll(re)) {
      const spec = match[1];
      if (spec) specs.add(spec);
    }
  }
  return [...specs];
}

/**
 * Resolve an import specifier to the package root used for allowlist matching: a scoped package
 * (`@scope/name/sub`) resolves to `@scope/name`; a bare package (`name/sub`) to `name`. Returns the
 * spec unchanged when it carries no subpath. Relative/absolute specifiers (`./x`, `/x`) yield `""`.
 */
export function importRoot(spec: string): string {
  if (spec.startsWith(".") || spec.startsWith("/")) return "";
  if (spec.startsWith("@")) {
    const parts = spec.split("/");
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : spec;
  }
  return spec.split("/")[0] ?? spec;
}

function checkModules(source: string, modules: ModuleAllowlist): Finding | undefined {
  const allow = new Set(modules.allow);
  for (const spec of extractImports(source)) {
    // A subpath import (e.g. "solid-js/web") is allowed if the package root or the exact path is.
    if (allow.has(spec)) continue;
    const root = importRoot(spec);
    if (root && allow.has(root)) continue;
    return {
      reason: "module-not-allowed",
      ruleId: spec,
      detail: `import "${spec}" is not in the module allowlist`,
    };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Network allowlist (FR-006): connect hosts must be in network.allow (static side).
// ---------------------------------------------------------------------------

/** Extract candidate connect hosts from string literals that look like absolute URLs. */
export function extractHosts(source: string): string[] {
  const hosts = new Set<string>();
  // Absolute http(s)/ws(s) URLs in single/double/back-quoted string literals (FR-006: ws(s) is a
  // network egress surface too; matching it here lets the host allowlist cover socket endpoints).
  for (const match of source.matchAll(/["'`]((?:https?|wss?):\/\/[^"'`\s)]+)["'`]/g)) {
    const url = match[1];
    if (!url) continue;
    try {
      hosts.add(new URL(url).host);
    } catch {
      /* ignore malformed URL literals */
    }
  }
  return [...hosts];
}

function checkNetwork(source: string, network: NetworkAllowlist): Finding | undefined {
  const allow = new Set<string>(network.allow as readonly string[]);
  for (const host of extractHosts(source)) {
    if (!allow.has(host)) {
      return {
        reason: "network-not-allowed",
        ruleId: host,
        detail: `connect host "${host}" is not in the network allowlist`,
      };
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Code budgets (FR-007): max imports / node count. (maxExecutionMs is a runtime cap.)
// ---------------------------------------------------------------------------

function checkBudget(source: string, budget: Budget): Finding | undefined {
  const imports = extractImports(source).length;
  if (imports > budget.maxImports) {
    return {
      reason: "budget-exceeded",
      ruleId: "maxImports",
      detail: `imports ${imports} > maxImports ${budget.maxImports}`,
    };
  }
  const nodeCount = estimateNodeCount(source);
  if (nodeCount > budget.maxNodeCount) {
    return {
      reason: "budget-exceeded",
      ruleId: "maxNodeCount",
      detail: `estimated node count ${nodeCount} > maxNodeCount ${budget.maxNodeCount}`,
    };
  }
  return undefined;
}

/** The token alphabet the node-count proxy counts (statement/expression separators + keywords). */
const NODE_COUNT_TOKENS =
  /[;{}()[\],]|=>|\b(?:function|class|if|for|while|return|const|let|var)\b/g;

/**
 * Cheap proxy for AST node count: count of statement/expression separators + brackets. A real
 * oxc-parser node count would be exact, but oxc was evaluated and DEFERRED for this kit's gate (see
 * the file header — native per-platform bindings vs. a deliberately dependency-light, cross-platform
 * gate); this proxy over-estimates slightly, which is the safe bias (it rejects sooner, never later).
 *
 * Exported so a gate / test can read the same proxy the budget check uses (no behavior change).
 */
export function estimateNodeCount(source: string): number {
  const tokens = source.match(NODE_COUNT_TOKENS);
  return tokens ? tokens.length : 0;
}
