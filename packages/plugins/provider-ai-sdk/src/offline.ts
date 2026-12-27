/**
 * @ever-zero/provider-ai-sdk · offline.ts — the OFFLINE / deterministic AgentProvider (creds-free MVP).
 *
 * WHY: the default {@link AiSdkAgent} needs a model credential (the AI-Gateway key) to reach a real
 * model. With NO credential present, a real call would (correctly) fail. To make `0`, the examples,
 * and the console demoable end-to-end WITHOUT a live model, this module provides an OFFLINE Agent
 * that satisfies the SAME vendor-free `AgentProvider` contract (generate/stream) by producing a
 * DETERMINISTIC, schema-VALID, clearly-labelled DEV/OFFLINE minimal Output — never a real inference.
 *
 * It is strictly ADDITIVE and OPT-IN-by-absence:
 *   - When a credential IS configured, the real AI SDK path ({@link AiSdkAgent}) is used UNCHANGED.
 *   - When NO credential is present, {@link OfflineAgent} answers with a deterministic plan.
 * The selection is made by {@link MaybeOfflineAgent}, which probes the credential ONCE at first use
 * and delegates to whichever Agent is appropriate — so a deployment with secrets behaves exactly as
 * before, and a creds-free checkout still renders.
 *
 * DETERMINISM: the offline plan is synthesized by an issue-driven loop over the kit's own
 * `outputSchema` (a Standard Schema, typically Zod) — start from an empty candidate, validate, and
 * fill in exactly the fields the schema reports missing/invalid, repeat until the schema accepts it.
 * This reuses the SAME `validateOrRepair` boundary the real path uses (FR-005), so the offline
 * Output is guaranteed schema-valid or the turn rejects — never invalid output. The synthesis is
 * pure + seeded, so the same turn yields the same plan (golden-snapshot friendly, §10).
 *
 * SAFETY: every offline plan is stamped with `meta.offline = true` and a human-readable
 * `offlineNotice` in its provenance so a host can clearly surface "dev/offline, NOT production".
 * No AI SDK / network / credential is touched on the offline path (verified by tests with `ai`
 * unmocked-but-unreached). The model is still a FIELD, never the contract (FR-014).
 */

import type { AgentProvider, GenOpts, Prompt, Output, Delta, StandardSchemaV1 } from "./tokens.js";
import type { PolicyGateHook, CoreToolSet, ToolDef } from "./tokens.js";
import { ALLOW_ALL_GATE } from "./tokens.js";
import { partial as coreDelta, final as coreFinal, makeOutput } from "@ever-zero/core";
import { validateOrRepair } from "./validate.js";
import { collectProvenance, frameToolResultAsData, type Provenance } from "./safety.js";
import { makeStructuredOutput, type StructuredOutput } from "./output.js";
import { toAgentTurn, type AgentTurn, type AgentTool } from "./request.js";
import type { AgentConfig } from "./config.js";
import {
  startAgentSpan,
  type SpanSink,
  type AgentGenerateContext,
} from "./trace.js";

/** The marker every offline-synthesized Output carries so a host can label it dev/offline. */
export const OFFLINE_PROVENANCE_SOURCE = "ever:offline-provider";

/** The human-readable notice attached to every offline Output (NOT production). */
export const OFFLINE_NOTICE =
  "Rendered by the @ever-zero/provider-ai-sdk OFFLINE provider — deterministic, schema-valid DEV output. " +
  "No live model was called (no AI-Gateway credential configured). NOT for production.";

/** The default kit version stamped on the offline Output meta when the runtime does not pin one. */
const UNKNOWN_KIT_VERSION = "unknown";

/** A bounded fill budget so the deterministic synthesis loop can never thrash unbounded. */
export const DEFAULT_OFFLINE_FILL_ATTEMPTS = 40;

/** Boot deps for the offline Agent — a subset of the real {@link AgentDeps} (no secret needed). */
export interface OfflineAgentDeps {
  /** The parsed `agent:` config (model is still a FIELD; used only for labelling/trace). */
  config: AgentConfig;
  /** Optional OTel span opener (same seam the real path uses); a no-op sink when absent. */
  startSpan?: (name: "agent.generate", context: AgentGenerateContext) => SpanSink;
  /**
   * OPTIONAL override for how the deterministic candidate is synthesized from the kit schema. The
   * default {@link synthesizeOfflinePlan} is an issue-driven schema filler; a host can swap a richer
   * fixture generator WITHOUT touching the adapter (additive seam). It receives the turn + schema and
   * returns a candidate that is then run through the SAME `validateOrRepair` boundary (FR-005).
   */
  synthesize?: (args: { turn: AgentTurn; schema: StandardSchemaV1<unknown, unknown>; tools?: ReadonlyArray<OfflineToolObservation> }) => unknown;
  /** Max issue-driven fill attempts before the synthesis gives up (defaults to {@link DEFAULT_OFFLINE_FILL_ATTEMPTS}). */
  maxFillAttempts?: number;
  /**
   * The §58 policy-before-execution gate cleared BEFORE the offline path invokes any tool the turn
   * surfaced (027-agentic-primitives FR-014, FR-021; §58). The offline Agent runs the SAME bounded
   * `call → execute → feed-result` loop the real path does — just deterministically (it always calls
   * exactly one read/guidance tool when one is present) — so the creds-free path exercises the gate.
   * Injected by the kernel from 016-policy-gate; when absent it falls back to {@link ALLOW_ALL_GATE}
   * so the seam is exercisable without 016 present. A denial DEGRADES (the tool is skipped and the
   * attributable denial is fed back as DATA), never bypasses (FR-014, FR-021).
   */
  gate?: PolicyGateHook;
}

