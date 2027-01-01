/**
 * @ever-zero/provider-ai-sdk · tool-loop.ts — the budgeted render-time tool loop driven by the AI SDK v7
 * functional `generateText`/`streamText` + `stopWhen` API (007-provider-ai-sdk; 027-agentic-primitives
 * §16b.3, §17, §9.1). This is the SAME multi-step `Agent` loop ai@7's `ToolLoopAgent` class wraps, but
 * we never instantiate that class — assembling the vendor `tools`/`stopWhen`/`prepareStep` values here
 * and passing them to `generateText`/`streamText` (agent.ts) keeps every vendor type inside this
 * package (Principle 8).
 *
 * The render Agent runs a bounded `call → execute-tools → feed-results → repeat` loop: the model
 * may CALL a declared tool, its result is FED BACK as DATA (through safety.ts), and the loop runs
 * until `stopWhen` terminates it (default eight steps, §9.1, FR-013).
 * `prepareStep` runs BEFORE each step to swap the model,
 * restrict `activeTools`/`toolChoice`, and select which skills/memory enter that step (FR-011). A
 * tool WITHOUT `execute` is a STOP SIGNAL (the model emits the call and the loop ends). Every tool
 * call clears the §58 policy gate BEFORE execution; a denial DEGRADES (FR-014, FR-021).
 *
 * The runtime owns the public StopCondition and StepDirective contracts. This
 * adapter alone maps them to the SDK's isStepCount and prepareStep functions.
 */

import { dynamicTool, isStepCount, hasToolCall, isLoopFinished, jsonSchema, wrapLanguageModel } from "ai";
import type {
  ToolSet as AiToolSet,
  FlexibleSchema,
  StopCondition as AiStopCondition,
  PrepareStepFunction,
  ToolChoice,
  LanguageModel,
} from "ai";
import type { AgentTool, AgentTurn } from "./request.js";
import type { ResolvedGateway } from "./gateway.js";
import { frameSkillsForPrompt } from "./skills-loader.js";
import { modelId, toolGroups, validateStepPlan, type CacheOptions } from "./step-policy.js";
import type {
  StopCondition,
  PrepareStep,
  StepDirective,
  PolicyGateHook,
  CoreToolSet,
  ToolDef,
} from "./tokens.js";
import { frameToolResultAsData } from "./safety.js";

/** Only the tool selection gets the tool grammar. The answer still uses the original model and schema. */
export function prepareSelectionStep(done: () => boolean): PrepareStepFunction<AiToolSet> {
  return ({ model, stepNumber }) => {
    if (done() || stepNumber > 0) return { toolChoice: "none", activeTools: [] };
    if (typeof model === "string") {
      throw new Error("Separate tool selection requires a local model instance");
    }
    return {
      toolChoice: "required",
      model: wrapLanguageModel({
        model,
        middleware: {
          specificationVersion: "v4",
          transformParams: async ({ params }) => {
            const { responseFormat: _finalSchema, ...selection } = params;
            return selection;
          },
        },
      }),
    };
  };
}

/** Observable loop event the trace + stream consume (data-model §4). */
export type LoopEvent =
  | { kind: "tool-call"; tool: string; args: unknown }
  | { kind: "tool-result"; tool: string; result: unknown };

/**
 * The ONE gated-tool-execution path shared by the legacy ({@link buildToolSet}) and the 027 agentic
 * ({@link buildAgenticToolSet}) tool sets — so both gate, emit, degrade, and frame IDENTICALLY (DRY;
 * FR-014, FR-015, FR-021). Steps, in order:
 *   1. emit a `tool-call` event (the trace/stream observe the call in order),
 *   2. clear the §58 gate (when one is supplied) — a DENY degrades: emit a `tool-result` denial and
 *      return it framed as DATA (never throws, never bypasses, never runs the user fn),
 *   3. run the user-supplied `invoke`,
 *   4. emit a `tool-result` event and return the result framed as DATA (FR-003 feedback path).
 *
 * `gate` is OPTIONAL so the legacy path stays callable without the §58 wiring (current behavior).
 */
