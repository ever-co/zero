/**
 * The default §58 PolicyGate — a creds-free, deterministic static-analysis gate.
 * @ever-zero/core · packages/core/src/policy/gate-default.ts
 *
 * Feature 016-policy-gate. The full §58 gate (the stricter gate in `@ever-zero/kit-html`)
 * is the production owner; THIS module supplies the REAL default the framework runs creds-free, with
 * NO vendor dependency (no Oxc, no Zod-as-hard-dependency). It performs the three
 * checks §58 / Appendix F (the threat model) require, deterministically, over the {@link GeneratedCode}
 * source BEFORE any compile/execution (Constitution P6 — nothing executes until the gate clears):
 *
 *  1. BANNED-PATTERN static analysis — reject ambient-authority escapes (`eval`, `Function(...)`,
 *     `import(...)` dynamic loaders, `process`/`require`/`globalThis` reach-arounds, prototype-pollution
 *     `__proto__`/`constructor.prototype` writes, `child_process`/`fs`/`net` node reach) — the
 *     "generated code must not gain ambient authority" rule (Appendix F).
 *  2. IMPORT + HOST ALLOWLIST — every `import`/`require` module specifier and every URL host the
 *     source references must be in the profile's allowlist; an off-allowlist module/host is rejected
 *     `module-not-allowed` / `network-not-allowed` (FR-006/007).
 *  3. BUDGET CAPS — the source's size (a proxy for the compile/exec budget §76.5) must be under the
 *     profile cap; an over-budget unit is rejected `budget-exceeded` (FR-013).
 *
 * The checks are PURE + DETERMINISTIC (same input → same GateResult, Principle 3): no clock, no
 * randomness, no I/O. The analysis is intentionally conservative (a lexical/structural scan, not a
 * full parser) — it is the framework FLOOR a stricter gate sits on top of, never a
 * replacement for it. `strict ⊇ balanced ⊇ trusted` (FR-003): `trusted` relaxes the allowlists and
 * raises the budget, but NEVER drops below the {@link AbsoluteFloor} (the banned-pattern set always
 * applies — even `trusted` may not `eval`).
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, parse as parsePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { Untrusted } from "../untrusted.js";
import { unwrap } from "../untrusted.js";
import type {
  GateContext,
  GateResult,
  GeneratedCode,
  PolicyGate,
  ProfileName,
  RejectReason,
  SafetyProfile,
  Sri,
  SriManifest,
} from "./gate.js";
import { makeSri } from "./gate.js";

// ---- the analysis policy (the §58 membership the default carries) ----------

/**
 * The banned-pattern rule set — the ambient-authority escapes NO profile (not even `trusted`) may
 * use (Appendix F). Each rule is a precompiled regex + the rule id the {@link GateReject} reports and
 * the heal loop re-prompts with (FR-014). Deterministic: a fixed, ordered list.
 */
export interface BannedRule {
  readonly id: string;
  readonly pattern: RegExp;
  readonly reason: RejectReason;
  /**
   * Scan this rule against the COMMENT-stripped code (string literals PRESERVED) instead of the
   * fully-stripped code. Needed for the dynamic-loader rules, which must SEE a `require("literal")`
   * argument to tell a static (allowlist-checked) specifier from a dynamic (banned) one. Defaults to
   * the fully-stripped scan (so an ordinary banned token inside a string is never a false positive).
   */
  readonly scanWithStrings?: boolean;
}