/**
 * One deterministic offline tool observation: the tool the offline loop called, the args it called it
 * with, and the value it observed (the executed result, or a `{ denied, reason }` record when the §58
 * gate denied the call). Surfaced to {@link OfflineAgentDeps.synthesize} so a host fixture can fold the
 * observation into the plan; the default synthesis records it on the plan `meta` (DATA, never markup).
 */
export interface OfflineToolObservation {
  /** The tool that was called. */
  readonly tool: string;
  /** The deterministic args the offline loop passed (always `{}` — the offline caller invents none). */
  readonly args: unknown;
  /** The observed value: the executed result, or `{ denied: true, reason }` on a gate denial. */
  readonly result: unknown;
  /** True when the §58 gate denied the call (the tool was NOT executed; the denial is the result). */
  readonly denied: boolean;
}

/**
 * The OFFLINE AgentProvider: a deterministic, creds-free renderer. Implements the SAME contract as
 * {@link AiSdkAgent} (generate/stream → a validated structured {@link Output}); it just synthesizes
 * the plan from the kit schema instead of calling a model. Used automatically when no credential is
 * present (see {@link MaybeOfflineAgent}); also constructible directly for tests / explicit dev mode.
 */
export class OfflineAgent implements AgentProvider {
  constructor(private readonly deps: OfflineAgentDeps) {}