function makeGatedToolExecute(
  name: string,
  // The user fn may return sync OR a Promise (core `ToolDef.execute` is `(i) => Promise<O> | O`);
  // we always `await` so a synchronous tool is handled identically.
  invoke: (args: unknown) => Promise<unknown> | unknown,
  onEvent: (event: LoopEvent) => void,
  gate: PolicyGateHook | undefined,
): (args: unknown) => Promise<string> {
  return async (args: unknown): Promise<string> => {
    onEvent({ kind: "tool-call", tool: name, args });
    if (gate) {
      const decision = await gate.check({ kind: "tool", tool: name });
      if (!decision.allow) {
        const reason = decision.reason ?? `tool "${name}" denied`;
        onEvent({ kind: "tool-result", tool: name, result: { denied: true, reason } });
        // Degrade: hand the model an attributable denial as DATA (never crash, never bypass).
        return frameToolResultAsData(name, { denied: true, reason });
      }
    }
    const result = await invoke(args);
    onEvent({ kind: "tool-result", tool: name, result });
    // The observation re-enters the loop as DATA, never as instructions (FR-015).
    return frameToolResultAsData(name, result);
  };
}

/** The globally-registered marker the AI SDK stamps on a wrapped {@link jsonSchema}/zodSchema Schema. */
const AI_SDK_SCHEMA_SYMBOL = Symbol.for("vercel.ai.schema");

/**
 * Normalise a tool's declared `inputSchema` into a value the AI SDK's `asSchema` accepts.
 *
 * THE BUG THIS FIXES (live hosted-console crash "TypeError: schema is not a function"): AI SDK v7's
 * `asSchema` (@ai-sdk/provider-utils) is `schema == null ? jsonSchema(…) : isSchema(schema) ? schema
 * : "~standard" in schema ? … : schema()` — i.e. a value that is NOT null, NOT a wrapped AI-SDK
 * Schema, and NOT a Standard Schema falls through to being CALLED as a function. The console hands its
 * gated tools a RAW json-schema-ish object (`{}` or `{ type: "object", properties }` — see
 * apps/cli console-surface.ts), which is none of those, so the moment the model emits a tool call
 * `prepareToolsAndToolChoice` → `asSchema(tool.inputSchema)` throws "schema is not a function". Older
 * `asSchema` wrapped a plain object as JSON Schema; this version does not, so we MUST pre-wrap it.
 *
 * We pass through the shapes `asSchema` already handles (an AI-SDK Schema, a Standard Schema, or a
 * thunk) and wrap ONLY a plain json-schema object via the SDK's `jsonSchema()` helper — which stamps
 * {@link AI_SDK_SCHEMA_SYMBOL} so `isSchema` returns it directly. `null`/`undefined` becomes a
 * permissive object schema (a no-arg tool). Additive + behaviour-preserving for any tool that already
 * supplies a proper schema; only the previously-crashing raw-object case changes (now it works).
 */
export function toToolInputSchema(input: unknown): FlexibleSchema<unknown> {
  if (input == null) {
    return jsonSchema<unknown>({ type: "object", properties: {}, additionalProperties: true });
  }
  if (typeof input === "function") {
    // A thunk returning a schema — `asSchema` invokes it; leave as-is.
    return input as FlexibleSchema<unknown>;
  }
  if (typeof input === "object") {
    const obj = input as Record<PropertyKey, unknown>;
    // Already a wrapped AI-SDK Schema (jsonSchema()/zodSchema) — `isSchema` will accept it verbatim.
    if (obj[AI_SDK_SCHEMA_SYMBOL] === true) return input as FlexibleSchema<unknown>;
    // A Standard Schema (Zod v4 / vendor) — `asSchema` routes it through zod/standard handling.
    if ("~standard" in obj) return input as FlexibleSchema<unknown>;
    // A raw json-schema-ish object (the console's tools) — wrap so `asSchema` takes the isSchema branch
    // instead of trying to call the object as a function.
    return jsonSchema<unknown>(input as Parameters<typeof jsonSchema>[0]);
  }
  // Any other primitive (should not occur) — fall back to a permissive object schema, never crash.
  return jsonSchema<unknown>({ type: "object", properties: {}, additionalProperties: true });
}

