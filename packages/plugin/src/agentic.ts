/**
 * @ever-zero/plugin — the render-time AGENTIC PRIMITIVES a plugin contributes (027-agentic-primitives).
 *
 * Feature 027 gives the render Agent three OPTIONAL, GATED capabilities (§16b): **Skills**
 * (`SKILL.md` folders, three-level progressive disclosure — §16b.1), **Memory** (`.ever/memory/`
 * via the Anthropic Memory-tool interface — §16b.2), and **Tool-calling** (a budgeted AI SDK 6
 * `ToolLoopAgent` loop — §16b.3). They surface on the Agent through a four-field `GenOpts` extension
 * (`AgenticGenOpts`, E.3 Listing 12), and bind through the kernel as CONTRIBUTIONS via the
 * new `SkillPoint` / `ToolPoint` extension points (FR-017, §32, §48 Table 23).
 *
 * The authoritative shapes are owned by @ever-zero/core (002-core-contracts) — `contracts/
 * agentic-primitives.ts` is the shared contract. @ever-zero/plugin OWNS only the two contribution points
 * and re-exports the authoring types so a plugin author can `defineSkill`/`defineTool` and write
 * `reg.get(ToolPoint).add({ tool })` with full inference. The runner that EXECUTES the loop lives in
 * packages/plugins/provider-ai-sdk (007); the policy-before-execution gate is 016. Grounding stays a
 * SEPARATE contract (RAG/embeddings are NOT folded in — FR-003, §16, Constitution Principle 5).
 *
 * NO vendor dependency lives here (CON-001, Constitution Principle 8): the AI-SDK `tool()` /
 * `stopWhen` / `betaMemoryTool` shapes are mirrored STRUCTURALLY (types only), never imported as a
 * runtime edge.
 *
 * M0 DONE: 027's `packages/core/src/agentic/*` HAS landed, so the agentic AUTHORING TYPES
 * whose shapes are identical to (or a safe `readonly`-widened superset of) core's now `export type {
 * … } from '@ever-zero/core'` instead of being local placeholders — `SkillManifest`, `DisclosureLevel`,
 * `BundledResource`, `SkillBody`, `SkillRef`, `MemoryStore`, `MemoryBackend`, `ToolSource`, `ToolDef`,
 * `StopCondition`, `StepContext`, `StepDirective`, `PrepareStep`, `SkillContribution`, plus the
 * ambient `Prompt` / `ModelRef`. The contribution points (`SkillPoint`/`ToolPoint`) and the authoring
 * helpers (defineSkill/defineTool/StopCondition builders) did NOT change — only the source of the
 * item types did. @ever-zero/core is a dependency of @ever-zero/plugin (not vice-versa), so no import cycle.
 *
 * The shapes that genuinely DIVERGE from core stay LOCAL (re-annotated at each definition with the
 * exact reason, never silently): `ToolSet` / `ToolContribution` keep the `ToolDef<any, any>` variance
 * escape a typed `defineTool(...)` needs (core's `<unknown>`-element versions reject it); `LoopOpts` /
 * `ToolLoop` depend on those + on the open-index `Output`; `Output` / `Delta` are the open-index
 * authoring shapes (core's are a branded `Untrusted<>` plan / a discriminated stream event); and
 * `AgenticGenOpts` is plugin-only (core folds its four fields straight into `GenOpts`, FR-016).
 */

// ---------------------------------------------------------------------------
// M0 RESOLVED: the agentic AUTHORING TYPES whose shapes are IDENTICAL to (or a safe,
// read-only-widened superset of) @ever-zero/core's now re-export from `@ever-zero/core` rather than living as
// local placeholders — `packages/core/src/agentic/*` HAS landed (027). @ever-zero/core is a dependency of
// @ever-zero/plugin (never the reverse), so there is no import cycle. The contribution points
// (SkillPoint/ToolPoint) and the authoring helpers (defineSkill/defineTool/StopCondition builders)
// below do NOT change — only the source of these item types does. The types that genuinely DIVERGE
// from core (ToolSet/ToolContribution's `<any, any>` variance escape; the open-index `Output`/`Delta`
// the loop fake fills) intentionally STAY local and are re-annotated where defined.
// ---------------------------------------------------------------------------