  /** The §58 gate every offline tool invocation clears; defaults to ALLOW_ALL only when none is wired. */
  get #gate(): PolicyGateHook {
    return this.deps.gate ?? ALLOW_ALL_GATE;
  }

  #span(turn: AgentTurn): SpanSink {
    const ctx: AgentGenerateContext = {
      "ever.data_version": String(turn.providerOptions?.["dataVersion"] ?? ""),
      "ever.kit_version": String(turn.providerOptions?.["kitVersion"] ?? UNKNOWN_KIT_VERSION),
      "ever.tier": turn.tier,
      ...(turn.seed !== undefined ? { "ever.seed": String(turn.seed) } : {}),
      // Stamp the 041 instruction-layer contentHash on the offline agent.generate span too (FR-014) so
      // the CREDS-FREE path is observable — `git diff`-grade provenance of WHICH instruction set was
      // applied. ABSENT when no instruction layer applied (the greenfield zero-cost case, FR-010).
      ...(turn.instructionPreamble && turn.instructionPreamble.text.trim().length > 0
        ? { "ever.instructions_hash": turn.instructionPreamble.contentHash }
        : {}),
    };
    return startAgentSpan(ctx, this.deps.startSpan);
  }

  /**
   * Build the validated offline {@link StructuredOutput} for a turn (shared by generate + stream).
   * Any deterministic tool {@link OfflineToolObservation observations} the offline loop produced are
   * threaded INTO synthesis so the final RenderPlan is shaped by the tool result (DATA, FR-003).
   */
  async #plan(
    turn: AgentTurn,
    span: SpanSink,
    observations: ReadonlyArray<OfflineToolObservation>,
  ): Promise<StructuredOutput<unknown>> {
    const schema = turn.outputSchema as StandardSchemaV1<unknown, unknown>;
    const synth = this.deps.synthesize ?? synthesizeOfflinePlan;
    const maxFill = this.deps.maxFillAttempts ?? DEFAULT_OFFLINE_FILL_ATTEMPTS;

    // The deterministic candidate, then the SAME validate-or-repair boundary the real path uses
    // (FR-005). On each repair we fill the fields the LAST validate pass complained about INTO the
    // ACCUMULATING candidate (not the empty initial), so nested/min constraints surfaced only after
    // a parent is present converge across passes — never returning invalid output.
    const initial = synth({ turn, schema, ...(observations.length > 0 ? { tools: observations } : {}) });
    let candidate: unknown = initial;
    const plan = await validateOrRepair({
      schema,
      initial,
      // Reuse the configured repair bound so the offline path honors the same governance knob; a
      // floor of 1 guarantees at least one issue-driven correction even if config set 0.
      policy: { maxAttempts: Math.max(1, maxFill), onExhaustion: "reject" },
      events: {
        onValidate: (ok) => span.addEvent({ name: "validate", ok }),
        onRepair: (attempt, ok) => span.addEvent({ name: "repair", attempt, ok }),
      },
      // Issue-driven repair: fill exactly the fields the schema complained about, deterministically,
      // accumulating onto the prior candidate so each pass makes monotonic progress.
      repair: (issues) => {
        candidate = fillFromIssues(candidate, issues, turn);
        return Promise.resolve(candidate);
      },
    });

    span.setAttributes({
      "gateway.provider": "offline",
      "gateway.model": modelLabel(this.deps.config),
      "gateway.fallback": 0,
      "cost.usd": 0,
    });

    return makeStructuredOutput({
      plan,
      // Provenance carries the offline marker so a host can clearly label the result dev/offline, plus
      // an `instructions-applied` entry when the 041 instruction layer shaped this turn (FR-014) — so
      // the CREDS-FREE path's instruction provenance is observable on the served Output too.
      provenance: withInstructionProvenance(withOfflineProvenance(collectProvenance(turn.grounding)), turn),
      kitVersion: String(turn.providerOptions?.["kitVersion"] ?? UNKNOWN_KIT_VERSION),
      ...(turn.seed !== undefined ? { seed: String(turn.seed) } : {}),
      // Stamp the offline flag so a host can clearly label the result dev/offline (NOT production).
      offline: true,
    });
  }

  async generate(p: Prompt, o?: GenOpts): Promise<Output> {
    const turn = toAgentTurn(p, o, false);
    const span = this.#span(turn);
    try {
      // Run the deterministic offline tool loop FIRST so the gate is cleared and the observation
      // shapes the plan (no stream consumer here — the trace records the call/result in order).
      const observations = await this.#runOfflineTools(turn, span, () => {});
      const structured = await this.#plan(turn, span, observations);
      return toOfflineOutput(structured, turn.outputSchema as never);
    } catch (err) {
      span.recordError("offline-synthesis-failed", err instanceof Error ? err.message : String(err));
      throw err;
      // V8 attributes a synthetic branch to the `finally` boundary (normal-completion vs in-flight
      // exception); both paths ARE exercised (success + thrown-error tests above) — this is a v8
      // coverage artifact, not a reachable uncovered arm.
      /* v8 ignore next 3 */
    } finally {
      span.end();
    }
  }

  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
    const turn = toAgentTurn(p, o, true);
    const self = this;
    return {
      async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
        const span = self.#span(turn);
        // The deterministic tool loop emits its `tool-call`/`tool-result` deltas into this queue as it
        // runs so the streaming consumer observes the SAME mid-stream call→execute→feed shape the real
        // path emits (the adapter loop actually runs against the turn's tools through the §58 gate).
        const queue: Delta[] = [];
        try {
          const observations = await self.#runOfflineTools(turn, span, (d) => queue.push(d));
          // Drain any tool-call/tool-result deltas BEFORE the partial plan (FR-003 feedback order).
          for (const d of queue.splice(0)) yield d;
          const structured = await self.#plan(turn, span, observations);
          // Emit a single coarse partial (the whole synthesized plan) so a streaming consumer still
          // sees the partial→final shape, then the terminal validated final (FR-003, Acceptance #2).
          yield coreDelta({ partialPlan: structured.plan });
          yield coreFinal(toOfflineOutput(structured, turn.outputSchema as never));
        } catch (err) {
          span.recordError("offline-synthesis-failed", err instanceof Error ? err.message : String(err));
          throw err;
        } finally {
          span.end();
        }
      },
    };
  }

  /**
   * The DETERMINISTIC offline tool loop — the creds-free analogue of the real path's bounded
   * `call → execute → feed-result` loop (agent.ts / tool-loop.ts). The offline Agent never calls a
   * model, so it cannot let a model DECIDE to call a tool; instead, when the turn surfaces any tools
   * (`GenOpts.tools` and/or the legacy per-turn `tools`), it deterministically CALLS exactly one
   * read/guidance tool (the one most likely to be a safe, side-effect-free read — see
   * {@link pickOfflineTool}) so the adapter's mid-stream call→execute→feed loop actually runs through
   * the §58 gate on the creds-free path. For each chosen tool, in order:
   *   1. emit a `tool-call` delta + a `tool.call` span event;
   *   2. clear the §58 gate — a DENY degrades (emit a `tool-result` denial delta, feed the attributable
   *      denial back as DATA, and DO NOT execute the tool);
   *   3. otherwise run the tool's `execute`/`invoke`;
   *   4. emit a `tool-result` delta + a `tool.result` span event and record the observation.
   *
   * Returns the ordered observations so {@link #plan} can fold the tool result INTO the RenderPlan
   * (DATA, never instructions; FR-014, FR-015). When NO tools are present this is a NO-OP returning
   * `[]`, so the no-tools path is byte-identical to before (zero added cost, FR-002).
   */
  async #runOfflineTools(
    turn: AgentTurn,
    span: SpanSink,
    emit: (delta: Delta) => void,
  ): Promise<ReadonlyArray<OfflineToolObservation>> {
    const chosen = pickOfflineTool(turn);
    if (!chosen) return [];

    const gate = this.#gate;
    const observations: OfflineToolObservation[] = [];
    // Deterministic, model-free args: the offline caller invents no input, so it passes `{}` (a tool
    // whose input schema requires fields still observes a well-typed empty object; the observation is
    // only ever read back as DATA, never re-validated against the input schema).
    const args: Record<string, unknown> = {};

    // 1) The call enters the loop in order (delta + span event), exactly like the real path.
    emit(coreDelta({ toolCall: { tool: chosen.name, args } }));
    span.addEvent({ name: "tool.call", tool: chosen.name });

    // 2) Clear the §58 gate BEFORE execution; a deny DEGRADES (no execute; denial as DATA).
    const decision = await gate.check({ kind: "tool", tool: chosen.name });
    if (!decision.allow) {
      const reason = decision.reason ?? `tool "${chosen.name}" denied`;
      const result = { denied: true, reason };
      emit(coreDelta({ toolResult: { tool: chosen.name, result } }));
      span.addEvent({ name: "tool.result", tool: chosen.name });
      // Feed the attributable denial back as DATA so the (deterministic) synthesis can note it.
      observations.push({ tool: chosen.name, args, result, denied: true });
      return observations;
    }

    // 3) Execute the chosen tool (its result re-enters the loop as DATA, FR-015).
    const result = await chosen.invoke(args);
    // 4) The observation re-enters in order (delta + span event) and is recorded for synthesis.
    emit(coreDelta({ toolResult: { tool: chosen.name, result } }));
    span.addEvent({ name: "tool.result", tool: chosen.name });
    observations.push({ tool: chosen.name, args, result, denied: false });
    return observations;
  }
}

