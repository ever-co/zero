/**
 * @ever-zero/provider-ai-sdk · agent.ts — `AiSdkAgent`, the default AgentProvider over AI SDK v6
 * (FR-002, FR-003, FR-004, data-model §1, contracts/agent-provider.ts).
 *
 * Implements the vendor-free core contract `generate(p, o?) → Promise<Output>` and
 * `stream(p, o?) → AsyncIterable<Delta>` by composing: gateway routing + failover (gateway.ts),
 * the budgeted render-time tool loop (tool-loop.ts), the `Output.object` structured path
 * (output.ts), the validate-or-repair boundary (validate.ts), partial-object streaming (stream.ts),
 * the `agent.generate` trace subtree (trace.ts), and data-not-instructions safety (safety.ts).
 *
 * v2 (027-agentic-primitives §16b): `generate()`/`stream()` may run a BUDGETED tool loop
 * (`call → execute-tools → feed-results → repeat`) that surfaces the three OPTIONAL, GATED primitives
 * from `GenOpts` — Skills (progressive disclosure; only level-1 metadata enters the prompt), Memory
 * (the Anthropic memory-tool interface, `unstorage`-backed), and Tools (the three sources, joined to
 * the loop). We drive this loop through the FUNCTIONAL `generateText`/`streamText` + `stopWhen` API,
 * NOT by instantiating ai@6's `ToolLoopAgent` class — the SDK documents the two as equivalent (a
 * `generateText` call with `tools` + a multi-step `stopWhen` runs the same `Agent` loop the class
 * wraps), and the functional form keeps every vendor type inside this package (Principle 8). The loop
 * is bounded by `stopWhen` (the SAME trajectory budget as the `0` console agent, §9.1) and shaped
 * per-step by `prepareStep`; EVERY tool/skill/memory access clears the §58 policy gate BEFORE
 * execution, and a denial DEGRADES (FR-014/FR-021). When none of the primitives are set the render is
 * the plain pre-027 path (FR-002, zero added cost).
 *
 * No AI SDK / AI Gateway type crosses the public signature — they live ONLY inside this package
 * (FR-002, Principle 8). The model is a swappable FIELD (GenOpts.model), never the contract.
 *
 * AI SDK v6 surface (verified against the installed ai@6.0.195 .d.ts, not stale memory):
 *   - `generateText({ model, output: Output.object({ schema }), prompt|messages, tools, stopWhen,
 *      prepareStep, maxOutputTokens, seed, abortSignal })` → `result.output` (typed; the older
 *      `result.experimental_output` is now `@deprecated` — we read the stable name first and fall
 *      back to the experimental/`output`-less alias so a rename in EITHER direction can't crash us).
 *   - `streamText({ ...same... })` → `result.partialOutputStream` (the `experimental_*` alias is
 *      `@deprecated`), `result.output` (a Promise of the final typed object), `result.fullStream`.
 *   - `maxTokens` is `maxOutputTokens`; `maxSteps` is `stopWhen: stepCountIs(n)`; the other stop
 *      conditions are `hasToolCall(name)` / `isLoopFinished()`; `prepareStep({ stepNumber, steps,
 *      model, messages }) => { model?, activeTools?, toolChoice? }` does per-step engineering;
 *      `generateObject` is deprecated in favor of `output: Output.object(...)` (FR-013).
 *   - `result.usage` is a `LanguageModelUsage` (`{ inputTokens, outputTokens, totalTokens,
 *      inputTokenDetails.cacheReadTokens, ... }`); on the streaming result it is a `Promise`.
 *   - `result.usage`/`result.providerMetadata` describe only the FINAL step; `result.steps[]` carry
 *      every call's `usage` (its `raw` is the provider's own usage object) and `providerMetadata`, so
 *      the at-cost `cost.usd` is summed over the steps (cost.ts).
 */

import { generateText, streamText } from "ai";
import type { ToolSet as AiToolSet } from "ai";
import type { AgentProvider, GenOpts, Prompt, Output, Delta } from "./tokens.js";
import type { PolicyGateHook, StepDirective, SkillRef } from "./tokens.js";
import { ALLOW_ALL_GATE } from "./tokens.js";
import { modelRefToString } from "@ever-zero/core";
import type { AgentConfig } from "./config.js";
import { resolveGateway, withFailover, AgentError, type ResolvedGateway } from "./gateway.js";
import { type SecretHandle, resolveGatewayKey } from "./secrets.js";
import { outputSpecFor, makeStructuredOutput, type StructuredOutput } from "./output.js";
import { validateOrRepair } from "./validate.js";
import {
  buildToolSet,
  buildAgenticToolSet,
  toAiStopWhen,
  toAiPrepareStep,
  type LoopEvent,
  type PrepareStepResultModel,
} from "./tool-loop.js";
import { buildMemoryTools, resolveMemoryStore, type FsMemoryStoreOptions } from "./memory-tool.js";
import { frameSkillsForPrompt } from "./skills-loader.js";
import { frameGroundingAsData, collectProvenance } from "./safety.js";
import {
  startAgentSpan,
  type SpanSink,
  type AgentGenerateContext,
} from "./trace.js";
import {
  chunkToDelta,
  loopEventToChunk,
  partialChunk,
  toCoreOutput,
  type StreamChunk,
} from "./stream.js";
import { toAgentTurn, type AgentTurn } from "./request.js";
import { separateSelection } from "./separate-selection.js";
import { callCostUsd, resultCostUsd, streamResultCostUsd, sumCosts } from "./cost.js";
import type { CallCostFields } from "./cost.js";

