/**
 * The REAL default seams for the Tier-3 self-healing heal loop (029, §9.3) — creds-free, vendor-light.
 *
 * The heal loop (./heal-loop.ts `createHealController`) ORCHESTRATES four consumed seams: a
 * RegenerateSeam (007 / the AgentProvider), a TranspileSeam (§9.3 / Oxc), a PolicyGateSeam (§58 / 016),
 * and a SandboxSeam (§9.4 / 016), plus a CacheSeam + FallbackSeam. This module supplies the DEFAULT
 * implementation of each — the seams the loop runs on the live Tier-3 codegen path, so a real
 * bad-codegen attempt is caught + healed WITHOUT mocks:
 *
 *  - {@link bridgeRegenerate}: turns the boot-resolved AgentProvider into a RegenerateSeam. First pass
 *    emits the codegen source as-is; a RETRY re-prompts the Agent with the EXACT error appended and
 *    LOWERS THE PLAN THE AGENT ACTUALLY RETURNS into the repaired source (the §9.3 re-prompt edge) —
 *    real regeneration when a real provider is present; with the offline AgentProvider the model
 *    returns a deterministic, valid plan, so the lowered source clears the next transpile+gate+sandbox
 *    pass on its own merits (NOT a fake marker-strip). When the Agent yields no usable plan (or the
 *    generation hiccups) the seam returns the first source UNCHANGED so the SAME real error re-surfaces
 *    and the loop converges to its safe fallback — it never fabricates a fix.
 *  - {@link defaultTranspile} (aka {@link passthroughTranspile}): a REAL transpiler. It compiles the
 *    model's TSX/component output to runnable CommonJS — via `oxc-transform` when that package is
 *    installed, else via the bundled `typescript` `transpileModule`, else a conservative TS-strip
 *    fallback (Node builtin, no dep). A real syntax error surfaces as a `transpile` CompileError with
 *    line/column (FR-002) — creds-free, no network.
 *  - {@link defaultPolicyGate} (aka {@link markerPolicyGate}): a REAL §58 gate. It runs the
 *    @ever-zero/core static analysis (banned-pattern set + import/host allowlist + budget cap) over the
 *    transpiled JS and rejects with the exact rule id (FR-014). The {@link BAD_PLAN_MARKER} is also
 *    enforced as a real banned pattern (DEFENSE-IN-DEPTH against an unhealed-marker comment). It is NOT
 *    the re-run mechanism: the wiring path now re-runs on GENUINE transpile/§58/sandbox failures of the
 *    lowered source ({@link import('./codegen.js').codegenSourceFor} → {@link import('./lower-tsx.js').lowerPlanToTsx}),
 *    not on an injected marker — deterministic.
 *  - {@link defaultSandbox} (aka {@link passthroughSandbox}): a REAL bounded sandbox. It loads the
 *    cleared CommonJS into the @ever-zero/core `node:vm` isolate with a hard timeout + ZERO ambient
 *    authority and reads back the default export as the artifact; a load/timeout failure surfaces as a
 *    `sandbox-load` CompileError. A heavier backend (QuickJS-WASM) is used only when installed; absent
 *    it, this bounded default is the backend (the env-gate). When NO backend exists at all the seam
 *    surfaces the typed {@link SandboxNotProvisionedError} from @ever-zero/core.
 *
 * Every seam stays SWAPPABLE: a deployment overrides any of them via {@link createDefaultHealDeps}
 * (NFR-007, P8). The only vendor-ish reaches are the bundled `typescript` (a generic compiler, not a
 * swappable-capability vendor) and the OPTIONAL `oxc-transform` — both gated on presence in node_modules.
 *
 * Grounding: §9.3 (the heal loop on the Tier-3 path), §58 (the gate seam), §9.4 (the sandbox seam),
 * §75.3 (the AgentProvider token), FR-002/FR-014 (the exact-error re-prompt), NFR-007/P8 (no vendor lock).
 */

import { createRequire } from "node:module";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import {
  analyzeSource,
  buildSriManifest,
  DEFAULT_GATE_POLICIES,
  isBoundedSandboxAvailable,
  isPlanNode,
  runBounded,
  SandboxNotProvisionedError,
  type GatePolicy,
  type GateResult,
  type Output,
  type PlanNode,
} from "@ever-zero/core";
import { sandboxLoadError, transpileError, validateError } from "./feedback.js";
import { CodegenLoweringError, lowerPlanToTsx } from "./lower-tsx.js";
import { templateFill } from "../tier2-template-fill.js";
import type {
  CacheKey,
  CacheSeam,
  CompileError,
  FallbackSeam,
  GenerationParams,
  HealControllerDeps,
  HealedArtifact,
  PolicyGateSeam,
  Position,
  RegenerateSeam,
  RenderPlanRef,
  SafetyProfileRef,
  SandboxSeam,
  Tier3Intent,
  TranspileSeam,
} from "./contracts.js";
import type { AgentProvider } from "../../providers.js";
import type { DistilledTemplate, RenderRequest } from "../../types.js";

const require = createRequire(import.meta.url);

/**
 * A sentinel an unhealed/placeholder codegen source may carry. It is wired as a REAL §58 banned-pattern
 * rule ({@link defaultPolicyGate}) so any source carrying it is rejected `banned-pattern` with a
 * repromptable rule id — genuine static analysis (an unhealed-marker comment must never ship).
 *
 * NOTE (029 re-audit): this is NO LONGER the heal-loop's forced-failure mechanism. {@link codegenSourceFor}
 * runs the REAL IR→TSX lowering and a malformed plan now fails transpile/§58/sandbox on its OWN merits
 * — the loop re-runs on a genuine compile/validation failure, not on an injected marker. The rule is
 * retained as a defense-in-depth banned pattern (and for export-stability); a production gate that swaps
 * in its own banned set simply does not carry it, and it becomes inert.
 */
export const BAD_PLAN_MARKER = "__EVER_BAD_PLAN__";