/**
 * One callable tool the offline loop can invoke — the unified, source-agnostic view of either an 027
 * {@link ToolDef} (from `GenOpts.tools`) or a legacy per-turn {@link AgentTool}. Stop-signal tools (a
 * {@link ToolDef} with no `execute`) are excluded by {@link pickOfflineTool}, so `invoke` is always
 * present here.
 */
interface OfflineCallableTool {
  readonly name: string;
  readonly invoke: (args: unknown) => Promise<unknown> | unknown;
}

/**
 * Deterministically pick the ONE tool the offline loop will call, or `undefined` when the turn surfaces
 * no executable tool. Selection is pure + stable (so the same turn always calls the same tool):
 *   - candidates are every EXECUTABLE tool from `GenOpts.tools` (027 {@link CoreToolSet}) plus the
 *     legacy per-turn {@link AgentTool}s (a {@link ToolDef} with no `execute` is a stop signal and is
 *     skipped — the offline loop only calls tools it can actually execute);
 *   - candidates are sorted by name for determinism, then the one whose name most looks like a safe
 *     READ/GUIDANCE tool (`read`/`get`/`list`/`load`/`fetch`/`guid`/`doc`/`help`/`lookup`/`search`)
 *     is preferred — a side-effect-free read is the safest deterministic call to make creds-free;
 *   - if none look like a read, the first by sorted name is used (still deterministic).
 */
function pickOfflineTool(turn: AgentTurn): OfflineCallableTool | undefined {
  const candidates: OfflineCallableTool[] = [];
  const agentic: CoreToolSet | undefined = turn.agenticTools;
  if (agentic) {
    for (const [name, def] of Object.entries(agentic)) {
      const exec = (def as ToolDef).execute;
      // A ToolDef WITHOUT execute is a STOP SIGNAL (§16b.3) — not callable, so skip it.
      if (typeof exec === "function") {
        candidates.push({ name, invoke: (args) => exec(args) });
      }
    }
  }
  for (const t of turn.tools) {
    const tool = t as AgentTool;
    candidates.push({ name: tool.name, invoke: (args) => tool.invoke(args) });
  }
  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return candidates.find((c) => isReadGuidanceTool(c.name)) ?? candidates[0];
}

/** True when a tool name looks like a safe, side-effect-free READ / GUIDANCE tool (case-insensitive). */
function isReadGuidanceTool(name: string): boolean {
  return /(read|get|list|load|fetch|guid|doc|help|lookup|search|view|show)/i.test(name);
}