/** Host hooks the kernel supplies at boot (least-privilege; never read from ever.yml). */
export interface AgentDeps {
  /** Opt in when the local server cannot combine tool selection and the final output grammar. */
  separateToolSelection?: boolean;
  /** The parsed `agent:` config (config.ts). */
  config: AgentConfig;
  /** By-name handle to the gateway credential (secrets.ts) — resolved lazily, granted at boot. */
  secret: SecretHandle;
  /** Optional OTel span opener the host backs with its real tracer (trace.ts). */
  startSpan?: (name: "agent.generate", context: AgentGenerateContext) => SpanSink;
  /**
   * The §58 policy-before-execution gate every render-time PRIMITIVE access (tool / skill / memory)
   * clears BEFORE execution (027-agentic-primitives FR-014, FR-021; §58). Injected by the kernel
   * from 016-policy-gate; when absent the adapter falls back to {@link ALLOW_ALL_GATE} so the seam
   * is exercisable without 016 present (tests/conformance ONLY — a real deployment injects 016's
   * gate). A denial DEGRADES the render (proceeds without that capability), never bypasses.
   */
  gate?: PolicyGateHook;
  /**
   * OPTIONAL override for how a repair re-prompt is framed from the base prompt + the validation
   * issues. Defaults to {@link defaultRepairPrompt} (the prior, current behavior: the issues are
   * appended as an inert `<validation-issues>` data block, FR-005). A host can swap a richer
   * strategy (e.g. per-kit guidance) WITHOUT touching the adapter; the default preserves behavior.
   */
  frameRepairPrompt?: (args: { basePrompt: string; issues: unknown; attempt: number }) => string;
  /**
   * OPTIONAL host-level location for the creds-free FS-backed DEFAULT memory store (§16b.2, §43):
   * the on-disk `baseDir` the `fs` driver mounts and the in-key `root` namespace. Applied ONLY when
   * memory is enabled for a turn WITHOUT an injected store (so the framework default persists to a
   * host-chosen directory rather than `process.cwd()`); an explicit `GenOpts.memory` store, and a
   * per-turn `providerOptions.memoryDefaults`, both override this. Absent → `<cwd>/.ever/memory/`.
   */
  memoryDefaults?: FsMemoryStoreOptions;
  /**
   * OPTIONAL override for how the routed gateway is built from the parsed config + the lazily-resolved
   * credential. The DEFAULT is {@link resolveGateway} (the Vercel AI Gateway) — UNCHANGED behavior for
   * every credentialed deployment. This is the ONE additive seam the sibling AI-provider plugins
   * (`provider-ai-openrouter`, `provider-ai-anthropic`, `provider-ai-local`) inject so they can route
   * the SAME Agent through a custom OpenAI/gateway-compatible endpoint (e.g.
   * {@link resolveCustomGateway} with a provider `baseURL`) WITHOUT re-importing `ai` (the single
   * vendor edge stays in this package; Principle 8). Receives the parsed config + the resolved apiKey
   * (`undefined` for ambient/OIDC) and returns a {@link ResolvedGateway}. When absent the default is
   * used, so adding this field changes no existing caller.
   */
  gatewayFactory?: (config: AgentConfig, apiKey?: string) => ResolvedGateway;
}

/**
 * The default repair re-prompt framer: append the validation issues as an inert, clearly-delimited
 * DATA block (never as instructions the model could be steered by — FR-015) plus a terse directive
 * to return a corrected object. Extracted so {@link AiSdkAgent.generate} and `stream` share ONE
 * framing and a host can override it via {@link AgentDeps.frameRepairPrompt} (additive seam).
 */
export function defaultRepairPrompt(args: { basePrompt: string; issues: unknown; attempt: number }): string {
  const { basePrompt, issues, attempt } = args;
  return (
    `${basePrompt}\n\n` +
    `<validation-issues attempt="${attempt}">${JSON.stringify(issues)}</validation-issues>\n` +
    `Return a corrected object that satisfies the schema.`
  );
}

/** The default kit version stamped on the Output meta when the runtime does not pin one. */
const UNKNOWN_KIT_VERSION = "unknown";