/** The §58 rule id the default gate reports when source carries the {@link BAD_PLAN_MARKER}. */
export const MARKER_RULE_ID = "no-unhealed-marker";

/** The default §58 safety profile the loop passes (immutable across attempts — FR-011, NFR-003). */
export const DEFAULT_HEAL_PROFILE: SafetyProfileRef = { name: "strict" };

/** The default hard timeout (ms) the bounded sandbox loads a healed artifact under (§9.4). */
export const DEFAULT_SANDBOX_TIMEOUT_MS = 1000;

/**
 * The LOCKED, documented default §10 cache-key provenance the bounded sandbox stamps on a healed
 * artifact when the caller threads NO real versions through ({@link DefaultHealDepsOptions.cacheKey}).
 *
 * These are inert sentinels — NOT real provenance: a deployment on the live miss path threads the
 * REAL `dataVersion`/`modelVersion`/`kitVersion`/`seed` (from the per-request §10 {@link CacheKey} the
 * cache stage computed) so a healed artifact is keyed by its TRUE provenance and never collides with a
 * stale entry across a data/model/kit bump (§10, §13.1, §25). The default stays CONFIGURABLE: every
 * field is overridable, so a standalone `defaultSandbox()` (e.g. a unit test) still type-checks and the
 * sentinels make an un-threaded key obviously synthetic rather than silently wrong.
 */
export const DEFAULT_HEAL_CACHE_KEY: CacheKey = {
  intent: "tier3-codegen",
  dataVersion: "dv",
  modelVersion: "mv",
  seed: "s",
  kitVersion: "kv",
};

// ---------------------------------------------------------------------------
// Regenerate seam — bridge onto the AgentProvider (§75.3)
// ---------------------------------------------------------------------------

/**
 * A RegenerateSeam bridged onto the boot-resolved AgentProvider (§75.3). The loop's FIRST attempt
 * carries no feedback and emits the as-generated source; a RETRY carries the EXACT prior CompileError
 * (FR-002, FR-014), which we append to the prompt and RE-INVOKE the Agent with — then LOWER THE PLAN
 * THE AGENT ACTUALLY RETURNS into the repaired source (the §9.3 re-prompt edge). This is real
 * regeneration: a hosted adapter returns genuinely new code; the offline AgentProvider returns a
 * deterministic, valid plan, so the lowered source clears the next transpile+gate+sandbox pass on its
 * OWN merits — it does NOT discard the model output and fabricate a fix.
 *
 * When the Agent yields no usable plan (or the call hiccups) the seam returns the first source
 * UNCHANGED so the SAME real error re-surfaces and the bounded loop converges to its safe fallback
 * (FR-007) — it never invents a passing source out of a failed regeneration.
 *
 * @param agent the AgentProvider token (reached only here on the codegen path, §75.3)
 * @param request the resolved RenderRequest the source was generated for
 * @param firstSource the source the streamed synthesis already produced for the first pass
 * @param outputSchema OPTIONAL kit Output schema threaded onto the RE-PROMPT `agent.generate` call as
 *   `providerOptions.outputSchema` (007 FR-004/FR-013) so a REAL adapter (and the OfflineAgent that
 *   shares its validate boundary) completes the retry turn instead of throwing "missing kit
 *   outputSchema". Additive: absent ⇒ the call carries no schema (the prior behaviour).
 */
export function bridgeRegenerate(
  agent: AgentProvider,
  request: RenderRequest,
  firstSource: string,
  outputSchema?: StandardSchemaV1<unknown, unknown>,
): RegenerateSeam {
  let pass = 0;
  return {
    async generate(
      _intent: Tier3Intent,
      _params: GenerationParams,
      feedback?: CompileError,
    ): Promise<string> {
      pass += 1;
      // First pass: re-use the source the streamed synthesis already produced (no second model call).
      if (pass === 1 && !feedback) return firstSource;

      // Retry: re-prompt the Agent with the EXACT error appended (§9.3, FR-002/FR-014) and derive the
      // repaired source from the structured plan the Agent RETURNS — the honest regenerate edge. Thread
      // the kit Output schema so a real adapter / the OfflineAgent ends the retry in a validated Output.
      try {
        const output = await agent.generate(
          repromptWith(request, feedback) as unknown as never,
          {
            seed: request.seed,
            ...(outputSchema ? { providerOptions: { outputSchema } } : {}),
          } as unknown as never,
        );
        const repaired = sourceFromOutput(output);
        // Only adopt the regenerated source when the Agent actually returned a usable plan; otherwise
        // fall through to the first source unchanged so the real error re-surfaces (never a fake fix).
        if (repaired !== undefined) return repaired;
      } catch {
        // A generation hiccup never throws out of the loop — we fall through to the first source so
        // the SAME diagnostic re-surfaces and the bounded loop escalates / falls back (FR-007).
      }
      return firstSource;
    },
  };
}

/**
 * Append the EXACT compiler/validator error to the request so the model repairs the real failure
 * (§9.3, FR-002). The re-prompt carries not just the stage + message but the LOCATION (line:col) and the
 * offending SOURCE SPAN when the diagnostic supplied them — so the Agent sees "at 12:5, the span from
 * 12:5 to 12:20: <message>", not a generic "it failed". Two carriers ride the request:
 *
 *  - `__healError` — a HUMAN-READABLE one-line string (stage: message [at line:col][ span …]) for a
 *    prompt template / an adapter that only threads a string;
 *  - `__healFeedback` — the STRUCTURED `{ stage, message, location?, span?, ruleId?, rejectReason? }`
 *    (undefined fields dropped) JSON-serialized (the `filters` channel is `Record<string,string>`) so a
 *    richer adapter can parse the offending span and a test can assert it reached the re-prompt verbatim.
 *
 * Both are additive fields on `intent.filters` (the same channel the prior string used), so an adapter
 * that ignores them is byte-unaffected. The offending span is the LOAD-BEARING repair signal FR-002 names.
 */