/**
 * Brand a validated offline {@link StructuredOutput} as the core's `Output` (a typed UI plan). The
 * core `OutputPayload` carries `plan` + `schema`; we ADDITIVELY attach the offline `meta` (with
 * `offline: true`) and the offline `provenance` on the SAME object so an offline-aware host can
 * clearly label the result dev/offline. The runtime reads only `.plan`, so the extra fields are
 * inert there — and the `Untrusted<>` brand is a structural (runtime-erased) marker, so attaching
 * additional keys breaks no consumer (additive, contract-preserving).
 */
function toOfflineOutput(output: StructuredOutput<unknown>, schema: StandardSchemaV1<unknown>): Output {
  const base = makeOutput({ plan: output.plan as never, schema: schema as never });
  return Object.assign(base, { meta: output.meta, provenance: output.provenance });
}

/** Add the offline marker provenance (idempotent — never duplicates if already present). */
function withOfflineProvenance(provenance: ReadonlyArray<Provenance>): Provenance[] {
  const marker: Provenance = { source: OFFLINE_PROVENANCE_SOURCE, ref: OFFLINE_NOTICE };
  if (provenance.some((p) => p.source === OFFLINE_PROVENANCE_SOURCE)) return [...provenance];
  return [marker, ...provenance];
}

/** The provenance `source` tag the offline path stamps when the 041 instruction layer was applied. */
export const INSTRUCTIONS_PROVENANCE_SOURCE = "ever:instructions-applied";

/**
 * Append an `instructions-applied` provenance entry when the 041 instruction layer shaped this turn
 * (FR-014). The `ref` is the preamble's stable `contentHash` so the served Output records WHICH
 * committed instruction set was applied — making the CREDS-FREE / offline path observable. Idempotent;
 * a no-op when no (or an empty-text) preamble was applied (the greenfield zero-cost case, FR-010).
 */
function withInstructionProvenance(
  provenance: ReadonlyArray<Provenance>,
  turn: AgentTurn,
): Provenance[] {
  const pre = turn.instructionPreamble;
  if (!pre || pre.text.trim().length === 0) return [...provenance];
  if (provenance.some((p) => p.source === INSTRUCTIONS_PROVENANCE_SOURCE)) return [...provenance];
  return [...provenance, { source: INSTRUCTIONS_PROVENANCE_SOURCE, ref: pre.contentHash }];
}

/** The model label for the trace on the offline path — the configured FIELD, never a real call. */
function modelLabel(config: AgentConfig): string {
  return `${config.model.vendor}/${config.model.name} (offline)`;
}

// --- Deterministic, schema-driven candidate synthesis ----------------------------------------

/** Catalog coordinates of the kit's default render catalog (matches @ever-zero/kit-html `defaultCatalog`). */
export const OFFLINE_DEFAULT_CATALOG_ID = "ever.kit.html.default";
/** The default catalog version stamped on the offline RenderPlan when the kit does not pin one. */
export const OFFLINE_DEFAULT_CATALOG_VERSION = "1.0.0";
/** The default component the offline RenderPlan renders — a Hero is present in every sensible kit. */
export const OFFLINE_DEFAULT_COMPONENT = "Hero";

/**
 * Synthesize the INITIAL deterministic candidate for the offline path — a REAL, minimal-but-valid
 * kit RenderPlan, NOT an empty `{}`.
 *
 * WHY (re-audit gap #3 / D4): under a PERMISSIVE schema (e.g. the console's default passthrough that
 * accepts any value) an empty `{}` candidate validates immediately, so the zero-cred `0` experience
 * used to render NOTHING. Instead we seed a sensible default render plan — a single {@link
 * OFFLINE_DEFAULT_COMPONENT Hero} carrying READABLE copy derived from the turn's intent — shaped like
 * the kit's `UIPlan` (`{ root: { component, props, children }, catalogId, catalogVersion, meta }`).
 *
 * For a permissive schema this real plan passes through unchanged, so `0` renders something real. For
 * a STRICT kit schema the issue-driven {@link fillFromIssues} repair loop still runs over this seed and
 * fills/repairs exactly what that schema requires (unknown keys are stripped by the validator on
 * success), so the offline Output remains schema-valid for ANY catalog — never vacuous.
 *
 * Hosts can override this with a richer fixture generator via {@link OfflineAgentDeps.synthesize}.
 */
export function synthesizeOfflinePlan(args: {
  turn: AgentTurn;
  schema: StandardSchemaV1<unknown, unknown>;
}): unknown {
  return defaultRenderPlan(args.turn);
}

/** Cap on the readable heading/title length so the offline copy stays a tidy one-liner. */
const OFFLINE_COPY_MAX = 80;