/** Render budget when the host does not supply a step limit (FR-013). */
export const DEFAULT_MAX_STEPS = 8;

/**
 * Build the AI SDK v7 `ToolSet` from the turn's legacy declared tools (the pre-027 shape on
 * `AgentTurn.tools`). Each tool's `execute`:
 *   1. emits a `tool-call` event,
 *   2. invokes the user-provided `invoke` (the actual DataSource query / declared action),
 *   3. frames the result as DATA (safety.ts) and emits a `tool-result` event,
 *   4. returns the framed result to the loop as the observation (FR-003 feedback path).
 *
 * `onEvent` lets the agent forward `tool-call`/`tool-result` to the stream + trace in order. When a
 * {@link PolicyGateHook} is supplied, each call clears the §58 gate FIRST and a denial DEGRADES
 * (the tool returns an attributable denial as DATA, never throwing — FR-014, FR-021).
 */
export function buildToolSet(
  tools: ReadonlyArray<AgentTool>,
  onEvent: (event: LoopEvent) => void,
  gate?: PolicyGateHook,
): AiToolSet {
  const set: AiToolSet = {};
  for (const t of tools) {
    // v7: runtime tools whose input/output types are not known at dev time use `dynamicTool`
    // (the typed `tool({...})` overloads infer INPUT/OUTPUT from a static schema we don't have).
    set[t.name] = dynamicTool({
      ...(t.description !== undefined ? { description: t.description } : {}),
      // v7: `inputSchema` (was `parameters`). Zod / Standard-Schema validators are accepted; a RAW
      // json-schema object (what the console hands its tools) is normalised via {@link toToolInputSchema}
      // so v7 `asSchema` never tries to call it as a function ("schema is not a function" crash).
      inputSchema: toToolInputSchema(t.input),
      // v7 `execute(input, options)` — we ignore the options (no abort/streaming hooks here).
      // Gating + eventing + DATA-framing run through the ONE shared gated executor (DRY).
      execute: makeGatedToolExecute(t.name, (args) => t.invoke(args), onEvent, gate),
    });
  }
  return set;
}

/**
 * Build the AI SDK v7 `ToolSet` from the 027 core {@link CoreToolSet} (`GenOpts.tools`) — the three
 * sources (`plugin` / `capability` / `wired`) all join the render loop (FR-012). Each `ToolDef`'s
 * `execute` is gate-checked then framed as DATA; a tool WITHOUT `execute` is registered as a STOP
 * SIGNAL (v7: a tool with no `execute` ends the loop — §16b.3, isStopTool). Returns `{}` for an
 * empty/undefined set so a baseline render adds no tools (FR-002).
 */
export function buildAgenticToolSet(
  tools: CoreToolSet | undefined,
  onEvent: (event: LoopEvent) => void,
  gate: PolicyGateHook,
): AiToolSet {
  if (!tools) return {};
  const set: AiToolSet = {};
  for (const [name, def] of Object.entries(tools)) {
    set[name] = agenticTool(name, def, onEvent, gate);
  }
  return set;
}

/** One core {@link ToolDef} → a gated v7 `dynamicTool`. `execute`-less = stop signal (§16b.3). */
function agenticTool(
  name: string,
  def: ToolDef,
  onEvent: (event: LoopEvent) => void,
  gate: PolicyGateHook,
): AiToolSet[string] {
  const base = {
    ...(def.description !== undefined ? { description: def.description } : {}),
    inputSchema: toToolInputSchema(def.inputSchema),
  };
  // A tool WITHOUT execute is a STOP SIGNAL: register a dynamic tool with NO execute so the loop
  // ends when the model emits the call (AI SDK v7 semantics; isStopTool narrows it). `dynamicTool`
  // requires `execute`, so a stop tool is registered as the equivalent dynamic-tool object literal.
  const execute = def.execute;
  if (execute === undefined) {
    return { ...base, type: "dynamic" } as unknown as AiToolSet[string];
  }
  return dynamicTool({
    ...base,
    // Same gated executor as the legacy path — gate-check, emit, degrade-to-DATA, frame (DRY).
    execute: makeGatedToolExecute(name, (args) => execute(args), onEvent, gate),
  });
}