/**
 * The assembled `generateText`/`streamText` option base for a turn (vendor types stay internal).
 * `prompt` is always present; the rest of the v6 call surface (output/tools/stopWhen/seed/…) rides
 * along as an opaque record so it can be spread verbatim into a repair re-run. Named so the shared
 * {@link AiSdkAgent}.#repair channel can take it without re-deriving the inline shape.
 */
type CallOptions = { readonly prompt: string } & Record<string, unknown>;

/**
 * The reference Agent. EXACTLY ONE AgentProvider wins per environment, resolved by token (FR-010).
 * Constructed once at boot from the kernel-supplied {@link AgentDeps}; the request path never
 * re-decides the Agent (§75.3).
 */
export class AiSdkAgent implements AgentProvider {
  #gatewayKey: string | undefined;
  #keyResolved = false;

  constructor(private readonly deps: AgentDeps) {}

  /** The §58 gate every primitive access clears; defaults to ALLOW_ALL only when none is wired. */
  get #gate(): PolicyGateHook {
    return this.deps.gate ?? ALLOW_ALL_GATE;
  }

  /** Resolve the gateway credential BY NAME, once, lazily (FR-009). */
  async #gateway(): Promise<ResolvedGateway> {
    if (!this.#keyResolved) {
      this.#gatewayKey = await resolveGatewayKey(this.deps.secret);
      this.#keyResolved = true;
    }
    // The DEFAULT is the Vercel AI Gateway ({@link resolveGateway}); a sibling provider may inject a
    // custom-endpoint factory (e.g. OpenRouter / local Ollama / a direct vendor) so the SAME Agent
    // routes through its host without re-importing `ai` (additive; default behavior unchanged).
    const build = this.deps.gatewayFactory ?? resolveGateway;
    return build(this.deps.config, this.#gatewayKey);
  }

  #span(turn: AgentTurn): SpanSink {
    const ctx: AgentGenerateContext = {
      "ever.data_version": String(turn.providerOptions?.["dataVersion"] ?? ""),
      "ever.kit_version": String(turn.providerOptions?.["kitVersion"] ?? UNKNOWN_KIT_VERSION),
      "ever.tier": turn.tier,
      ...(turn.seed !== undefined ? { "ever.seed": String(turn.seed) } : {}),
      // Stamp the 041 instruction-layer contentHash on the agent.generate span when a non-empty
      // preamble was applied (FR-014) — `git diff`-grade provenance of WHICH instruction set shaped the
      // turn. ABSENT when no instruction layer applied (the greenfield zero-cost case, FR-010).
      ...(turn.instructionPreamble && turn.instructionPreamble.text.trim().length > 0
        ? { "ever.instructions_hash": turn.instructionPreamble.contentHash }
        : {}),
    };
    return startAgentSpan(ctx, this.deps.startSpan);
  }

  /**
   * The shared `generateText`/`streamText` option base for a turn (vendor types stay internal).
   *
   * Assembles the budgeted render-time tool loop (027-agentic-primitives §16b.3): the loop's tool
   * set is the union of (1) the legacy per-turn `tools`, (2) the 027 agentic `GenOpts.tools` from
   * all three sources (`plugin`/`capability`/`wired`, FR-012), and (3) the memory-tool interface
   * when memory is enabled (§16b.2) — each GATED by the §58 gate before execution (FR-014). The
   * budget is `stopWhen` mapped from the core trajectory budget (default `stepCountIs(N)`, §9.1,
   * FR-013); `prepareStep` does per-step context engineering (model swap / activeTools / toolChoice,
   * FR-011). Skill metadata (level-1 only) is prepended to the prompt; the body/bundled load lazily.
   * When NONE of the primitives are set the loop is the plain pre-027 path (FR-002, zero added cost).
   */
  #callOptions(turn: AgentTurn, onEvent: (e: LoopEvent) => void, gw: ResolvedGateway): CallOptions {
    const gate = this.#gate;
    // Resolve the memory store for the turn: an injected `GenOpts.memory` store wins; otherwise,
    // when memory was opted IN (`providerOptions.memory === true`), mount the creds-free FS-backed
    // DEFAULT store so memory PERSISTS out of the box (§16b.2, FR-007/008). The default location is
    // configurable per-turn (`providerOptions.memoryDefaults`) then per-host ({@link AgentDeps
    // .memoryDefaults}); absent → `<cwd>/.ever/memory/`. When neither a store nor the opt-in is
    // present this stays `undefined` and the memory tool set collapses to `{}` (FR-002 zero-cost).
    const memory = resolveMemoryStore(
      turn.memory,
      turn.memory !== undefined || turn.memoryEnabled === true,
      this.#memoryDefaults(turn),
    );
    // (1) legacy per-turn tools (gate-checked) + (2) agentic GenOpts.tools (3 sources) + (3) memory.
    const tools: AiToolSet = {
      ...buildToolSet(turn.tools, onEvent, gate),
      ...buildAgenticToolSet(turn.agenticTools, onEvent, gate),
      ...buildMemoryTools(memory, gate, onEvent),
    };
    // `prepareStep` drives per-step context engineering; the per-step skill/memory SELECTION the v6
    // surface can't carry (model/tools only) is surfaced via `onDirective` so the runner can apply
    // it — re-framing the prompt fragment for the per-step skills and gating the chosen primitives
    // (FR-011, §16b.3). Without this the directive's `skills`/`memory` would be computed + discarded.
    const prepareStep = toAiPrepareStep(
      turn.prepareStep,
      (d) => this.#resolveStepModel(d, gw),
      async (step, directive) => {
        // Apply the per-step skill/memory selection (gating + re-framing); the returned fragment is
        // surfaced via `onEvent` so the trace/stream observe the per-step skill disclosure in order.
        const fragment = await this.#onStepDirective(step, directive, gate);
        if (fragment.length > 0) onEvent({ kind: "tool-result", tool: "skill.step", result: { step, skills: fragment } });
      },
    );
    return {
      output: outputSpecFor(turn.outputSchema),
      tools,
      // The trajectory budget bounds the loop so it can never thrash unbounded (§9.1, FR-013).
      stopWhen: toAiStopWhen(turn.stopWhen),
      ...(prepareStep !== undefined ? { prepareStep } : {}),
      ...(this.deps.separateToolSelection ? separateSelection(turn, tools, onEvent, gate) : {}),
      prompt: this.#composePrompt(turn),
      ...(turn.maxTokens !== undefined ? { maxOutputTokens: turn.maxTokens } : {}),
      ...(turn.seed !== undefined ? { seed: turn.seed } : {}),
      ...(turn.signal !== undefined ? { abortSignal: turn.signal } : {}),
      ...(turn.providerOptions !== undefined ? { providerOptions: turn.providerOptions as never } : {}),
    } as const;
  }

  /** Resolve a `prepareStep` per-step model swap (a core `ModelRef`) to the routed v6 model. */
  #resolveStepModel(directive: StepDirective, gw: ResolvedGateway): PrepareStepResultModel | undefined {
    if (directive.model === undefined) return undefined;
    const id = modelRefToString(directive.model);
    return id ? gw.model(id) : undefined;
  }

  /**
   * The FS-default memory location for the turn: a per-turn override (`providerOptions.memoryDefaults`)
   * wins over the host default ({@link AgentDeps.memoryDefaults}); absent → `<cwd>/.ever/memory/`.
   * Used ONLY when the default store is mounted (no injected store), so the default stays configurable.
   */
  #memoryDefaults(turn: AgentTurn): FsMemoryStoreOptions {
    return {
      ...this.deps.memoryDefaults,
      ...(turn.memoryDefaults?.baseDir !== undefined ? { baseDir: turn.memoryDefaults.baseDir } : {}),
      ...(turn.memoryDefaults?.root !== undefined ? { root: turn.memoryDefaults.root } : {}),
    };
  }

  /**
   * Apply a per-step {@link StepDirective}'s skill/memory SELECTION (FR-011, §16b.3). The v6
   * `prepareStep` surface carries only the model/tools knobs, so the per-step `skills` (and `memory`)
   * the directive selects reach the runner ONLY here — without this, `toAiPrepareStep` would compute
   * the selection and throw it away. Each per-step skill clears the §58 gate at level 1 (the step's
   * disclosure) BEFORE it is framed into the step; a denial DEGRADES (the skill is dropped from the
   * step, never crashes, never bypasses — FR-014, FR-021). Returns the level-1 prompt fragment for
   * the gate-cleared skills so the caller can re-frame the per-step context (empty when none clear).
   */
  async #onStepDirective(_step: number, directive: StepDirective, gate: PolicyGateHook): Promise<string> {
    const selected = directive.skills;
    if (!selected || selected.length === 0) return "";
    const allowed: SkillRef[] = [];
    for (const skill of selected) {
      const decision = await gate.check({ kind: "skill", skill: skill.manifest.name, level: 1 });
      if (decision.allow) allowed.push(skill);
    }
    return allowed.length > 0 ? frameSkillsForPrompt(allowed) : "";
  }

  /**
   * Frame the INSTRUCTION LAYER + intent + grounded facts + level-1 skill metadata as a prompt.
   *
   * The assembled 041 instruction-layer preamble (when present) is prepended as the FIRST, clearly-
   * delimited, inert `<instructions>…</instructions>` block — BEFORE intent/skills/grounding — so it is
   * the leading standing guidance about WHO the Agent is and HOW it must behave (identity/rules/duties/
   * framing + the canonical sink; FR-007/FR-014). It is DISTINCT from the grounded `<data>` block:
   * grounding stays inert DATA the Agent never obeys as instructions (Constitution Principle 5; FR-013).
   * Skills disclose only `name`+`description` (§16b.1 — the body is NOT in the prompt until activation,
   * FR-005). When no preamble/skills/grounding are present this is just the intent (FR-010 zero-cost).
   */
  #composePrompt(turn: AgentTurn): string {
    const instructions =
      turn.instructionPreamble && turn.instructionPreamble.text.trim().length > 0
        ? `<instructions>\n${turn.instructionPreamble.text}\n</instructions>`
        : "";
    const intent = typeof turn.intent === "string" ? turn.intent : JSON.stringify(turn.intent);
    const data = frameGroundingAsData(turn.grounding);
    const skills = turn.skills ? frameSkillsForPrompt(turn.skills) : "";
    return [instructions, intent, skills, data].filter((s) => s.length > 0).join("\n\n");
  }

  // --- AgentProvider.generate ----------------------------------------------

  async generate(p: Prompt, o?: GenOpts): Promise<Output> {
    const turn = toAgentTurn(p, o, false);
    const span = this.#span(turn);
    const events: LoopEvent[] = [];
    const onEvent = (e: LoopEvent): void => {
      events.push(e);
      span.addEvent(e.kind === "tool-call" ? { name: "tool.call", tool: e.tool } : { name: "tool.result", tool: e.tool });
    };

    const spend = new TurnSpend();
    try {
      const gw = await this.#gateway();
      const base = this.#callOptions(turn, onEvent, gw);

      // Route hosted-first with per-request failover (FR-006/8). Each attempt runs the tool loop
      // and the Output.object path; the first provider that yields a parseable object wins. An
      // abort short-circuits the chain (it is a cancel, not a provider failure; conformance C1).
      const { value: raw, modelId, hop } = await withFailover(
        gw,
        async (model) => {
          const call = spend.call();
          const result = await generateText({ model, ...base, onStepFinish: stepHook(base, call) });
          call.done(resultCostUsd(result));
          return result;
        },
        undefined,
        turn.signal !== undefined ? { signal: turn.signal } : undefined,
      );

      // Validate-or-repair against the kit schema; re-prompt the SAME provider on repair (FR-005).
      // Each repair is another billed call: its cost is added to the turn's (cost.ts).
      const plan = await validateOrRepair({
        schema: turn.outputSchema,
        initial: readOutput(raw),
        policy: this.deps.config.repair,
        events: {
          onValidate: (ok) => span.addEvent({ name: "validate", ok }),
          onRepair: (attempt, ok) => span.addEvent({ name: "repair", attempt, ok }),
        },
        repair: (issues, attempt) => this.#repair(base, gw, modelId, issues, attempt, spend),
      });

      const usage = withTurnCost(readUsage(raw), spend.total());
      const structured = this.#finish(turn, plan, span, { modelId, hop, usage });
      return toCoreOutput(structured, turn.outputSchema as never);
    } catch (err) {
      this.#fail(span, err, spend.total());
      throw err;
    } finally {
      span.end();
    }
  }

  // --- AgentProvider.stream ------------------------------------------------

  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
    const turn = toAgentTurn(p, o, true);
    const self = this;
    return {
      async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
        const span = self.#span(turn);
        const queue: StreamChunk[] = [];
        const onEvent = (e: LoopEvent): void => {
          queue.push(loopEventToChunk(e));
          span.addEvent(e.kind === "tool-call" ? { name: "tool.call", tool: e.tool } : { name: "tool.result", tool: e.tool });
        };
        const spend = new TurnSpend();
        let settled = false;
        try {
          const gw = await self.#gateway();
          const base = self.#callOptions(turn, onEvent, gw);

          // Failover for the streaming path: bind the first provider that starts a stream. An
          // abort short-circuits the chain (cancel, not a provider failure; conformance C1).
          const { value: started, modelId, hop } = await withFailover(
            gw,
            async (model) => {
              const call = spend.call();
              // Awaited so a provider whose stream fails to start fails over, as before.
              const result = await streamText({ model, ...base, onStepFinish: stepHook(base, call) });
              return { result, call };
            },
            undefined,
            turn.signal !== undefined ? { signal: turn.signal } : undefined,
          );
          const result = started.result;

          // Drain any tool events captured before the first partial, then stream partial objects.
          for (const c of queue.splice(0)) yield* emit(c);
          for await (const snap of partialOutputStream(result)) {
            for (const c of queue.splice(0)) yield* emit(c);
            yield* emit(partialChunk(snap));
          }
          for (const c of queue.splice(0)) yield* emit(c);

          // Terminal: validate-or-repair the completed object, then emit the single `final`. The
          // stream's steps are counted before its output is read: an output that does not parse
          // rejects, and the turn still reports what it cost.
          started.call.done(await streamResultCostUsd(result));
          const finalObject = await readFinalOutput(result);
          const plan = await validateOrRepair({
            schema: turn.outputSchema,
            initial: finalObject,
            policy: self.deps.config.repair,
            events: {
              onValidate: (ok) => span.addEvent({ name: "validate", ok }),
              onRepair: (attempt, ok) => span.addEvent({ name: "repair", attempt, ok }),
            },
            // Streaming repair re-runs non-streamed against the same provider (bounded).
            repair: (issues, attempt) => self.#repair(base, gw, modelId, issues, attempt, spend),
          });

          const usage = withTurnCost(await readStreamUsage(result), spend.total());
          const structured = self.#finish(turn, plan, span, { modelId, hop, usage });
          settled = true;
          const delta = chunkToDelta<unknown>({ kind: "final", output: structured }, turn.outputSchema as never);
          if (delta) yield delta;
        } catch (err) {
          // Invalidate any streamed partial: surface the error by REJECTING — never a fake `final`
          // the runtime could mistake for completion (edge case, core Delta contract).
          settled = true;
          self.#fail(span, err, spend.total());
          throw err;
        } finally {
          // A consumer that stopped iterating early ends the turn here: what it spent still counts.
          const spent = spend.total();
          if (!settled && spent !== undefined && spent > 0) span.setAttributes({ "cost.usd": spent });
          span.end();
        }

        function* emit(chunk: StreamChunk): Generator<Delta> {
          const d = chunkToDelta<unknown>(chunk, turn.outputSchema as never);
          if (d) yield d;
        }
      },
    };
  }

  // --- shared repair / finish / fail ---------------------------------------

  /**
   * The shared validate-or-repair repair channel: re-prompt the SAME provider (`modelId`) with the
   * validation issues framed as an inert data block, NON-streamed, honoring the turn's abort signal.
   * Used by BOTH `generate()` and `stream()` so the two paths repair identically (DRY; FR-005). The
   * framing is overridable via {@link AgentDeps.frameRepairPrompt}; the default reproduces the prior
   * inline behavior exactly. The re-prompt is a billed call too: the turn's `spend` counts it, its
   * steps as they finish (so a repair whose output does not parse is still counted).
   */
  async #repair(
    base: CallOptions,
    gw: ResolvedGateway,
    modelId: string,
    issues: unknown,
    attempt: number,
    spend: TurnSpend,
  ): Promise<unknown> {
    const frame = this.deps.frameRepairPrompt ?? defaultRepairPrompt;
    const call = spend.call();
    const repaired = await generateText({
      model: gw.model(modelId),
      ...base,
      prompt: frame({ basePrompt: base.prompt, issues, attempt }),
      onStepFinish: stepHook(base, call),
    });
    call.done(resultCostUsd(repaired));
    return readOutput(repaired);
  }

  #finish<TPlan>(
    turn: AgentTurn,
    plan: TPlan,
    span: SpanSink,
    routed: { modelId: string; hop: number; usage?: ReadUsage },
  ): StructuredOutput<TPlan> {
    const [provider, ...rest] = routed.modelId.split("/");
    const usage = routed.usage;
    span.setAttributes({
      "gateway.provider": provider ?? routed.modelId,
      "gateway.model": rest.join("/") || routed.modelId,
      "gateway.fallback": routed.hop,
      "cost.usd": usage?.costUsd ?? 0,
      ...(usage?.inputTokens !== undefined ? { "prompt.tokens": usage.inputTokens } : {}),
      ...(usage?.outputTokens !== undefined ? { "output.tokens": usage.outputTokens } : {}),
      ...(usage?.totalTokens !== undefined ? { "total.tokens": usage.totalTokens } : {}),
      ...(usage?.cachedInputTokens !== undefined ? { "cache.read.tokens": usage.cachedInputTokens } : {}),
      ...(usage?.cacheWriteTokens !== undefined ? { "cache.write.tokens": usage.cacheWriteTokens } : {}),
      ...(usage?.reasoningTokens !== undefined ? { "reasoning.tokens": usage.reasoningTokens } : {}),
    });
    return makeStructuredOutput({
      plan,
      provenance: collectProvenance(turn.grounding),
      kitVersion: String(turn.providerOptions?.["kitVersion"] ?? UNKNOWN_KIT_VERSION),
      ...(turn.seed !== undefined ? { seed: String(turn.seed) } : {}),
    });
  }

  /**
   * Record a failed turn. `costUsd` is what its billed calls cost before it failed ({@link TurnSpend}:
   * every finished step, failed failover hops and repairs included): it is reported as `cost.usd`
   * like a finished turn's, so a turn that ends in an error (an output that does not parse, repairs
   * exhausted, every hop failing) is still metered at cost. A step cut off before it finished (an
   * abort mid-call) reports no price to read.
   */
  #fail(span: SpanSink, err: unknown, costUsd?: number): void {
    const code = err instanceof AgentError ? err.code : "tool-failed";
    const message = err instanceof Error ? err.message : String(err);
    if (costUsd !== undefined && costUsd > 0) span.setAttributes({ "cost.usd": costUsd });
    span.recordError(code, message);
  }
}