/**
 * A real, minimal kit {@link UIPlan}-shaped RenderPlan: one default-component root with readable copy
 * derived from the turn intent + a clear dev/offline subtitle, plus the kit catalog coordinates and a
 * determinism `meta`. Deterministic and pure: the same turn yields the same plan (snapshot-friendly).
 */
function defaultRenderPlan(turn: AgentTurn): {
  root: { component: string; props: Record<string, unknown>; children: unknown[] };
  catalogId: string;
  catalogVersion: string;
  meta: {
    intent: string;
    offline: true;
    seed?: string;
    instructions?: { contentHash: string; applied: true };
  };
} {
  const catalogId = String(turn.providerOptions?.["catalogId"] ?? OFFLINE_DEFAULT_CATALOG_ID);
  const catalogVersion = String(
    turn.providerOptions?.["catalogVersion"] ?? OFFLINE_DEFAULT_CATALOG_VERSION,
  );
  const title = headingFromIntent(turn.intent);
  // The 041 instruction layer, when applied to this turn (FR-014), is RECORDED on the plan meta so the
  // CREDS-FREE / offline path is OBSERVABLE — a host (or `0 why`) can see the served plan carries the
  // committed instruction set's `contentHash` + `applied: true`. ABSENT/empty-text ⇒ no `instructions`
  // key (the greenfield zero-cost case, FR-010). DATA on the plan meta, never markup.
  const applied = turn.instructionPreamble && turn.instructionPreamble.text.trim().length > 0;
  return {
    root: {
      component: OFFLINE_DEFAULT_COMPONENT,
      props: {
        title,
        subtitle:
          "Deterministic dev/offline preview — no model was called. Run `0 add <provider>` to go live.",
      },
      children: [],
    },
    catalogId,
    catalogVersion,
    meta: {
      intent: titleFromIntent(turn.intent),
      offline: true,
      ...(turn.seed !== undefined ? { seed: String(turn.seed) } : {}),
      ...(applied
        ? { instructions: { contentHash: turn.instructionPreamble!.contentHash, applied: true as const } }
        : {}),
    },
  };
}

/** The raw intent text of a turn (a bare string prompt, or a structured prompt's `intent`), trimmed. */
function intentText(intent: unknown): string {
  if (typeof intent === "string") return intent.trim();
  if (intent !== null && typeof intent === "object") {
    const inner = (intent as { intent?: unknown }).intent;
    if (typeof inner === "string") return inner.trim();
  }
  return "";
}

/** A clamped, single-line version of the raw intent (used as the determinism `meta.intent`). */
function titleFromIntent(intent: unknown): string {
  const raw = intentText(intent).replace(/\s+/g, " ");
  return raw.length > OFFLINE_COPY_MAX ? `${raw.slice(0, OFFLINE_COPY_MAX - 1).trimEnd()}…` : raw;
}

/**
 * A human-readable Hero heading derived from the turn intent: Title-Cased and clamped, with a clear
 * fallback so an empty/odd intent still yields readable copy (never an empty or `offline:` string).
 */
function headingFromIntent(intent: unknown): string {
  const raw = titleFromIntent(intent);
  if (raw.length === 0) return "Ever Zero — Offline Preview";
  // Title-case the first letter of each word for a heading-like read; keep the rest as authored.
  const titled = raw.replace(/\b([a-z])/g, (_m, c: string) => c.toUpperCase());
  return titled;
}

/** The minimal issue shape the filler reads (mirrors the Standard-Schema issue). */
interface FillIssue {
  message: string;
  path?: ReadonlyArray<PropertyKey | { key: PropertyKey }>;
}

/**
 * Deterministically fill the fields a Standard-Schema validation reported as missing/invalid, given
 * the current candidate and the issues from the last validate pass. For each issue we resolve its
 * dotted PATH and set a deterministic placeholder value INFERRED from the issue message + path leaf:
 *
 *   - a literal/enum constraint (`Invalid literal value, expected "page"`, `Invalid enum value`)
 *     adopts the FIRST expected option parsed from the message;
 *   - an "expected number/boolean/array/object" type adopts that type's zero/placeholder;
 *   - otherwise a short labelled string keyed off the field name (e.g. `"offline:title"`), so the
 *     output is human-recognizable as dev/offline data.
 *
 * Returns a NEW candidate (never mutates `current`); pure + deterministic, so the same issues always
 * produce the same fill. Issues at the ROOT (empty path) replace the whole candidate with the typed
 * placeholder so a non-object root schema (e.g. an array plan) also converges.
 */
export function fillFromIssues(current: unknown, issues: ReadonlyArray<FillIssue>, turn?: AgentTurn): unknown {
  let next = clone(current);
  for (const issue of issues) {
    const path = normalizePath(issue.path);
    // The value already at this path (if any) lets a min/length ("too small") issue GROW the existing
    // array/string rather than clobbering it with a wrong type — so the loop converges monotonically.
    const existing = getAtPath(next, path);
    const value = placeholderForIssue(issue, path, existing, turn);
    if (path.length === 0) {
      // Root-level type mismatch (e.g. schema expects an array but we have {}): replace wholesale.
      next = value;
    } else {
      next = setAtPath(next, path, value);
    }
  }
  return next;
}