// (1) Skills — SKILL.md, three-level progressive disclosure (§16b.1). Shapes IDENTICAL to core
//     (core adds only `readonly`; authoring is object-literal + read-only, so the widening is safe).
//     `SkillManifest` / `DisclosureLevel` / `BundledResource` / `SkillBody` / `SkillRef`.
// (2) Memory — the Anthropic Memory-tool interface (§16b.2). `MemoryStore` is byte-identical to
//     core's; `MemoryBackend` is core's with `readonly` (safe). Role/layout helpers stay in core.
// (3) Tool-calling — the AI-SDK `tool()` shape (§16b.3). `ToolSource` is identical; `ToolDef<I,O>` is
//     core's with `readonly` on its fields (the generic is preserved, so per-tool inference at the
//     defineTool site is unchanged). `StopCondition` / `StepContext` / `StepDirective` / `PrepareStep`
//     are core's (core adds `readonly` / readonly-arrays; the loop only reads them).
//
// These are IMPORTED (so the local divergent `ToolSet`/`LoopOpts`/`ToolLoop`/`AgenticGenOpts` and the
// authoring helpers below can reference them in-module under `verbatimModuleSyntax`) AND re-exported
// just below so they remain part of @ever-zero/plugin's public authoring surface.
import type {
  // Skills (§16b.1)
  SkillManifest,
  DisclosureLevel,
  BundledResource,
  SkillBody,
  SkillRef,
  // Memory (§16b.2)
  MemoryStore,
  MemoryBackend,
  // Tools (§16b.3) — `ToolDef` is also aliased to `CoreToolDef` for the local <any,any> collections.
  ToolSource,
  ToolDef,
  ToolDef as CoreToolDef,
  // Tool loop terminator + per-step context engineering (§16b.3, §9.1)
  StopCondition,
  StepContext,
  StepDirective,
  PrepareStep,
  // Ambient render input — IDENTICAL to core (`string | StructuredPrompt`); used by `ToolLoop`.
  Prompt,
} from '@ever-zero/core';

// Re-export the shape-compatible core types as @ever-zero/plugin's public authoring surface (M0 resolved).
// `Prompt` / `ModelRef` are re-exported with the rest of the ambient render types further below.
export type {
  SkillManifest,
  DisclosureLevel,
  BundledResource,
  SkillBody,
  SkillRef,
  MemoryStore,
  MemoryBackend,
  ToolSource,
  ToolDef,
  StopCondition,
  StepContext,
  StepDirective,
  PrepareStep,
  Prompt,
};

/**
 * The assembled set of tools available to one render — a HETEROGENEOUS collection of differently
 * typed `ToolDef`s. The element is the erased `ToolDef<any, any>` (matching the AI-SDK `ToolSet`
 * shape, whose element is the variance-erased `Tool`): a concretely-typed `defineTool<{id}>()` must
 * fit alongside tools of other shapes, which only `any`-erasure permits. Per-tool input/output
 * inference is preserved at the `defineTool` authoring site; the collection erases it for storage.
 *
 * (M0) STAYS LOCAL, shape diverges from `@ever-zero/core`: core's `ToolSet` is
 * `Record<string, ToolDef<unknown, unknown>>`, and a concretely-typed `ToolDef<{ id }, { total }>` is
 * NOT assignable to `ToolDef<unknown, unknown>` (its `execute` input is contravariant — `unknown` is
 * not assignable to `{ id }`). Re-exporting core's `ToolSet` would reject every `defineTool(...)`
 * result a plugin author stores here, breaking the public authoring contract. So it is rebuilt on
 * core's re-exported `ToolDef` with the `<any, any>` variance escape preserved (additive, not forked).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ToolSet = Record<string, CoreToolDef<any, any>>;

/**
 * The options for one bounded loop run. `stopWhen` is REQUIRED at the render layer (§9.1, FR-013).
 *
 * (M0) STAYS LOCAL, depends on the divergent local {@link ToolSet}: core's `LoopOpts` types
 * `tools` as core's `<unknown>`-element `ToolSet`, which (as above) cannot hold a concretely-typed
 * `defineTool(...)` result. Core's `LoopOpts` also carries extra render-cache/budget fields the
 * authoring surface does not expose. Kept local over the local `ToolSet` so authoring stays sound.
 */