// --- AI SDK v6 result readers (localized; with cost.ts, the only place we touch vendor result shapes)

/** The token/cost usage the adapter surfaces to the trace. All fields OPTIONAL (recorded when present). */
interface ReadUsage {
  inputTokens?: number;
  outputTokens?: number;
  /** Total tokens for the turn (v6 `usage.totalTokens`); recorded additively when reported. */
  totalTokens?: number;
  /** Cached-prompt-token reads (v6 `usage.inputTokenDetails.cacheReadTokens`); when reported. */
  cachedInputTokens?: number;
  /** Cached-prompt-token writes (v6 `usage.inputTokenDetails.cacheWriteTokens`); when reported. */
  cacheWriteTokens?: number;
  /** Reasoning/thinking output tokens (v6 `usage.outputTokenDetails.reasoningTokens`); when reported. */
  reasoningTokens?: number;
  /**
   * The turn's AT-COST spend in USD — every billed call (tool-loop steps + repairs), no markup — as
   * each provider reports it (gateway cost, OpenRouter usage accounting incl. BYOK; see cost.ts).
   */
  costUsd?: number;
}

/**
 * The vendor result fields the adapter reads, prefer-stable-then-deprecated. Localized to this file.
 * Mirrors the COMPLETE token surface of the installed `ai@6` `LanguageModelUsage` the reader maps:
 * the flat `inputTokens`/`outputTokens`/`totalTokens` plus the `inputTokenDetails` cache (read/write)
 * and `outputTokenDetails.reasoningTokens` counts (with the deprecated flat aliases as a fallback,
 * so a reasoning/cache count is still surfaced whichever shape the gateway populates). Every field is
 * OPTIONAL — a gateway that omits one simply yields no attribute (FR-012; nothing is invented).
 */