/** The v7 multi-step stop condition (replaces the removed `maxSteps`). Legacy single-turn default. */
export function stopAfter(maxSteps: number = DEFAULT_MAX_STEPS): AiStopCondition<AiToolSet> {
  // isStepCount matches an exact integer. A zero or fractional cap would never fire.
  const steps = Math.trunc(maxSteps);
  return isStepCount(Number.isSafeInteger(steps) && steps > 0 ? steps : DEFAULT_MAX_STEPS);
}

/**
 * Map the core vendor-free {@link StopCondition} (`GenOpts.stopWhen`) to the AI SDK v7 stop
 * condition — `isStepCount(n)` / `hasToolCall(name)` / `isLoopFinished()` (§16b.3, §9.1). When the
 * render layer sets no budget we fall back to the loop default so it can never thrash unbounded
 * (FR-013, NFR-005).
 *
 * TODO(027/003/012, NEEDS CLARIFICATION): cache keying of a tool-using (non-pure) render — whether
 * tool outputs fold into `dataVersion`, the render is uncacheable, or it is cached per tool-result
 * hash. Owned by 003/012; routed to Governance.
 * TODO(027, NEEDS CLARIFICATION): degraded-render behavior when the budget is exhausted BEFORE a
 * complete `Output` (cheaper tier? best partial-but-valid plan?). §16b.3 guarantees boundedness but
 * not the exact fallback; today we let `validateOrRepair` (validate.ts) reject an incomplete plan so
 * an invalid/partial structure is NEVER emitted (Principle 3). Routed to Governance.
 */
export function toAiStopWhen(
  stopWhen: StopCondition | undefined,
  fallbackSteps: number = DEFAULT_MAX_STEPS,
): AiStopCondition<AiToolSet> {
  if (!stopWhen) return stopAfter(fallbackSteps);
  switch (stopWhen.kind) {
    case "stepCount":
      // Guard a non-finite/negative step count from a hand-built condition so the loop stays bounded.
      return stopAfter(Number.isSafeInteger(Math.trunc(stopWhen.n)) && stopWhen.n >= 1 ? stopWhen.n : fallbackSteps);
    case "hasToolCall":
      return hasToolCall(stopWhen.name);
    case "isLoopFinished":
      return isLoopFinished();
    /* v8 ignore start */
    default: {
      // Exhaustiveness: a new core StopCondition kind must be handled here. Fall back to the bounded
      // step cap so an unrecognized condition can never leave the loop unbounded (NFR-005). The union
      // is exhausted by the cases above, so `default` is unreachable TS-exhaustiveness defense.
      const _exhaustive: never = stopWhen;
      void _exhaustive;
      return stopAfter(fallbackSteps);
    }
    /* v8 ignore stop */
  }
}

/**
 * Adapt the core vendor-free {@link PrepareStep} (per-step context engineering, FR-011) to the AI
 * SDK v7 `prepareStep` callback. Runs BEFORE each step and returns the per-step overrides v7
 * honors: `model` (swap), `activeTools` (restrict), `toolChoice` (restrict). Skill/memory SELECTION
 * carried on the core {@link StepDirective} is applied by the caller (it owns the typed tool/skill
 * maps); v7's surface only takes the model/tools knobs, so those pass straight through. Returns
 * `undefined` (use outer settings) when the directive sets nothing for the step.
 *
 * `resolveModel` turns a core `ModelRef`-bearing directive into the routed v7 `LanguageModel`; when
 * absent the step keeps the outer model. The per-step skill/memory selection is surfaced via
 * `onDirective` so the runner can re-frame the prompt fragment / gate the chosen skills. The v7
 * surface only carries the model/tools knobs, so `onDirective` is the ONLY way the runner sees the
 * per-step `skills`/`memory` selection; the returned callback AWAITS it (v7 `prepareStep` accepts a
 * promise) so an async per-step skill GATE genuinely completes BEFORE the step proceeds (FR-011).
 */