export interface LoopOpts {
  tools: ToolSet;
  /** REQUIRED so the loop can never thrash unbounded — the SAME budget as the `0` console agent. */
  stopWhen: StopCondition;
  prepareStep?: PrepareStep;
}

/**
 * The AI SDK 6 `ToolLoopAgent` shape: call → execute-tools → feed-results → repeat (§16b.3). The
 * loop ALWAYS ends in a structured `Output` (constrained decoding preserved, FR-015). DECLARED here;
 * EXECUTED in 007-provider-ai-sdk with no vendor edge in this package (CON-001).
 *
 * (M0) STAYS LOCAL, depends on the divergent local {@link Output} (and {@link LoopOpts}):
 * core's `ToolLoop.run` resolves to core's branded `Untrusted<OutputPayload>` `Output`, whereas the
 * authoring/contract surface here uses the open-index `Output` a loop fake can fill directly. Kept
 * local so the two divergent dependencies (Output, LoopOpts) line up.
 */
export interface ToolLoop {
  run(prompt: Prompt, opts: LoopOpts): Promise<Output>;
}

// ---------------------------------------------------------------------------
// The four-field GenOpts extension (E.3 Listing 12) — FR-016
// ---------------------------------------------------------------------------

/**
 * The four agentic fields `GenOpts` gains (and EXACTLY these four — FR-016). The base `GenOpts` is
 * owned by @ever-zero/core (002); this is the delta the render Agent reads. All four are OPTIONAL: a pure
 * deterministic template-fill render uses NONE of them (FR-002, §16b). Grounding is NOT here — it
 * stays a separate `GroundingProvider` contract (FR-003).
 *
 * (M0) STAYS LOCAL, plugin-only by design: @ever-zero/core folds these four fields DIRECTLY into its
 * `GenOpts` (see `core/src/agent/agent-provider.ts`) rather than exposing a standalone delta interface,
 * so there is no `AgenticGenOpts` in core to re-export. This stand-alone four-field delta is the
 * authoring/contract shape `@ever-zero/plugin` ships (data-model §"AgenticGenOpts"); its fields reference the
 * now-core-sourced `SkillRef`/`MemoryStore`/`StopCondition` and the local `ToolSet`.
 */
export interface AgenticGenOpts {
  /** SKILL.md folders, progressive disclosure (§16b.1). */
  skills?: SkillRef[];
  /** `.ever/memory/` via the Anthropic Memory-tool interface (§16b.2). */
  memory?: MemoryStore;
  /** AI-SDK `tool()` defs / MCP servers, joined to the render loop (§16b.3). */
  tools?: ToolSet;
  /** Trajectory budget, e.g. `stepCountIs(N)` (§9.1). */
  stopWhen?: StopCondition;
}

// ---------------------------------------------------------------------------
// Binding: Skills/Tools as CONTRIBUTIONS (§32, §48 Table 23) — FR-017
// (The SkillPoint / ToolPoint extension points themselves live in ./points.ts.)
// ---------------------------------------------------------------------------

/**
 * A SKILL.md skill the render Agent may load. Accumulates on `SkillPoint` ("what else?", §32).
 *
 * (M0) RE-EXPORTED from `@ever-zero/core`: core's `SkillContribution` is `{ readonly skill:
 * SkillRef }`, structurally identical to the prior local placeholder (the `readonly` is a safe
 * widening — the accumulator only reads `.skill`). The `SkillPoint` token in ./points.ts is
 * `ExtensionPoint<SkillContribution>` and is unchanged by the source move.
 */
export type { SkillContribution } from '@ever-zero/core';

/**
 * A `tool()` / MCP tool joined to the render loop. Accumulates on `ToolPoint` ("what else?", §32).
 * Holds the variance-erased `ToolDef<any, any>` (same reason as `ToolSet`): a contribution point
 * stores tools of any input/output shape, so the stored element type must accept all of them.
 *
 * (M0) STAYS LOCAL, shape diverges from `@ever-zero/core`: core's `ToolContribution` is
 * `{ readonly tool: ToolDef<unknown, unknown> }`, which (like core's `ToolSet`) cannot hold a
 * concretely-typed `defineTool<{ id }, { total }>()` result — the contravariant `execute` input
 * makes `ToolDef<{ id }, …>` non-assignable to `ToolDef<unknown, …>`. Re-exporting core's would
 * break `reg.get(ToolPoint).add({ tool })` for any typed tool, so it stays local over core's
 * re-exported `ToolDef` with the `<any, any>` escape preserved (additive, not forked).
 */