interface VendorUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number };
  outputTokenDetails?: { reasoningTokens?: number };
  /** @deprecated flat alias for `outputTokenDetails.reasoningTokens` (read as a fallback). */
  reasoningTokens?: number;
  /** @deprecated flat alias for `inputTokenDetails.cacheReadTokens` (read as a fallback). */
  cachedInputTokens?: number;
}

/**
 * Read the typed object from a non-streaming v6 result. v6 exposes the stable `result.output`; the
 * older `result.experimental_output` is `@deprecated`. We read the STABLE name first and fall back
 * to the deprecated alias (and `undefined`-safe) so a rename in either direction can't crash us.
 */
function readOutput(result: unknown): unknown {
  const r = result as { output?: unknown; experimental_output?: unknown };
  return r.output ?? r.experimental_output;
}

/**
 * Map a vendor `LanguageModelUsage` + provider metadata to the adapter's {@link ReadUsage}. Surfaces
 * the COMPLETE token set the installed `ai@6` reports (C3 — §72.2): prompt/output/total tokens plus
 * the cache (read + write) and reasoning detail counts. The cache-read and reasoning counts prefer
 * the nested `*Details` shape and fall back to the deprecated flat aliases (`cachedInputTokens` /
 * `reasoningTokens`) so the metric is surfaced whichever shape the gateway fills. Every field stays
 * OPTIONAL — an omitted count yields no key, so nothing is ever invented (FR-012).
 */