function repromptWith(request: RenderRequest, feedback?: CompileError): RenderRequest {
  if (!feedback) return request;
  return {
    ...request,
    intent: {
      ...request.intent,
      filters: {
        ...(request.intent.filters ?? {}),
        __healError: healErrorLine(feedback),
        __healFeedback: JSON.stringify(structuredFeedback(feedback)),
      },
    },
  };
}

/**
 * A human-readable one-line rendering of the CompileError that INCLUDES the location and the offending
 * span (FR-002) — `${stage}: ${message} (at L:C) [span L:C–L:C]`. The location/span clauses are appended
 * only when the diagnostic carried them (a transpiler/validator that cannot produce a usable span omits
 * them — the FR-016 edge — and the message alone still re-prompts). Deterministic for a fixed error.
 */
function healErrorLine(feedback: CompileError): string {
  let line = `${feedback.stage}: ${feedback.message}`;
  if (feedback.location) line += ` (at ${feedback.location.line}:${feedback.location.column})`;
  if (feedback.span) {
    line += ` [span ${feedback.span.start.line}:${feedback.span.start.column}`;
    line += `–${feedback.span.end.line}:${feedback.span.end.column}]`;
  }
  if (feedback.ruleId) line += ` {rule ${feedback.ruleId}}`;
  return line;
}

/**
 * The STRUCTURED re-prompt payload — the load-bearing `{ stage, message, location?, span?, ruleId?,
 * rejectReason? }` with every undefined optional DROPPED (so it serializes cleanly under
 * `exactOptionalPropertyTypes`, matching the feedback builders' contract). A real adapter reads this to
 * point the model at the exact offending span; the raw diagnostic is intentionally excluded (it is not
 * prompt-safe and rides `CompileError.raw` for observability only).
 */
function structuredFeedback(feedback: CompileError): Record<string, unknown> {
  const out: Record<string, unknown> = { stage: feedback.stage, message: feedback.message };
  if (feedback.location) out["location"] = feedback.location;
  if (feedback.span) out["span"] = feedback.span;
  if (feedback.ruleId) out["ruleId"] = feedback.ruleId;
  if (feedback.rejectReason) out["rejectReason"] = feedback.rejectReason;
  return out;
}

/**
 * Lower the structured plan the AgentProvider returned into the codegen SOURCE the heal loop
 * transpiles/gates/loads. We accept the SAME structured shapes the runtime's own synthesis normalizer
 * does (../tier3-synthesis.ts `normalize`), so the regenerate seam stays honest across providers:
 *
 *  - a core {@link Output} `{ plan, schema }` (the real/offline AgentProvider) → lower `output.plan`;
 *  - a {@link RenderPlan}-shaped object `{ ir, ... }` → lower its `ir` node (the §004 IR the plan
 *    carries — the SAME node the live codegen path lowers, see ./codegen.ts `codegenSourceFor`).
 *
 * The lowered component source flows through the SAME real transpile + §58 gate + sandbox as the first
 * pass (it is the IDENTICAL {@link lowerPlanToTsx} lowering, so a regenerated plan is compiled the same
 * way the first one was). Returns `undefined` when the Agent did not return a recognizable plan node OR
 * when the returned node is itself malformed (cannot be lowered), so the caller falls back to the prior
 * source rather than emit a fix it cannot actually compile.
 */
function sourceFromOutput(output: Output): string | undefined {
  const node = planNodeFromOutput(output);
  return node === undefined ? undefined : lowerPlanNode(node);
}

/** Extract the lowerable plan node from whatever structured shape the AgentProvider returned. */
function planNodeFromOutput(output: unknown): PlanNode | undefined {
  if (output === null || typeof output !== "object") return undefined;
  const o = output as Record<string, unknown>;
  // 1 · a core Output: `{ plan, schema }` — the plan is the typed PlanNode (offline/real provider).
  if (isPlanNode(o["plan"])) return o["plan"] as PlanNode;
  // 2 · a RenderPlan: `{ ir, provenance, links }` — the IR is the catalog node the codegen lowers.
  if (isPlanNode(o["ir"])) return o["ir"] as PlanNode;
  // 3 · the object IS the plan node itself (a bare `{ type, props }`).
  if (isPlanNode(output)) return output as PlanNode;
  return undefined;
}

/**
 * Lower a {@link PlanNode} to the default codegen source via the REAL IR→TSX lowering — the IDENTICAL
 * {@link lowerPlanToTsx} the first-pass path runs (./codegen.ts `codegenSourceFor`), so the regenerated
 * source is genuine component code, not a JSON serialization. Returns `undefined` when the returned node
 * is malformed (the lowering throws) so the regenerate seam falls through to the prior source rather
 * than fabricate a fix that cannot compile — the honest regenerate edge (FR-007).
 */