export interface ToolContribution {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tool: CoreToolDef<any, any>;
}

// ---------------------------------------------------------------------------
// definePlugin-friendly authoring helpers (typed identity + StopCondition builders).
// These do NO work — like definePlugin, they exist for inference + shape validation.
// ---------------------------------------------------------------------------

/**
 * The open Agent-Skills `name` pattern (lowercase letters, digits, hyphens; 1–64 chars), mirrored
 * from @ever-zero/core (`SKILL_NAME_PATTERN`) as a value so a catalog/discovery step can validate a
 * front-matter `name` BEFORE loading a skill (§16b.1, FR-004) without pulling the core runtime in.
 */
export const SKILL_NAME_PATTERN = /^[a-z0-9-]{1,64}$/;
/** Maximum `SkillManifest.name` length (open-standard, §16b.1) — mirrors @ever-zero/core `SKILL_NAME_MAX`. */
export const SKILL_NAME_MAX = 64;
/** Maximum `SkillManifest.description` length (§16b.1) — mirrors @ever-zero/core `SKILL_DESCRIPTION_MAX`. */
export const SKILL_DESCRIPTION_MAX = 1024;

/** Is `name` a valid open-standard skill name (`/^[a-z0-9-]{1,64}$/`)? Mirrors @ever-zero/core. */
export function isValidSkillName(name: string): boolean {
  return typeof name === 'string' && SKILL_NAME_PATTERN.test(name);
}

/** Is `description` a valid open-standard skill description (non-empty, ≤ 1024 chars)? */
export function isValidSkillDescription(description: string): boolean {
  return (
    typeof description === 'string' &&
    description.length >= 1 &&
    description.length <= SKILL_DESCRIPTION_MAX
  );
}

/**
 * Author a `SkillRef` with full type inference and shape validation. Typed identity: returns its
 * argument unchanged. Use it so `reg.get(SkillPoint).add({ skill: defineSkill(...) })` is checked.
 *
 * The added runtime guards reject a skill that could never be discovered/activated — a missing `id`,
 * a `manifest` whose `name` violates the open Agent-Skills pattern, an empty/over-long `description`,
 * or a non-callable `loadBody` — turning a silent malformed-skill into a clear error at the authoring
 * site (FR-004, §16b.1). A well-formed skill is returned by reference, unchanged.
 *
 * @throws TypeError if `skill` is malformed (bad id / manifest name / description / loadBody).
 *
 * @example
 *   const skill = defineSkill({
 *     id: 'query-postgres',
 *     manifest: { name: 'query-postgres', description: 'Query a Postgres database…' },
 *     loadBody: async () => ({ instructions: '…' }),
 *   });
 */
export function defineSkill(skill: SkillRef): SkillRef {
  if (skill === null || typeof skill !== 'object') {
    throw new TypeError(
      `@ever-zero/plugin: defineSkill(skill) requires a skill object (got ${
        skill === null ? 'null' : typeof skill
      }).`,
    );
  }
  if (typeof skill.id !== 'string' || skill.id.length === 0) {
    throw new TypeError('@ever-zero/plugin: a skill must have a non-empty string `id`.');
  }
  const manifest = skill.manifest as SkillManifest | undefined;
  if (!manifest || !isValidSkillName(manifest.name)) {
    throw new TypeError(
      `@ever-zero/plugin: skill "${skill.id}" has an invalid manifest.name — it must match ${SKILL_NAME_PATTERN.source} (≤ ${SKILL_NAME_MAX} chars).`,
    );
  }
  if (!isValidSkillDescription(manifest.description)) {
    throw new TypeError(
      `@ever-zero/plugin: skill "${skill.id}" has an invalid manifest.description — non-empty and ≤ ${SKILL_DESCRIPTION_MAX} chars.`,
    );
  }
  if (typeof skill.loadBody !== 'function') {
    throw new TypeError(`@ever-zero/plugin: skill "${skill.id}" must provide a \`loadBody()\` function.`);
  }
  return skill;
}