function mapUsage(usage: VendorUsage | undefined, cost: number | undefined): ReadUsage | undefined {
  if (!usage && cost === undefined) return undefined;
  const cacheReadTokens = usage?.inputTokenDetails?.cacheReadTokens ?? usage?.cachedInputTokens;
  const reasoningTokens = usage?.outputTokenDetails?.reasoningTokens ?? usage?.reasoningTokens;
  return {
    ...(usage?.inputTokens !== undefined ? { inputTokens: usage.inputTokens } : {}),
    ...(usage?.outputTokens !== undefined ? { outputTokens: usage.outputTokens } : {}),
    ...(usage?.totalTokens !== undefined ? { totalTokens: usage.totalTokens } : {}),
    ...(cacheReadTokens !== undefined ? { cachedInputTokens: cacheReadTokens } : {}),
    ...(usage?.inputTokenDetails?.cacheWriteTokens !== undefined
      ? { cacheWriteTokens: usage.inputTokenDetails.cacheWriteTokens }
      : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
    ...(cost !== undefined ? { costUsd: cost } : {}),
  };
}

/**
 * Read token/cost usage from a non-streaming v6 result, when present. Surfaces the C3 mandated-metric
 * set (the full {@link VendorUsage} token shape) via {@link mapUsage}; values populate only when the
 * gateway/SDK reports them, so the reader stays creds-free and never fabricates a count. The cost is
 * the AT-COST spend of every step of the call ({@link resultCostUsd}, cost.ts): the gateway's cost
 * (a string on the live gateway, normalized to a number) or OpenRouter's usage accounting, BYOK
 * upstream inference included. An unreported cost stays `undefined` (the attribute then reads `0`).
 */
function readUsage(result: unknown): ReadUsage | undefined {
  const r = result as { usage?: VendorUsage };
  return mapUsage(r.usage, resultCostUsd(result));
}

/** One billed call of a turn (a failover hop, a repair re-prompt). */
interface CallSpend {
  /** The call's `onStepFinish`: each step's at-cost price, as it finishes. */
  readonly onStepFinish: (step: unknown) => void;
  /** The call returned: its result's at-cost spend. */
  done(cost: number | undefined): void;
}

/**
 * What a turn's billed calls cost, kept as the turn runs so a turn that fails still reports it.
 * Each call is read two ways: its finished steps (`onStepFinish`, which counts a call that never
 * returned a result too: a failed failover hop, a repair whose output does not parse) and, once it
 * returned, its result. Both read the same steps when both are known, so each call counts the
 * larger, and the turn the sum.
 */
class TurnSpend {
  readonly #calls: Array<{ steps: Array<number | undefined>; result: number | undefined }> = [];

  /** A new call of the turn. */
  call(): CallSpend {
    const entry: { steps: Array<number | undefined>; result: number | undefined } = { steps: [], result: undefined };
    this.#calls.push(entry);
    return {
      onStepFinish: (step) => {
        entry.steps.push(callCostUsd((step ?? {}) as CallCostFields));
      },
      done: (cost) => {
        entry.result = cost;
      },
    };
  }

  total(): number | undefined {
    return sumCosts(
      this.#calls.map(({ steps, result }) => {
        const finished = sumCosts(steps);
        if (finished === undefined) return result;
        if (result === undefined) return finished;
        return Math.max(finished, result);
      }),
    );
  }
}