/** The default banned-pattern set — the floor that always applies (Appendix F threat model). */
export const DEFAULT_BANNED_RULES: readonly BannedRule[] = [
  // Direct dynamic-eval escapes.
  { id: "no-eval", pattern: /\beval\s*\(/, reason: "banned-pattern" },
  { id: "no-function-constructor", pattern: /\bnew\s+Function\s*\(/, reason: "banned-pattern" },
  { id: "no-function-call", pattern: /\bFunction\s*\(/, reason: "banned-pattern" },
  // Dynamic module loaders the static import allowlist cannot see: a NON-literal argument (a computed
  // specifier) is the ambient-authority escape. A static `import("./x")` / `require("react")` with a
  // STRING-LITERAL argument is subject to the import ALLOWLIST instead (extractModuleSpecifiers sees
  // it), not the banned floor — so a transpiled CJS `require("react/jsx-runtime")` is allowlist-checked,
  // while `require(userInput)` / `import(expr)` is banned outright.
  { id: "no-dynamic-import", pattern: /\bimport\s*\(\s*(?!["'])/, reason: "banned-pattern", scanWithStrings: true },
  { id: "no-require", pattern: /\brequire\s*\(\s*(?!["'])/, reason: "banned-pattern", scanWithStrings: true },
  // Ambient host reach-arounds.
  { id: "no-process", pattern: /\bprocess\s*\.\s*(env|binding|exit|mainModule|dlopen)\b/, reason: "banned-pattern" },
  { id: "no-global-this-reach", pattern: /\bglobalThis\s*\[/, reason: "banned-pattern" },
  { id: "no-global-process", pattern: /\bglobal\s*\.\s*process\b/, reason: "banned-pattern" },
  // Prototype pollution.
  { id: "no-proto-write", pattern: /\b__proto__\s*[:=]/, reason: "banned-pattern" },
  { id: "no-constructor-proto", pattern: /\bconstructor\s*\.\s*prototype\b/, reason: "banned-pattern" },
  // Node capability reach (these are also caught by the import allowlist, but flagged structurally).
  { id: "no-child-process", pattern: /\bchild_process\b/, reason: "banned-pattern" },
  { id: "no-node-fs-reach", pattern: /\b(?:node:)?fs\s*\.\s*(readFileSync|writeFileSync|unlink|rmSync)\b/, reason: "banned-pattern" },
] as const;

/** The §58 membership a profile carries: allowlists + the budget cap (the full 016 surface). */
export interface GatePolicy {
  /** The banned-pattern rule set (always applied — the floor, Appendix F). */
  readonly banned: readonly BannedRule[];
  /** The permitted bare/`node:`/scoped import module specifiers (exact OR namespace prefix). */
  readonly allowedModules: readonly string[];
  /** The permitted network hosts an emitted URL may reference (FR-006). */
  readonly allowedHosts: readonly string[];
  /** The max source byte length — a proxy for the §76.5 compile/exec budget (FR-013). */
  readonly maxSourceBytes: number;
}

/**
 * The built-in profile policies, ordered by strictness (FR-003): `strict ⊇ balanced ⊇ trusted`.
 * `trusted` relaxes the allowlists + raises the budget; it NEVER drops the banned-pattern floor.
 */
export const DEFAULT_GATE_POLICIES: Readonly<Record<ProfileName, GatePolicy>> = {
  strict: {
    banned: DEFAULT_BANNED_RULES,
    allowedModules: ["react", "react/jsx-runtime", "react/jsx-dev-runtime"],
    allowedHosts: [],
    maxSourceBytes: 64 * 1024,
  },
  balanced: {
    banned: DEFAULT_BANNED_RULES,
    allowedModules: [
      "react",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "react-dom",
      "@ever-zero/kit",
    ],
    allowedHosts: [],
    maxSourceBytes: 256 * 1024,
  },
  trusted: {
    banned: DEFAULT_BANNED_RULES,
    allowedModules: ["*"], // any module specifier; the banned-pattern floor still applies
    allowedHosts: ["*"], // any host; gate-before-execution still holds
    maxSourceBytes: 1024 * 1024,
  },
};

// ---- the analysis (pure, deterministic) ------------------------------------

/** Strip line + block comments and string/template literals so a pattern scan sees real code only. */
export function stripNonCode(source: string): string {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i]!;
    const c2 = source[i + 1];
    // line comment
    if (c === "/" && c2 === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    // block comment
    if (c === "/" && c2 === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    // string / template literal — replace the body with spaces (preserve length-ish, drop content)
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      out += " ";
      i++;
      while (i < n) {
        const d = source[i]!;
        if (d === "\\") {
          i += 2;
          continue;
        }
        if (d === quote) {
          i++;
          break;
        }
        out += " ";
        i++;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/**
 * Strip line + block comments ONLY (preserve string literals). Module-specifier + host extraction
 * needs the string CONTENTS (the specifier IS a string literal), so they cannot run on the fully
 * stripped code; stripping comments still prevents a commented-out import line from being counted.
 */
export function stripComments(source: string): string {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i]!;
    const c2 = source[i + 1];
    if (c === "/" && c2 === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && c2 === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    // pass string/template literals through UNCHANGED (we need their contents).
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      out += c;
      i++;
      while (i < n) {
        const d = source[i]!;
        out += d;
        if (d === "\\") {
          if (i + 1 < n) out += source[i + 1];
          i += 2;
          continue;
        }
        i++;
        if (d === quote) break;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Extract every static import/export module specifier (the `from`-clause string) + `require(...)`. */
export function extractModuleSpecifiers(code: string): string[] {
  const specs: string[] = [];
  const fromRe = /\bfrom\s*["']([^"']+)["']/g;
  const bareImportRe = /\bimport\s*["']([^"']+)["']/g;
  const requireRe = /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const re of [fromRe, bareImportRe, requireRe]) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(code)) !== null) {
      if (m[1]) specs.push(m[1]);
    }
  }
  return specs;
}

/** Extract every absolute URL host the source references (http/https/ws/wss). */
export function extractHosts(source: string): string[] {
  const hosts = new Set<string>();
  const urlRe = /\b(?:https?|wss?):\/\/([^/\s"'`)]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(source)) !== null) {
    const host = m[1];
    if (host) hosts.add(host.toLowerCase());
  }
  return [...hosts];
}

/** Whether `spec` is permitted by the allowlist (`"*"` allows all; exact OR namespace prefix). */
function moduleAllowed(spec: string, allow: readonly string[]): boolean {
  if (allow.includes("*")) return true;
  // relative/absolute path imports are never bare-module reaches; they are inert local references.
  if (spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("/")) return true;
  if (allow.includes(spec)) return true;
  // scoped namespace prefix: an allow of "@ever-zero/kit" permits "@ever-zero/kit/whatever".
  return allow.some((a) => a !== "*" && (spec === a || spec.startsWith(`${a}/`)));
}

/** Whether `host` is permitted by the host allowlist (`"*"` allows all). */
function hostAllowed(host: string, allow: readonly string[]): boolean {
  if (allow.includes("*")) return true;
  return allow.includes(host.toLowerCase());
}

/** UTF-8 byte length of a string (the budget proxy is bytes, not code units). */
function byteLength(s: string): number {
  // TextEncoder is available in Node >=18 and every browser; avoids a Buffer dependency.
  return new TextEncoder().encode(s).length;
}

// ---- on-disk version resolution (creds-free, no registry, no network) ------

/**
 * The unresolved-version sentinel. When the resolver cannot find a package on disk (it is not
 * installed, or the specifier is a bare-namespace prefix with no concrete package), the pin keeps
 * this `"0.0.0"` value HONESTLY — it is the explicit "version unknown locally" marker, never a guess.
 */
export const UNRESOLVED_VERSION = "0.0.0";

/**
 * The base directory version resolution walks UP from to find `node_modules`. Defaults to this
 * module's own directory so the walk reaches the package's installed deps (and the workspace root's)
 * exactly as Node's own resolution would. Resolved lazily + memoised so a missing `import.meta.url`
 * (e.g. a CJS interop shim) degrades to `process.cwd()` instead of throwing.
 */
let resolverBaseDir: string | undefined;
function defaultResolverBaseDir(): string {
  if (resolverBaseDir !== undefined) return resolverBaseDir;
  try {
    resolverBaseDir = dirname(fileURLToPath(import.meta.url));
    // Unreachable under ESM: `import.meta.url` is always a valid file URL here, so fileURLToPath never
    // throws; this catch is a defensive fallback for a CJS-interop shim that lacks import.meta.url,
    // which the native-ESM test runtime cannot produce. (vitest 3.x coverage-v8 honors ONLY the
    // single-line `v8 ignore` form directly above the target line.)
    /* v8 ignore next 3 */
  } catch {
    resolverBaseDir = process.cwd();
  }
  return resolverBaseDir;
}

/** A tiny memo so repeated pins of the same specifier do not re-stat the filesystem each time. */
const versionCache = new Map<string, string>();

/**
 * Split a bare module specifier into its PACKAGE name (the `node_modules` directory whose own
 * `package.json` carries the version) and the subpath. `"react/jsx-runtime"` → `"react"`;
 * `"@ever-zero/kit/foo"` → `"@ever-zero/kit"`. Returns `undefined` for a relative/absolute path (never a
 * bare module) or an empty specifier.
 */
export function packageNameOf(spec: string): string | undefined {
  if (!spec || spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("/")) {
    return undefined;
  }
  if (spec.startsWith("@")) {
    const slash = spec.indexOf("/");
    if (slash === -1) return undefined; // a bare "@scope" is not a resolvable package
    const second = spec.indexOf("/", slash + 1);
    return second === -1 ? spec : spec.slice(0, second);
  }
  const slash = spec.indexOf("/");
  return slash === -1 ? spec : spec.slice(0, slash);
}

/**
 * Resolve the REAL on-disk version of `spec` from the installed `node_modules`, creds-free — NO
 * registry, NO network, NO `pnpm install`. Walks `node_modules` directories upward from `baseDir`
 * (this module's dir by default) and reads the package's OWN `package.json` DIRECTLY via
 * `node:fs` — deliberately NOT through `require.resolve`/`import`, because a package's `exports`
 * map often hides `./package.json` (e.g. `@standard-schema/spec`), which would make a resolver
 * built on the module loader fail for exactly the packages we must pin.
 *
 * Returns the package's `version` string when found on disk, or {@link UNRESOLVED_VERSION} when the
 * package is absent — an HONEST sentinel, never a fabricated version. Deterministic for a fixed
 * on-disk tree (Principle 3): the same installed layout always yields the same answer. The
 * production gate additionally re-pins over the resolved registry tarball; this default pins the
 * version the local install actually carries, which is what the post-gate sandbox loads.
 */
export function resolveInstalledVersion(spec: string, baseDir: string = defaultResolverBaseDir()): string {
  const pkgName = packageNameOf(spec);
  if (pkgName === undefined) return UNRESOLVED_VERSION;

  const cacheKey = `${baseDir} ${pkgName}`;
  const cached = versionCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const version = readPackageVersion(pkgName, baseDir);
  versionCache.set(cacheKey, version);
  return version;
}

/** Walk `node_modules` dirs upward from `baseDir`, reading the first `pkgName/package.json` found. */
function readPackageVersion(pkgName: string, baseDir: string): string {
  let dir = baseDir;
  const { root } = parsePath(dir);
  // Bound the walk by the filesystem root so a bad baseDir can never loop forever.
  for (;;) {
    const pkgJsonPath = join(dir, "node_modules", ...pkgName.split("/"), "package.json");
    const version = readVersionField(pkgJsonPath);
    if (version !== undefined) return version;
    if (dir === root) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return UNRESOLVED_VERSION;
}

/** Read + parse a package.json's `version`, or `undefined` if the file is missing/malformed. */
function readVersionField(pkgJsonPath: string): string | undefined {
  let raw: string;
  try {
    raw = readFileSync(pkgJsonPath, "utf8");
  } catch {
    return undefined; // not installed at this level — keep walking up.
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) {
      const v = (parsed as { version?: unknown }).version;
      if (typeof v === "string" && v.length > 0) return v;
    }
  } catch {
    // a malformed package.json is treated as "version unknown" — never a throw on the gate path.
  }
  return undefined;
}

/**
 * A frozen, reviewable {@link SriManifest} pinned over the cleared deps. The default gate pins the
 * import specifiers it CLEARED, each with a REAL SHA-384 SRI digest ({@link computeSri}, `node:crypto`,
 * creds-free) over the deterministic CANONICAL PIN string (`name@version`) — the supply-chain
 * identity the gate cleared — so it is a genuine cryptographic content hash, stable across runs
 * (Principle 3), and verifiable: re-digesting the same pin yields the same `sha384-...`.
 *
 * Version RESOLUTION is creds-free here: {@link resolveInstalledVersion} reads the REAL version from
 * the on-disk `node_modules` (no registry, no network), so the pin is MEANINGFUL — it names the exact
 * version the local install carries (and that the post-gate sandbox loads). A specifier with no
 * package installed locally keeps the honest {@link UNRESOLVED_VERSION} sentinel; the production gate
 * additionally re-pins over the resolved registry tarball, but the SHAPE is identical (real
 * `sha384-<base64>` SRI) so the Transformer/sandbox consume the manifest unchanged.
 *
 * @param code        the cleared source whose static import specifiers are pinned
 * @param generatedAt the manifest timestamp (defaults to the epoch so the manifest is deterministic)
 * @param baseDir     the directory version resolution walks up from (defaults to this module's dir);
 *                    exposed so tests can point the resolver at a fixture `node_modules` tree.
 */
export function buildSriManifest(
  code: string,
  generatedAt = "1970-01-01T00:00:00.000Z",
  baseDir: string = defaultResolverBaseDir(),
): SriManifest {
  const specs = [...new Set(extractModuleSpecifiers(code))].sort();
  const deps = specs
    .filter((s) => !(s.startsWith("./") || s.startsWith("../") || s.startsWith("/")))
    .map((name) => {
      // Resolve the REAL on-disk version (creds-free); absent packages keep the honest sentinel.
      const version = resolveInstalledVersion(name, baseDir);
      return {
        name,
        version,
        integrity: computeSri(`${name}@${version}`),
      };
    });
  return { generatedAt, deps };
}

/**
 * Compute a REAL Subresource-Integrity digest over `content` (FR-008/009). A genuine SHA-384 hash
 * (`node:crypto`, creds-free, no network) base64-encoded as the standard `sha384-<base64>` SRI form,
 * branded via {@link makeSri}. Deterministic — the same input always yields the same digest
 * (Principle 3) — and verifiable: a consumer re-hashing `content` with SHA-384 + base64 reproduces it
 * exactly. This is the framework default; the production gate digests over the resolved package
 * tarball instead of the canonical pin string, but with the IDENTICAL algorithm + output shape.
 */
export function computeSri(content: string, algorithm: "sha256" | "sha384" | "sha512" = "sha384"): Sri {
  const digest = createHash(algorithm).update(content, "utf8").digest("base64");
  return makeSri(`${algorithm}-${digest}`);
}

// ---- the gate result builder -----------------------------------------------

/** A reject with a typed reason + the rule id the heal loop re-prompts with (FR-014). */
function reject(reason: RejectReason, ruleId: string): GateResult {
  return { ok: false, reason, ruleId };
}

/**
 * Run the three §58 checks over `source` under `policy`. Returns the FIRST reject (transpile-order:
 * banned → modules → hosts → budget) or a {@link GatePass} carrying the pinned manifest. Pure +
 * deterministic. Exposed standalone so the runtime gate seam and tests reuse the exact analysis.
 */
export function analyzeSource(source: string, policy: GatePolicy): GateResult {
  // The banned-pattern scan runs on the FULLY stripped code (comments + string bodies removed) so a
  // banned token mentioned in a comment/string is not a false positive. The import/host extraction
  // runs on the COMMENT-stripped code (string literals preserved) — the specifier IS a string body.
  const codeNoStrings = stripNonCode(source);
  const codeNoComments = stripComments(source);

  // 1 · banned-pattern static analysis (the floor — always applied, even for `trusted`). Most rules
  // scan the string-stripped code (so a banned token inside a string is not a false positive); the
  // dynamic-loader rules scan the comment-stripped code so a static `require("literal")` is exempt.
  for (const rule of policy.banned) {
    const target = rule.scanWithStrings ? codeNoComments : codeNoStrings;
    if (rule.pattern.test(target)) return reject(rule.reason, rule.id);
  }

  // 2 · import allowlist — every static module specifier must be permitted (FR-006).
  for (const spec of extractModuleSpecifiers(codeNoComments)) {
    if (!moduleAllowed(spec, policy.allowedModules)) {
      return reject("module-not-allowed", `module:${spec}`);
    }
  }

  // 3 · host allowlist — every referenced URL host must be permitted (FR-007). Hosts live in STRING
  // literals (a fetch target), so scan the comment-stripped source (strings preserved).
  for (const host of extractHosts(codeNoComments)) {
    if (!hostAllowed(host, policy.allowedHosts)) {
      return reject("network-not-allowed", `host:${host}`);
    }
  }

  // 4 · budget cap — the source size proxy for the §76.5 compile/exec budget (FR-013).
  if (byteLength(source) > policy.maxSourceBytes) {
    return reject("budget-exceeded", "source-too-large");
  }

  return { ok: true, manifest: buildSriManifest(codeNoComments) };
}

// ---- the PolicyGate impl ---------------------------------------------------

/** Options for {@link createDefaultPolicyGate} — override any built-in profile policy (P8, NFR-005). */
export interface DefaultPolicyGateOptions {
  /** Per-profile policy overrides merged over {@link DEFAULT_GATE_POLICIES}. */
  readonly policies?: Partial<Record<ProfileName, Partial<GatePolicy>>>;
}

/** Resolve the effective {@link GatePolicy} for a profile, applying any override (DETERMINISTIC). */
export function resolveGatePolicy(
  profile: SafetyProfile,
  opts: DefaultPolicyGateOptions = {},
): GatePolicy {
  const base = DEFAULT_GATE_POLICIES[profile.name];
  const override = opts.policies?.[profile.name];
  if (!override) return base;
  return {
    banned: override.banned ?? base.banned,
    allowedModules: override.allowedModules ?? base.allowedModules,
    allowedHosts: override.allowedHosts ?? base.allowedHosts,
    maxSourceBytes: override.maxSourceBytes ?? base.maxSourceBytes,
  };
}

/**
 * Construct the REAL default {@link PolicyGate} (016 §58) — creds-free, deterministic, vendor-free.
 * Total: every input yields a Pass or a typed Reject; nothing partially compiles (Constitution P6).
 * The gate is swappable (a production gate replaces it wholesale); this is the framework
 * default the heal loop, the placement axis, and the agentic gate hook all build on.
 *
 * @param opts optional per-profile policy overrides (the allowlists + budget caps)
 */
export function createDefaultPolicyGate(opts: DefaultPolicyGateOptions = {}): PolicyGate {
  return {
    async gate(
      code: Untrusted<GeneratedCode>,
      profile: SafetyProfile,
      _ctx: GateContext,
    ): Promise<GateResult> {
      // unwrap is the sanctioned trust-boundary read; the gate is precisely the place that clears it.
      const generated = unwrap(code);
      const policy = resolveGatePolicy(profile, opts);
      return analyzeSource(generated.source, policy);
    },
  };
}