/**
 * Author a `ToolDef` with full type inference (over its input/output) and shape validation. Typed
 * identity: returns its argument unchanged. A tool without `execute` is a stop signal.
 *
 * The added runtime guards reject a tool that could never join the loop — a missing/empty `name`, a
 * missing `inputSchema`, an unknown `source`, or an `execute` that is present but not callable —
 * surfacing the problem at the authoring site rather than mid-render (FR-012). A well-formed tool is
 * returned by reference, unchanged; `execute` is NEVER invoked here (authoring runs nothing).
 *
 * @throws TypeError if `tool` is malformed (bad name / inputSchema / source / execute).
 *
 * @example
 *   const tool = defineTool({
 *     name: 'lookupOrder', source: 'plugin', inputSchema: OrderQuery,
 *     execute: async ({ id }) => db.orders.find(id),
 *   });
 */
export function defineTool<I = unknown, O = unknown>(tool: ToolDef<I, O>): ToolDef<I, O> {
  if (tool === null || typeof tool !== 'object') {
    throw new TypeError(
      `@ever-zero/plugin: defineTool(tool) requires a tool object (got ${
        tool === null ? 'null' : typeof tool
      }).`,
    );
  }
  if (typeof tool.name !== 'string' || tool.name.length === 0) {
    throw new TypeError('@ever-zero/plugin: a tool must have a non-empty string `name`.');
  }
  if (tool.inputSchema === undefined || tool.inputSchema === null) {
    throw new TypeError(`@ever-zero/plugin: tool "${tool.name}" must declare an \`inputSchema\`.`);
  }
  if (!TOOL_SOURCES.includes(tool.source)) {
    throw new TypeError(
      `@ever-zero/plugin: tool "${tool.name}" has an invalid \`source\` "${String(
        tool.source,
      )}" — expected one of ${TOOL_SOURCES.join(' | ')}.`,
    );
  }
  if (tool.execute !== undefined && typeof tool.execute !== 'function') {
    throw new TypeError(
      `@ever-zero/plugin: tool "${tool.name}" has a non-callable \`execute\` (omit it for a stop signal).`,
    );
  }
  return tool;
}

/** The three legal {@link ToolSource} values, as a runtime list (mirrors the `ToolSource` union). */
export const TOOL_SOURCES: readonly ToolSource[] = ['plugin', 'capability', 'wired'];

/**
 * A tool with NO `execute` is a STOP SIGNAL — the model emits the call and the bounded loop ends
 * (§16b.3). Narrows the tool so a runner can treat it as a terminator. Mirrors @ever-zero/core
 * `isStopTool` so authoring code can branch on the same predicate the runner uses (Principle 12).
 */
export function isStopTool<I, O>(tool: ToolDef<I, O>): tool is ToolDef<I, O> & { execute?: undefined } {
  return typeof tool.execute !== 'function';
}

/** The default trajectory budget — `stepCountIs(20)` (§16b.3) — mirrors @ever-zero/core `DEFAULT_STEP_COUNT`. */
export const DEFAULT_STEP_COUNT = 20;

/**
 * The default loop terminator — `stepCountIs(20)` caps the trajectory budget (§9.1, FR-013). The
 * SAME budget the `0` console agent uses (NFR-005). Mirrors the AI SDK `stepCountIs(n)` helper
 * shape without importing the SDK (vendor-free, CON-001).
 *
 * A non-integer / negative / non-finite `n` is rejected: an unbounded or fractional step budget can
 * never terminate a loop correctly, so the guard turns it into a clear authoring-time error instead
 * of an ill-defined loop bound. Every existing caller passes a positive integer, so behavior is
 * unchanged.
 *
 * @throws TypeError if `n` is not a non-negative integer.
 *
 * @example
 *   agent.generate(prompt, { tools, stopWhen: stepCountIs(20) });
 */