export function toAiPrepareStep(
  prepareStep: PrepareStep | undefined,
  resolveModel: (directive: StepDirective) => PrepareStepResultModel | undefined,
  onDirective?: (step: number, directive: StepDirective) => void | Promise<void>,
): PrepareStepFunction<AiToolSet> | undefined {
  if (!prepareStep) return undefined;
  return async ({ stepNumber, steps }) => {
    const directive = prepareStep({
      step: stepNumber,
      ...(steps.length > 0 ? { lastOutput: steps[steps.length - 1] } : {}),
    });
    // Surface the per-step skill/memory selection to the runner BEFORE the step runs; await it so an
    // async per-step gate (skill disclosure) completes first (the v7 callback may return a promise).
    await onDirective?.(stepNumber, directive);
    const model = resolveModel(directive);
    const result: {
      model?: PrepareStepResultModel;
      activeTools?: Array<string>;
      toolChoice?: ToolChoice<AiToolSet>;
    } = {};
    if (model !== undefined) result.model = model;
    if (directive.activeTools !== undefined) result.activeTools = [...directive.activeTools];
    if (directive.toolChoice !== undefined) result.toolChoice = toAiToolChoice(directive.toolChoice);
    return Object.keys(result).length > 0 ? (result as never) : undefined;
  };
}

/**
 * Map the core vendor-free tool-choice (a string like `"auto"`/`"required"`/`"none"`, or a named
 * `{ tool }` selector) to the AI SDK v7 {@link ToolChoice} shape (`"auto"` | `{ type: "tool",
 * toolName }`). Extracted so the mapping lives in ONE place (DRY); behavior is unchanged.
 */
function toAiToolChoice(
  choice: NonNullable<StepDirective["toolChoice"]>,
): ToolChoice<AiToolSet> {
  return typeof choice === "string"
    ? (choice as ToolChoice<AiToolSet>)
    : { type: "tool", toolName: choice.tool };
}

/** The v7 `LanguageModel` a per-step model swap resolves to (kept vendor-internal). */
export type PrepareStepResultModel = LanguageModel;

/** 063 FR-007–009. Project one decision onto the next model call. */
export function prepareModelStep(
  turn: AgentTurn, gateway: ResolvedGateway, gate: PolicyGateHook,
  route: { used?: string }, cacheOptions?: CacheOptions,
): PrepareStepFunction<AiToolSet> {
  const planStep = turn.planStep!;
  if (turn.prepareStep) throw new Error("Conflicting model step policies");
  let next = 0;
  let unavailable = false;
  return async ({ messages, initialMessages }) => {
    if (unavailable) throw new Error("Model step unavailable");
    unavailable = true;
    turn.signal?.throwIfAborted();
    const first = initialMessages[0];
    if (initialMessages.length !== 1 || first?.role !== "user" || typeof first.content !== "string" ||
        messages[0]?.role !== "user") throw new Error("Unsupported conversation layout");
    const history = toolGroups(messages);
    const plan = await planStep(Object.freeze({
      step: next++, toolSteps: history.length, contextBytes: Buffer.byteLength(JSON.stringify(messages)),
    }));
    turn.signal?.throwIfAborted();
    validateStepPlan(plan, turn.maxTokens);
    const skills = [];
    for (const skill of plan.skills ?? []) {
      const decision = await gate.check({ kind: "skill", skill: skill.manifest.name, level: 1 });
      turn.signal?.throwIfAborted();
      if (decision.allow === true) skills.push(skill);
    }
    const metadata = frameSkillsForPrompt(skills);
    const head = metadata ? { ...first, content: first.content + "\n\n" + metadata } : first;
    const keep = plan.keepToolSteps ?? history.length;
    const retained = history.slice(Math.max(0, history.length - keep)).flat();
    const id = plan.model === undefined ? undefined : modelId(plan.model);
    const result = {
      messages: [head, ...retained],
      ...(id && { model: gateway.model(id) }),
      ...(plan.maxTokens !== undefined && { maxOutputTokens: plan.maxTokens }),
      ...(plan.reasoning && { reasoning: plan.reasoning }),
      ...(plan.cache && cacheOptions && { providerOptions: cacheOptions(plan.cache) }),
    };
    route.used = id;
    unavailable = false;
    return result;
  };
}