/** Read the value at a dotted path, or `undefined` when any segment is absent. */
function getAtPath(target: unknown, path: Array<string | number>): unknown {
  let cur: unknown = target;
  for (const seg of path) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string | number, unknown>)[seg as string | number];
  }
  return cur;
}

/** Normalize a Standard-Schema issue path to a flat list of string/number keys. */
function normalizePath(path: FillIssue["path"]): Array<string | number> {
  if (!path) return [];
  return path.map((seg) => {
    const key = typeof seg === "object" && seg !== null ? seg.key : seg;
    return typeof key === "number" ? key : String(key);
  });
}

/**
 * A deterministic placeholder value for one issue, inferred from its message, the field name, and the
 * value ALREADY at that path (so a min/length constraint can grow the existing array/string).
 */
function placeholderForIssue(
  issue: FillIssue,
  path: Array<string | number>,
  existing: unknown,
  turn?: AgentTurn,
): unknown {
  const leaf = path.length > 0 ? String(path[path.length - 1]) : "value";
  const msg = issue.message.toLowerCase();

  // 1) Literal / enum: adopt the first expected option parsed from the message (keeps unions valid).
  const expected = parseExpectedLiteral(issue.message);
  if (expected !== undefined) return expected;

  // 2) Min-length / "too small" / non-empty constraints: GROW the existing value to satisfy them.
  //    - an empty (or absent) array gets enough labelled elements to clear the minimum;
  //    - an empty (or too-short) string gets a non-empty labelled string.
  //    Covers Zod v3 ("must contain at least N element(s)/character(s)"), Zod v4 ("Too small:
  //    expected array to have >=N items", "… string to have >=N characters"), Valibot/ArkType
  //    ("Invalid length: expected >=N", "must be at least N"), and bare "non-empty"/"required min".
  if (isTooSmall(msg)) {
    const min = Math.max(1, parseMinimum(issue.message));
    // Array growth when the existing value is an array OR the message clearly names an array/element
    // length (not a string-character or numeric-value minimum).
    const arrayShaped = Array.isArray(existing) || /\b(array|element|item)s?\b/.test(msg);
    if (arrayShaped && !/\bcharacters?\b/.test(msg)) {
      const arr = Array.isArray(existing) ? [...existing] : [];
      while (arr.length < min) arr.push(offlineString(leaf, turn));
      return arr;
    }
    // A numeric minimum (e.g. `>= 1`) with no string/array wording → satisfy with the bound itself.
    if (mentionsNumericType(msg) && !/\bcharacters?\b/.test(msg)) return min;
    // default to a labelled string long enough to clear a character minimum.
    return offlineString(leaf, turn, min);
  }

  // 3) Typed placeholders inferred from the "expected <type>" wording (Zod/Valibot/ArkType phrasing).
  if (mentionsType(msg, ["number", "integer", "bigint"])) return 0;
  if (mentionsType(msg, ["boolean"])) return false;
  if (mentionsType(msg, ["array"])) return [];
  if (mentionsType(msg, ["object", "record"])) return {};
  if (/\bexpected\b/.test(msg) && /\bnull\b/.test(msg)) return null;

  // 4) Default: a short labelled offline string keyed off the field name (human-recognizable).
  return offlineString(leaf, turn);
}

/**
 * Parse the first EXPECTED literal/enum option out of a validation message, when present. Handles the
 * common phrasings across validators and versions:
 *   - Zod v3 literal: `Invalid literal value, expected "page"`
 *   - Zod v4 literal: `Invalid input: expected "page"`
 *   - Zod v3 enum:    `Invalid enum value. Expected 'a' | 'b', received 'c'`
 *   - Zod v4 enum:    `Invalid option: expected one of "a"|"b"`
 *   - Valibot/ArkType: `Expected "page"`, `must be "page"`
 *   - Bare scalar:    `expected 42`, `expected true`
 * We deliberately take the FIRST option BEFORE any `, received …` tail so the parsed value is an
 * EXPECTED option (a valid choice), never the rejected RECEIVED value. Returns the raw literal
 * (string|number|boolean) or `undefined` when no expected literal is present.
 */