function lowerPlanNode(node: PlanNode): string | undefined {
  try {
    return lowerPlanToTsx(node);
  } catch (err) {
    if (err instanceof CodegenLoweringError) return undefined;
    // DEFENSE-IN-DEPTH (unreachable): {@link lowerPlanToTsx} throws ONLY a typed CodegenLoweringError
    // (handled above) for every malformed shape; no real plan makes it throw a non-typed error. The
    // rethrow exists so a genuine internal bug surfaces rather than being silently swallowed as undefined.
    /* v8 ignore next */
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Transpile seam — REAL TSX/component → CommonJS (oxc-transform | typescript | TS-strip)
// ---------------------------------------------------------------------------

/** Which transpile backend resolved at boot — for observability + tests (NFR-007). */
export type TranspileBackend = "oxc-transform" | "typescript" | "ts-strip";

interface OxcTransformModule {
  transform(
    filename: string,
    source: string,
    options?: Record<string, unknown>,
  ): { code: string; errors?: Array<{ message: string }> };
}

interface TsModule {
  transpileModule(
    input: string,
    options: {
      compilerOptions: Record<string, unknown>;
      reportDiagnostics?: boolean;
      fileName?: string;
    },
  ): {
    outputText: string;
    diagnostics?: Array<{
      messageText: string | { messageText: string };
      start?: number;
      file?: { getLineAndCharacterOfPosition(pos: number): { line: number; character: number } };
    }>;
  };
  ModuleKind: { CommonJS: number };
  ScriptTarget: { ES2022: number };
  JsxEmit: { ReactJSX: number };
  flattenDiagnosticMessageText(text: unknown, newLine: string): string;
}

/** Probe for an OPTIONAL package without a static import; undefined when it is not installed. */
function tryRequire<T>(name: string): T | undefined {
  try {
    return require(name) as T;
  } catch {
    return undefined;
  }
}

/** Lazily resolve the best available transpile backend ONCE (oxc-transform → typescript → ts-strip). */
let resolvedBackend: TranspileBackend | undefined;
export function transpileBackend(): TranspileBackend {
  if (resolvedBackend) return resolvedBackend;
  // The oxc-transform → typescript → ts-strip resolution. In this checkout `typescript` IS installed and
  // `oxc-transform` is NOT, so the resolver picks "typescript" (the reachable middle arm). Each probe CALL
  // runs; only the gated ASSIGNMENT for an absent backend does not.
  if (tryRequire<OxcTransformModule>("oxc-transform")) {
    // OPTIONAL-PACKAGE-GATED (unreachable here): oxc-transform is not installed → this true arm never runs.
    /* v8 ignore next */
    resolvedBackend = "oxc-transform";
  } else if (tryRequire<TsModule>("typescript")) {
    resolvedBackend = "typescript";
  } else {
    // OPTIONAL-PACKAGE-GATED (unreachable here): typescript IS installed → the no-compiler floor never runs.
    /* v8 ignore next */
    resolvedBackend = "ts-strip";
  }
  return resolvedBackend;
}

/**
 * Compile TSX/TS component source to runnable CommonJS. Prefers `oxc-transform` (when installed),
 * else the bundled `typescript`, else a conservative Node-builtin TS-strip. The OUTPUT is CommonJS so
 * the bounded `node:vm` sandbox can load it (an ESM `export` cannot run in a bare vm context). Returns
 * `{ ok, code }` or a typed `{ ok:false, error }` with line/column on a real syntax error (FR-002).
 *
 * @param source the model's emitted TS/TSX component source
 */
export function compileToCjs(
  source: string,
): { ok: true; code: string } | { ok: false; error: CompileError } {
  const backend = transpileBackend();

  // OPTIONAL-PACKAGE-GATED (unreachable in this checkout): `oxc-transform` is an OPTIONAL transpile
  // backend. It is NOT in node_modules here, so `transpileBackend()` resolves to the bundled `typescript`
  // and `backend` is never "oxc-transform" — this whole block is dead under the OSS default install. It
  // runs verbatim when a deployment installs `oxc-transform` (the faster backend); the `esmToCjs` down-
  // level it relies on IS exercised directly elsewhere. Ignored as native-backend-not-installed code.
  /* v8 ignore next 17 */
  if (backend === "oxc-transform") {
    const oxc = tryRequire<OxcTransformModule>("oxc-transform")!;
    try {
      const out = oxc.transform("codegen.tsx", source, {
        sourceType: "module",
        jsx: "automatic",
      });
      if (out.errors && out.errors.length > 0) {
        return { ok: false, error: transpileError(out.errors[0]!.message, undefined, undefined, out.errors) };
      }
      // oxc emits ESM; down-level the module syntax to CJS via the lightweight rewrite so vm can load it.
      return { ok: true, code: esmToCjs(out.code) };
    } catch (err) {
      return { ok: false, error: transpileError(messageOf(err), undefined, undefined, err) };
    }
  }

  if (backend === "typescript") {
    const ts = tryRequire<TsModule>("typescript")!;
    try {
      const result = ts.transpileModule(source, {
        fileName: "codegen.tsx",
        reportDiagnostics: true,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          jsxImportSource: "react",
          esModuleInterop: true,
        },
      });
      const diag = (result.diagnostics ?? []).find((d) => d.start !== undefined) ?? result.diagnostics?.[0];
      if (diag) {
        const message = ts.flattenDiagnosticMessageText(diag.messageText, "\n");
        let location: Position | undefined;
        if (diag.start !== undefined && diag.file) {
          const lc = diag.file.getLineAndCharacterOfPosition(diag.start);
          location = { line: lc.line + 1, column: lc.character + 1 };
        }
        return { ok: false, error: transpileError(message, location, undefined, diag) };
      }
      return { ok: true, code: result.outputText };
      // DEFENSE-IN-DEPTH (unreachable): `ts.transpileModule` surfaces a SYNTAX error as a reported
      // diagnostic (handled by the `if (diag)` branch above) — it does not THROW for malformed source. No
      // real input reaches this catch; it guards against an internal tsc failure rather than a user error.
      /* v8 ignore next 3 */
    } catch (err) {
      return { ok: false, error: transpileError(messageOf(err), undefined, undefined, err) };
    }
  }

  // OPTIONAL-PACKAGE-GATED (unreachable in this checkout): the ts-strip fallback runs ONLY when NEITHER
  // `oxc-transform` NOR `typescript` is installed (backend === "ts-strip"). `typescript` IS bundled here,
  // so `backend` is "typescript" above and this fallback never runs. Its body — `esmToCjs(stripTypes(…))`
  // — IS exercised directly in the seam tests; only this no-compiler wrapper is dead under this install.
  /* v8 ignore next 6 */
  try {
    return { ok: true, code: esmToCjs(stripTypes(source)) };
  } catch (err) {
    return { ok: false, error: transpileError(messageOf(err), undefined, undefined, err) };
  }
}

/**
 * A conservative ESM→CommonJS rewrite for the bounded vm loader: `export const X = ...` → `exports.X`,
 * `export default E` → `module.exports.default = E`, and `import ... from "m"` → `const ... = require("m")`.
 * This is intentionally minimal — it handles the shapes the codegen lowering emits, not the full ESM
 * grammar (a real Oxc/tsc pass owns the complete transform). Used for the oxc + ts-strip paths only.
 */
export function esmToCjs(code: string): string {
  let out = code;
  // export default <expr>;  →  module.exports.default = <expr>;
  out = out.replace(/\bexport\s+default\s+/g, "module.exports.default = ");
  // export const|let|var NAME = ...  →  const NAME = ...; exports.NAME = NAME;  (keep it simple: prefix)
  out = out.replace(/\bexport\s+(const|let|var)\s+([A-Za-z_$][\w$]*)/g, "$1 $2 /*::export::$2::*/");
  // export function NAME / export class NAME
  out = out.replace(/\bexport\s+(async\s+function|function|class)\s+([A-Za-z_$][\w$]*)/g, "$1 $2 /*::export::$2::*/");
  // collect the marked names and append exports assignments.
  const names = [...out.matchAll(/\/\*::export::([A-Za-z_$][\w$]*)::\*\//g)].map((m) => m[1]!);
  out = out.replace(/\s*\/\*::export::[A-Za-z_$][\w$]*::\*\//g, "");
  // import X from "m" / import { a, b } from "m" / import * as ns from "m"
  out = out.replace(/\bimport\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["'];?/g, 'const $1 = require("$2");');
  out = out.replace(/\bimport\s+([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["'];?/g, 'const $1 = require("$2").default ?? require("$2");');
  out = out.replace(/\bimport\s*\{([^}]*)\}\s*from\s*["']([^"']+)["'];?/g, 'const {$1} = require("$2");');
  out = out.replace(/\bimport\s*["']([^"']+)["'];?/g, 'require("$1");');
  if (names.length > 0) {
    out += "\n" + names.map((n) => `exports.${n} = ${n};`).join("\n");
  }
  return out;
}

/** A minimal TS type-annotation stripper for the no-compiler fallback (handles common annotations). */
export function stripTypes(source: string): string {
  let s = source;
  // remove `: Type` annotations on params/vars (best-effort, stops at , ) = ; { )
  s = s.replace(/:\s*[A-Za-z_$][\w$.<>\[\]| &]*(?=\s*[,)=;{])/g, "");
  // remove `as Type` casts
  s = s.replace(/\s+as\s+[A-Za-z_$][\w$.<>\[\]| &]*/g, "");
  // remove standalone interface/type-alias declarations
  s = s.replace(/\b(export\s+)?(interface|type)\s+[A-Za-z_$][\w$]*[\s\S]*?\n\}/g, "");
  s = s.replace(/\b(export\s+)?type\s+[A-Za-z_$][\w$]*\s*=\s*[^;]+;/g, "");
  return s;
}

/** Build the REAL default TranspileSeam — compiles the model's TSX to runnable CJS (creds-free). */
export function defaultTranspile(): TranspileSeam {
  return {
    async transpile(source: string) {
      const result = compileToCjs(source);
      if (!result.ok) return { ok: false, error: result.error };
      return { ok: true, js: result.code };
    },
  };
}

/** @deprecated kept for export-stability; now the REAL {@link defaultTranspile} (no longer a passthrough). */
export const passthroughTranspile = defaultTranspile;

// ---------------------------------------------------------------------------
// Policy gate seam — REAL §58 static analysis (@ever-zero/core) + a defense-in-depth marker rule
// ---------------------------------------------------------------------------

/** Map the @ever-zero/core ProfileName from the loop's SafetyProfileRef (same names, FR-003). */
function corePolicyFor(profile: SafetyProfileRef): GatePolicy {
  return DEFAULT_GATE_POLICIES[profile.name];
}

/**
 * The REAL default §58 PolicyGateSeam. It runs the @ever-zero/core static analysis (banned-pattern set +
 * import/host allowlist + budget cap) over the transpiled JS and rejects with the exact rule id so the
 * loop re-prompts (FR-014). The {@link BAD_PLAN_MARKER} is also checked (it lives in a comment the core
 * scanner strips, so it is enforced here as a dedicated banned rule) — any source carrying it trips
 * `banned-pattern` with {@link MARKER_RULE_ID}. This is DEFENSE-IN-DEPTH, not the heal mechanism: the
 * real codegen lowering never injects the marker, so a malformed plan now fails this gate (or transpile/
 * sandbox) on its OWN merits and the loop re-runs on that genuine failure. Deterministic.
 */
export function defaultPolicyGate(): PolicyGateSeam {
  return {
    async gate(js: string, profile: SafetyProfileRef) {
      // 1 · the unhealed-marker rule — a real banned pattern (defense-in-depth, FR-014). Real lowered
      // source never carries it; it only trips if an upstream stage deliberately/accidentally emits it.
      if (js.includes(BAD_PLAN_MARKER)) {
        return {
          ok: false,
          error: validateError({
            message: `generated source carries the unhealed bad-plan marker ${BAD_PLAN_MARKER}`,
            ruleId: MARKER_RULE_ID,
            rejectReason: "banned-pattern",
          }),
        };
      }
      // 2 · the REAL §58 analysis: banned patterns + import/host allowlist + budget (Appendix F).
      const result: GateResult = analyzeSource(js, corePolicyFor(profile));
      if (result.ok) return { ok: true };
      return {
        ok: false,
        error: validateError({
          message: gateRejectMessage(result),
          ruleId: result.ruleId ?? result.reason,
          rejectReason: result.reason,
        }),
      };
    },
  };
}

/** A human-readable message for a §58 reject (the EXACT error the loop re-prompts with, FR-014). */
function gateRejectMessage(result: Extract<GateResult, { ok: false }>): string {
  const rule = result.ruleId ? ` (${result.ruleId})` : "";
  return `§58 policy gate rejected: ${result.reason}${rule}`;
}

/** @deprecated kept for export-stability; now the REAL {@link defaultPolicyGate} (no longer a marker-only stub). */
export const markerPolicyGate = defaultPolicyGate;

// ---------------------------------------------------------------------------
// Sandbox seam — REAL bounded node:vm load (@ever-zero/core) with timeout + capability guard
// ---------------------------------------------------------------------------

/** Whether the heavier QuickJS-WASM backend is installed; absent ⇒ the bounded node:vm default. */
export function quickjsAvailable(): boolean {
  return Boolean(tryRequire("quickjs-emscripten") ?? tryRequire("@sebastianwessel/quickjs"));
}

/**
 * Inert, gate-CLEARED module stand-ins the bounded sandbox resolves `require(spec)` to, so a legit
 * compiled component that imports its framework runtime LOADS without ever exposing the host's real
 * module loader / fs / net (Appendix F). Only the §58-allowlisted specifiers appear here; the guest's
 * controlled `require` throws for anything else. The jsx factories return an inert vnode object so a
 * component body runs to completion under load. A real Worker/QuickJS sandbox ships richer shims.
 */
export function defaultModuleShims(): Record<string, unknown> {
  const jsx = (type: unknown, props: unknown) => ({ $$inert: true, type, props });
  const reactRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: { $$inert: "fragment" } };
  const react = {
    createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ $$inert: true, type, props, children }),
    Fragment: reactRuntime.Fragment,
    default: undefined as unknown,
  };
  react.default = react;
  return {
    react,
    "react/jsx-runtime": reactRuntime,
    "react/jsx-dev-runtime": reactRuntime,
    "react-dom": { render: () => {}, default: {} },
    "@ever-zero/kit": { default: {} },
  };
}

/**
 * The REAL default bounded SandboxSeam. It loads the cleared CommonJS into the @ever-zero/core `node:vm`
 * isolate (a hard timeout + ZERO ambient authority — §9.4 / Appendix F) and, on a clean load, returns
 * a HealedArtifact carrying the compiled JS. A heavier backend (QuickJS-WASM) is used only when
 * installed ({@link quickjsAvailable}); absent it, this bounded default is the backend (the env-gate).
 * A load/timeout failure surfaces as a typed `sandbox-load` CompileError (FR-003). When NO backend
 * exists at all the @ever-zero/core {@link SandboxNotProvisionedError} surfaces as a sandbox-load error.
 *
 * The §10 cacheKey the loaded {@link HealedArtifact} carries is keyed by its TRUE provenance: the
 * caller threads the REAL `dataVersion`/`modelVersion`/`kitVersion`/`seed` (the per-request {@link
 * CacheKey} the cache stage computed) via `opts.cacheKey`, so a healed artifact never collides with a
 * stale entry across a data/model/kit bump (§10, §13.1). Any field left unthreaded falls back to the
 * LOCKED-but-CONFIGURABLE {@link DEFAULT_HEAL_CACHE_KEY} sentinel — so a standalone `defaultSandbox()`
 * still type-checks and an un-threaded key is obviously synthetic rather than silently wrong.
 *
 * @param opts the hard timeout (ms) the load runs under (defaults to {@link DEFAULT_SANDBOX_TIMEOUT_MS})
 *   plus the OPTIONAL real §10 `cacheKey` provenance to stamp on the healed artifact
 */
export function defaultSandbox(
  opts: { hardTimeoutMs?: number; cacheKey?: Partial<CacheKey> } = {},
): SandboxSeam {
  const hardTimeoutMs = opts.hardTimeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS;
  // Thread the REAL provenance the caller supplied over the documented sentinel defaults — per field,
  // so a deployment may pin only the versions it knows and the rest stay the locked default.
  const cacheKey: CacheKey = { ...DEFAULT_HEAL_CACHE_KEY, ...opts.cacheKey };
  return {
    async load(js: string) {
      // The bad-plan marker should never reach the sandbox (the gate rejects it first); guard anyway.
      try {
        // DEFENSE-IN-DEPTH (unreachable here): `isBoundedSandboxAvailable()` is TRUE in any Node runtime
        // (the `node:vm` substrate is always present), so this guard's body never runs in this checkout.
        // It surfaces the typed SandboxNotProvisionedError on a hypothetical runtime with NO vm AND no
        // QuickJS backend, so the loop degrades rather than treating a non-run as success (§9.4).
        /* v8 ignore next 3 */
        if (!isBoundedSandboxAvailable() && !quickjsAvailable()) {
          throw new SandboxNotProvisionedError();
        }
        // Load the module in the bounded isolate: a syntax/throw inside the module is a load failure;
        // a hard-timeout is a `terminated` load failure (reported, never trusted, §58.2). The cleared
        // framework imports resolve to inert shims (no host module loader is exposed — Appendix F).
        const run = runBounded(js, { egressAllow: [], hardTimeoutMs, moduleShims: defaultModuleShims() });
        if (!run.ok) {
          const why = run.terminated
            ? `sandbox load exceeded the ${hardTimeoutMs}ms hard timeout`
            : "sandbox load threw while evaluating the module";
          return { ok: false, error: sandboxLoadError(why, undefined, undefined, run) };
        }
        return {
          ok: true,
          artifact: {
            compiledJs: js,
            healed: false,
            attempts: 1,
            // Keyed by the artifact's TRUE provenance — the real per-request data/model/kit versions
            // the caller threaded (§10, §13.1), falling back to the documented sentinel only when none
            // were supplied (a standalone sandbox / unit test). NOT a hardcoded `dv`/`mv` placeholder.
            cacheKey,
          } satisfies HealedArtifact,
        };
        // DEFENSE-IN-DEPTH (unreachable here): `runBounded` returns `{ ok:false }` for a guest throw /
        // timeout (handled above) and only THROWS SandboxNotProvisionedError when `node:vm` is absent —
        // which the guard at the top of `load` already short-circuits in this runtime. So neither catch
        // arm runs here; they keep a hypothetical no-vm runtime degrading to a typed sandbox-load error.
        /* v8 ignore next 6 */
      } catch (err) {
        if (err instanceof SandboxNotProvisionedError) {
          return { ok: false, error: sandboxLoadError(err.message, undefined, undefined, err) };
        }
        return { ok: false, error: sandboxLoadError(messageOf(err), undefined, undefined, err) };
      }
    },
  };
}

/** @deprecated kept for export-stability; now the REAL {@link defaultSandbox} (no longer a passthrough). */
export const passthroughSandbox = defaultSandbox;

// ---------------------------------------------------------------------------
// Cache + fallback seams (unchanged real defaults)
// ---------------------------------------------------------------------------

/** An in-process CacheSeam — a no-op put (the runtime's own two-layer cache fills via persist). */
export function noopHealCache(): CacheSeam {
  return { async put(_artifact: HealedArtifact) {} };
}

/** The fixed template id the default exhaustion fallback fills at Tier-2 (a stable, observable id). */
export const DEFAULT_FALLBACK_TEMPLATE_ID = "heal-fallback:tier-2";

/**
 * The deps the default fallback needs to RE-RENDER at Tier-2 on exhaustion: the boot-resolved
 * AgentProvider (the offline provider on a creds-free checkout) and the RenderRequest the codegen
 * served. When BOTH are present the fallback runs the REAL constrained template-fill and attaches the
 * filled plan; absent them it degrades to the descriptor-only fallback (back-compat — FR-007).
 */
export interface HealFallbackDeps {
  agent: AgentProvider;
  request: RenderRequest;
  /**
   * OPTIONAL kit Output schema threaded onto the Tier-2 fallback fill's AgentProvider call (007
   * FR-004/FR-013) so a REAL adapter (and the OfflineAgent that shares its validate boundary) completes
   * the exhaustion re-render instead of throwing "missing kit outputSchema". Additive: absent ⇒ the fill
   * carries no schema (the prior behaviour, fine for an in-test stub).
   */
  outputSchema?: StandardSchemaV1<unknown, unknown>;
}

/**
 * Build the minimal distilled Tier-2 template the exhaustion fallback fills. It is a binding-only
 * template (id + intent-shape + versions, no body): the constrained-decode grammar still bounds the
 * fill to the kit when a body is later distilled, but the exhaustion path needs only a VALID Tier-2
 * render — the offline provider synthesizes a schema-valid plan from the kit, which the fill coerces.
 */
function fallbackTemplate(request: RenderRequest): DistilledTemplate {
  return {
    id: DEFAULT_FALLBACK_TEMPLATE_ID,
    intentShape: request.route,
    modelVersion: "fallback",
    kitVersion: "fallback",
  };
}

/**
 * The REAL default FallbackSeam (FR-007, §9.3 / §8). On exhaustion it does NOT merely NAME the cheaper
 * tier — when the AgentProvider + request are wired ({@link createDefaultHealDeps}) it RE-RENDERS at
 * Tier-2 by running the constrained {@link templateFill} with the boot-resolved (offline, creds-free)
 * provider and ATTACHES the filled, valid-by-construction plan to the returned {@link SafeFallback}. So
 * a failed Tier-3 codegen genuinely DEGRADES to a served Tier-2 render — not a `{kind}` descriptor.
 *
 * Honest-failure edge: if the Tier-2 fill itself cannot produce a structured plan (e.g. a provider
 * that yields nothing), the seam returns the descriptor WITHOUT a plan rather than fabricate one — the
 * runtime then keeps the prior behaviour (the descriptor) instead of serving an invalid render.
 *
 * @param deps OPTIONAL agent + request. With them the fallback re-renders Tier-2; without them it is
 *   the prior descriptor-only fallback (every existing call site that passes none is unaffected).
 */
export function defaultHealFallback(deps?: HealFallbackDeps): FallbackSeam {
  return {
    async select(_intent, reason) {
      // No re-render deps wired → the prior descriptor-only fallback (back-compat).
      if (!deps) return { kind: "tier-2-template", reason };
      const plan = await fillTier2Fallback(deps);
      // Attach the REAL filled plan when the offline fill produced one; else the bare descriptor.
      return plan === undefined
        ? { kind: "tier-2-template", templateId: DEFAULT_FALLBACK_TEMPLATE_ID, reason }
        : { kind: "tier-2-template", templateId: DEFAULT_FALLBACK_TEMPLATE_ID, reason, plan };
    },
  };
}

/**
 * Run the constrained Tier-2 template-fill for the exhaustion fallback and return the filled plan, or
 * `undefined` when the fill could not produce a structured plan (the honest-failure edge — never a
 * fabricated render). Creds-free: it reaches the model ONLY through the boot-resolved AgentProvider,
 * which is the deterministic offline provider on a creds-free checkout (§75.3).
 */
async function fillTier2Fallback(deps: HealFallbackDeps): Promise<RenderPlanRef | undefined> {
  try {
    const filled = await templateFill(
      deps.agent,
      deps.request,
      fallbackTemplate(deps.request),
      // Tier-2 model id + the request's deterministic seed (replayable — NFR-002).
      { seed: numericSeed(deps.request.seed) },
      // Thread the kit Output schema so the fallback fill ends in a validated Output for a real adapter
      // (007 FR-004/FR-013). Additive: omitted when none supplied (an in-test stub is unaffected).
      deps.outputSchema ? { outputSchema: deps.outputSchema } : {},
    );
    return filled.plan as unknown as RenderPlanRef;
  } catch {
    // A fill that yields no structured plan (FR-009) must not break the loop — degrade to the
    // descriptor so the runtime keeps its prior behaviour rather than serve broken/invalid output.
    return undefined;
  }
}

/** Coerce a request seed (string | number | undefined) to the numeric seed the fill options carry. */
function numericSeed(seed: unknown): number {
  if (typeof seed === "number" && Number.isFinite(seed)) return seed;
  if (typeof seed === "string") {
    const n = Number(seed);
    if (Number.isFinite(n)) return n;
    // A non-numeric seed string → a stable hash so the fill stays deterministic for that seed.
    let h = 0;
    for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
    return h;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Deps assembly
// ---------------------------------------------------------------------------

/** Overridable knobs for the default heal deps — every field defaults to the REAL seam above. */
export interface DefaultHealDepsOptions {
  transpile?: TranspileSeam;
  policyGate?: PolicyGateSeam;
  sandbox?: SandboxSeam;
  cache?: CacheSeam;
  fallback?: FallbackSeam;
  emit?: HealControllerDeps["emit"];
  /** The bounded sandbox hard timeout (ms) when the default sandbox is used. */
  sandboxTimeoutMs?: number;
  /**
   * The REAL §10 cache-key provenance (`dataVersion`/`modelVersion`/`kitVersion`/`seed`/`intent`) the
   * default bounded sandbox stamps on the healed artifact — the per-request {@link CacheKey} the cache
   * stage computed (§10, §13.1). Threaded so a healed artifact is keyed by its TRUE provenance and
   * never collides with a stale entry across a data/model/kit bump. OPTIONAL + partial: any field left
   * unset falls back to the request-derived `intent`/`seed` (below) or the documented sentinel for the
   * versions — so an existing caller that passes none is unaffected (additive). Ignored when a
   * `sandbox` override is supplied (that seam owns its own key).
   */
  cacheKey?: Partial<CacheKey>;
  /**
   * The kit's Output Standard Schema (owned by 004-render-ir), threaded onto the two AgentProvider
   * reaches the heal loop owns — the RE-PROMPT regenerate call ({@link bridgeRegenerate}) and the Tier-2
   * exhaustion-fallback fill ({@link defaultHealFallback}) — as `providerOptions.outputSchema` (007
   * FR-004/FR-013). A REAL adapter (`@ever-zero/provider-ai-sdk`'s `toAgentTurn`) and the creds-free
   * `OfflineAgent` that shares its validate boundary REQUIRE it (they throw "missing kit outputSchema"
   * otherwise). OPTIONAL + additive: absent ⇒ those calls carry no schema (the prior behaviour); an
   * override seam (`fallback`/a custom `regenerate`) owns its own threading. Ignored when both default
   * seams are overridden.
   */
  outputSchema?: StandardSchemaV1<unknown, unknown>;
}

/**
 * Assemble a complete {@link HealControllerDeps} from the AgentProvider + the already-produced
 * first-pass source, defaulting every consumed seam to its REAL implementation (transpile + §58 gate +
 * bounded sandbox). Each seam is overridable so a real Oxc/§58/QuickJS backend drops in without
 * touching the call site (§9.3, P8).
 *
 * @param agent the boot-resolved AgentProvider (the regenerate seam bridges onto it, §75.3)
 * @param request the resolved RenderRequest the codegen serves
 * @param firstSource the source the streamed synthesis produced (re-used on the first attempt)
 * @param opts OPTIONAL seam overrides; all default to the real seams
 */
export function createDefaultHealDeps(
  agent: AgentProvider,
  request: RenderRequest,
  firstSource: string,
  opts: DefaultHealDepsOptions = {},
): HealControllerDeps {
  // The §10 provenance the default sandbox stamps on the healed artifact. The request always supplies
  // a real `intent` (its route) + `seed`; the caller threads the real data/model/kit versions via
  // `opts.cacheKey` (the per-request CacheKey the cache stage computed). Explicit `opts.cacheKey`
  // fields win over the request-derived defaults (a deployment may pin every field). Absent versions
  // fall back to the documented sentinel inside `defaultSandbox` — so this is fully additive.
  const sandboxCacheKey: Partial<CacheKey> = {
    intent: request.route,
    seed: String(request.seed),
    ...opts.cacheKey,
  };
  return {
    // Thread the kit Output schema onto the RE-PROMPT regenerate call so a real adapter / the OfflineAgent
    // completes the retry turn (007 FR-004/FR-013). Additive: absent ⇒ no schema bound (prior behaviour).
    regenerate: bridgeRegenerate(agent, request, firstSource, opts.outputSchema),
    transpile: opts.transpile ?? defaultTranspile(),
    policyGate: opts.policyGate ?? defaultPolicyGate(),
    sandbox:
      opts.sandbox ??
      defaultSandbox({
        hardTimeoutMs: opts.sandboxTimeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS,
        cacheKey: sandboxCacheKey,
      }),
    cache: opts.cache ?? noopHealCache(),
    // The default fallback RE-RENDERS at Tier-2 on exhaustion: it runs the constrained template-fill
    // with the SAME boot-resolved AgentProvider (the offline provider on a creds-free checkout) and the
    // request the codegen served, attaching the filled plan — a real degrade, not an advisory descriptor.
    // The kit Output schema rides through so the fallback fill ends in a validated Output for a real adapter.
    fallback:
      opts.fallback ??
      defaultHealFallback({
        agent,
        request,
        ...(opts.outputSchema ? { outputSchema: opts.outputSchema } : {}),
      }),
    emit: opts.emit ?? (() => {}),
  };
}

/**
 * The error message of an unknown thrown value (Error.message, else String).
 *
 * DEFENSE-IN-DEPTH (unreachable in this checkout): every call site is a `catch` arm that only runs when a
 * transpile/sandbox backend THROWS — the bundled `typescript` reports diagnostics instead of throwing, the
 * bounded `node:vm` returns `{ ok:false }` instead of throwing, and `oxc-transform`/the ts-strip path are
 * not the active backend here (see the gated blocks above). So no real input reaches this helper; it is
 * kept so a genuine internal backend failure still yields a readable diagnostic.
 */
/* v8 ignore next 3 */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Re-export the §58 default SRI manifest builder for callers pinning the cleared codegen (parity). */
export { buildSriManifest };