/**
 * The `onStepFinish` a call gets: the turn's spend, and `base`'s own when it sets one (none does
 * today), so neither is dropped.
 */
function stepHook(base: CallOptions, call: CallSpend): (step: unknown) => void | Promise<void> {
  const own = base["onStepFinish"];
  if (typeof own !== "function") return call.onStepFinish;
  return (step) => {
    call.onStepFinish(step);
    return (own as (step: unknown) => void | Promise<void>)(step);
  };
}

/** The turn's usage with its whole cost ({@link TurnSpend}); unchanged when no call reported one. */
function withTurnCost(usage: ReadUsage | undefined, cost: number | undefined): ReadUsage | undefined {
  if (cost === undefined) return usage;
  return { ...usage, costUsd: cost };
}

/**
 * The v6 partial-object stream: the stable `result.partialOutputStream` (the `experimental_*` alias
 * is `@deprecated`). Each snapshot is a partial of the kit plan — i.e. an object — so we read it as a
 * partial record (assignable to `Partial<unknown>` for {@link partialChunk}; a bare `unknown` is not).
 * We prefer the stable name and fall back to the deprecated alias, then an empty stream.
 */
function partialOutputStream(result: unknown): AsyncIterable<Record<string, unknown>> {
  const r = result as {
    partialOutputStream?: AsyncIterable<Record<string, unknown>>;
    experimental_partialOutputStream?: AsyncIterable<Record<string, unknown>>;
  };
  return r.partialOutputStream ?? r.experimental_partialOutputStream ?? EMPTY_PARTIAL_STREAM();
}