function parseExpectedLiteral(message: string): string | number | boolean | undefined {
  // Only consider the text up to a `received …` clause so we never adopt the rejected value.
  // String.prototype.split always returns a non-empty array, so `[0]` is never undefined; the
  // `?? message` is defense-in-depth that no input can reach.
  /* v8 ignore next */
  const head = message.split(/,?\s*received\b/i)[0] ?? message;

  // Quoted literal/enum option immediately after the word "expected" (optionally "one of"): "x" / 'x'.
  const quoted = /expected\s+(?:one of\s+)?[^"']*["']([^"']+)["']/i.exec(head);
  if (quoted?.[1] !== undefined) return coerceScalar(quoted[1]);

  // Valibot/ArkType "must be \"x\"" phrasing (no "expected" keyword).
  const mustBe = /must be\s+["']([^"']+)["']/i.exec(head);
  if (mustBe?.[1] !== undefined) return coerceScalar(mustBe[1]);

  // Bare expected scalar: `expected 42` / `expected true` (number/boolean literal, unquoted).
  const bare = /expected\s+(-?\d+(?:\.\d+)?|true|false)\b/i.exec(head);
  if (bare?.[1] !== undefined) return coerceScalar(bare[1]);
  return undefined;
}

/** Coerce a parsed literal token to its scalar type (number/boolean/string). */
function coerceScalar(token: string): string | number | boolean {
  if (token === "true") return true;
  if (token === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(token)) return Number(token);
  return token;
}

/**
 * A short, deterministic, human-recognizable offline placeholder string for a field. When a minimum
 * character length is given (a string-length constraint), the label is padded deterministically so it
 * always clears the bound — never a too-short string that would re-fail the same constraint.
 */
function offlineString(leaf: string, turn?: AgentTurn, minLen = 1): string {
  const seedTag = turn?.seed !== undefined ? `#${turn.seed}` : "";
  let out = `offline:${leaf}${seedTag}`;
  // Pad deterministically (repeat the leaf) until the minimum length is met — keeps it readable.
  while (out.length < minLen) out += `-${leaf || "x"}`;
  return out;
}

/** True when a validation message describes a too-small / minimum-length / non-empty constraint. */
function isTooSmall(msg: string): boolean {
  return (
    /too small/.test(msg) ||
    /at least/.test(msg) ||
    /greater than or equal/.test(msg) ||
    /non.?empty/.test(msg) ||
    /\bminimum\b/.test(msg) ||
    />=\s*\d/.test(msg) ||
    /must contain/.test(msg) ||
    /invalid length/.test(msg) ||
    /to have\b/.test(msg)
  );
}

/** Parse the integer minimum from a "too small" message (e.g. `>=2`, `at least 3`), defaulting to 1. */
function parseMinimum(message: string): number {
  const m =
    />=\s*(\d+)/.exec(message) ??
    /at least\s+(\d+)/i.exec(message) ??
    /minimum(?:\s+of)?\s+(\d+)/i.exec(message) ??
    /greater than or equal to\s+(\d+)/i.exec(message);
  if (m?.[1] !== undefined) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 1;
}

/** True when the message names a numeric type (so a numeric minimum is satisfied with the bound). */
function mentionsNumericType(msg: string): boolean {
  return /\b(number|integer|bigint)\b/.test(msg);
}

/**
 * True when the message clearly asserts an EXPECTED/RECEIVED type mismatch for one of `types`. We
 * require both a type word AND the `expected`/`received` framing so a coincidental mention (e.g. a
 * field literally named "number") does not trigger a wrong-typed placeholder.
 */
function mentionsType(msg: string, types: readonly string[]): boolean {
  if (!/\bexpected\b/.test(msg) && !/\breceived\b/.test(msg)) return false;
  return types.some((t) => new RegExp(`\\b${t}\\b`).test(msg));
}

/** Structured-clone-ish deep copy of a plain JSON candidate (arrays/objects/scalars only). */
function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => clone(v)) as unknown as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = clone(v);
    return out as unknown as T;
  }
  return value;
}

/** Set `value` at the dotted `path` in `target`, creating intermediate objects/arrays as needed. */
function setAtPath(target: unknown, path: Array<string | number>, value: unknown): unknown {
  // The only caller (fillFromIssues) handles the empty-path case separately (wholesale replacement)
  // and recursion always terminates at `rest.length === 0` below, so this top-level guard is
  // unreachable defense-in-depth; kept for correctness of setAtPath as a standalone helper.
  /* v8 ignore next */
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  const isIndex = typeof head === "number";
  // Choose/repair the container for this level (array for a numeric key, object otherwise).
  const container: Record<string | number, unknown> = isIndex
    ? (Array.isArray(target) ? [...(target as unknown[])] : []) as unknown as Record<string | number, unknown>
    : (target !== null && typeof target === "object" && !Array.isArray(target)
        ? { ...(target as Record<string, unknown>) }
        : {});
  const child = (container as Record<string | number, unknown>)[head as string | number];
  (container as Record<string | number, unknown>)[head as string | number] =
    rest.length === 0 ? value : setAtPath(child, rest, value);
  return container;
}