export function stepCountIs(n: number): StopCondition {
  if (!Number.isInteger(n) || n < 0) {
    throw new TypeError(
      `@ever-zero/plugin: stepCountIs(n) requires a non-negative integer step budget (got ${String(n)}).`,
    );
  }
  return { kind: 'stepCount', n };
}

/**
 * The default {@link StopCondition} value — `stepCountIs(20)`. A ready-made terminator a caller can
 * pass directly as `stopWhen` (mirrors @ever-zero/core `defaultStopCondition`).
 */
export const defaultStopCondition: StopCondition = stepCountIs(DEFAULT_STEP_COUNT);

/**
 * Terminate the loop when the model emits a call to `name` (mirrors AI SDK `hasToolCall(name)`).
 *
 * @throws TypeError if `name` is not a non-empty string.
 */
export function hasToolCall(name: string): StopCondition {
  if (typeof name !== 'string' || name.length === 0) {
    throw new TypeError('@ever-zero/plugin: hasToolCall(name) requires a non-empty tool name.');
  }
  return { kind: 'hasToolCall', name };
}

/** Terminate the loop when the model signals it is finished (mirrors AI SDK `isLoopFinished()`). */
export function isLoopFinished(): StopCondition {
  return { kind: 'isLoopFinished' };
}

// ---------------------------------------------------------------------------
// Ambient types the render layer owns. M0 RESOLVED for the two that are SHAPE-IDENTICAL to
// @ever-zero/core (`Prompt`, `ModelRef`) — they now re-export from `@ever-zero/core`. The two that DIVERGE
// (`Output`, `Delta`) STAY local and are re-annotated with the concrete divergence: the authoring/
// contract surface here is an OPEN index signature a loop fake can fill, whereas @ever-zero/core's are a
// branded `Untrusted<OutputPayload>` plan and a discriminated `partial | final` stream event — moving
// to those would break `ToolLoop.run(): Promise<Output>` authoring and the contract tests that build
// an `Output` as a plain `{ … }`. Vendor-free either way.
// ---------------------------------------------------------------------------

// `Prompt` (M0 — RE-EXPORTED from `@ever-zero/core`): core's `Prompt` is `string | StructuredPrompt`
// where `StructuredPrompt = { readonly intent: unknown; readonly grounding?: unknown }` — structurally
// IDENTICAL to the prior local placeholder (verified mutually assignable), and the input position of
// the local `ToolLoop`. It is imported + re-exported in the consolidated block at the top of this file
// (so the in-module `ToolLoop` reference resolves under `verbatimModuleSyntax`), not redeclared here.

/**
 * The structured UI plan / json-render IR the loop ends in (constrained decoding; owned by @ever-zero/core).
 *
 * (M0) STAYS LOCAL, shape diverges from `@ever-zero/core`: core's `Output` is the branded
 * `Untrusted<OutputPayload>` (an opaque brand over `{ plan: PlanNode; schema }`), NOT an open record.
 * This package's authoring/contract surface (and the {@link ToolLoop} fake in the test suite) builds
 * an `Output` as a plain object and reads arbitrary keys off it, which the branded payload forbids.
 * Re-exporting core's would break that authoring contract, so the open-index placeholder stays.
 */
export interface Output {
  readonly [key: string]: unknown;
}

/**
 * An incremental streaming delta; a stream terminates in one final `Output` (owned by @ever-zero/core).
 *
 * (M0) STAYS LOCAL, shape diverges from `@ever-zero/core`: core's `Delta` is a discriminated union
 * `{ kind: 'partial'; patch } | { kind: 'final'; output: Output }`, NOT an open record. Swapping to it
 * would force every consumer of this open-index placeholder to narrow on `kind`, a behavioral change
 * to the authoring surface, so it stays local (paired with the divergent local {@link Output}).
 */
export interface Delta {
  readonly [key: string]: unknown;
}

/**
 * The swappable model field — a `ModelRef`, not a separate contract (§34; owned by @ever-zero/core).
 *
 * (M0) RE-EXPORTED from `@ever-zero/core`: core's `ModelRef` is
 * `string | { readonly provider: string; readonly model: string }` — byte-identical to the prior
 * local placeholder. Referenced by the (core-sourced) `StepDirective.model`, so a single shared
 * definition keeps the two in lockstep.
 */
export type { ModelRef } from '@ever-zero/core';