/** A reusable empty async-iterable for the "no partial stream present" fallback (allocation-light). */
async function* EMPTY_PARTIAL_STREAM(): AsyncGenerator<Record<string, unknown>> {
  /* yields nothing */
}

/**
 * Await the final typed object of a v6 stream result. v6 exposes the stable `result.output` (a
 * `Promise`); the older `result.experimental_output` is `@deprecated`. We prefer the stable name,
 * fall back to the deprecated alias, and await whichever is a thenable.
 */
async function readFinalOutput(result: unknown): Promise<unknown> {
  const r = result as { output?: Promise<unknown> | unknown; experimental_output?: Promise<unknown> | unknown };
  const value = r.output ?? r.experimental_output;
  return isThenable(value) ? await value : value;
}

/** Await stream usage (v6 `result.usage` is a Promise on the streaming result). The cost is the
 *  at-cost spend of every step of the stream ({@link streamResultCostUsd}, cost.ts). */
async function readStreamUsage(result: unknown): Promise<ReadUsage | undefined> {
  const r = result as { usage?: Promise<VendorUsage> | VendorUsage };
  const usage = isThenable(r.usage) ? await r.usage : r.usage;
  return mapUsage(usage, await streamResultCostUsd(result));
}

/** True for a thenable (a Promise or Promise-like), narrowing for `await`. */
function isThenable<T>(value: unknown): value is PromiseLike<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}
