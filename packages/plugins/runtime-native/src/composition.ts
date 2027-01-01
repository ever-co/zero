/**
 * 063 FR-001–009. A private, per-turn catalog. Search only discloses metadata.
 * A new decision on the validated arguments is required for every execution.
 */
import type {
  GenOpts, ModelStep, ModelStepPlan, InstructionPreamble, MemoryStore, ModelRef, SkillRef, ToolDef, ToolSet,
} from "@ever-zero/core";
import type { NativeInteractionContext } from "./interactions.js";

export interface TurnContext extends NativeInteractionContext {
  /** Aborted at settlement, on local cancellation or on timeout. */
  readonly signal: AbortSignal;
}

export interface CatalogEntry {
  readonly namespace: string;
  readonly tool: ToolDef;
  /** A short input example or usage description with no secrets. */
  readonly usage: string;
}

export interface TurnResources {
  readonly catalog?: readonly CatalogEntry[];
  readonly skills?: readonly SkillRef[];
  readonly memory?: MemoryStore;
  readonly model?: ModelRef;
  readonly instructions?: InstructionPreamble;
}

export type CompositionEvent = Readonly<{
  operation: "step" | "selection" | "search" | "call";
  outcome: "started" | "completed" | "unavailable";
}>;

/** Select only names and skill IDs already granted to this turn. */
export interface StepSelection extends Omit<ModelStepPlan, "skills"> {
  readonly namespaces: readonly string[];
  readonly skills?: readonly string[];
}

export interface NativeComposition {
  planStep?(ctx: TurnContext, step: ModelStep): StepSelection | Promise<StepSelection>;
  select(ctx: TurnContext): TurnResources | Promise<TurnResources>;
  /** Must decide independently for disclosure and execution. Check the actual resource and caller. */
  authorize(ctx: TurnContext, grant:
    | { readonly kind: "discover"; readonly name: string }
    | { readonly kind: "invoke"; readonly name: string; readonly input: unknown },
  ): boolean | Promise<boolean>;
  /** Metadata only. Failing observers cannot change an authorization decision. */
  observe?(event: CompositionEvent): void | Promise<void>;
  readonly maxOperations?: number;
  readonly maxSteps?: number;
}

const unavailable = Object.freeze({ ok: false, error: "Tool unavailable" });
const key = /^[a-z][a-z0-9_-]{0,30}$/;
const qualified = /^[a-z][a-z0-9_-]{0,30}\.[a-z][a-z0-9_-]{0,30}$/;

function bounded(value: unknown, length: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= length;
}

function jsonCopy(value: unknown, limit: number): unknown {
  const serialized = JSON.stringify(value, (_key, v: unknown) => {
    if (v === null || typeof v === "boolean" || typeof v === "string" ||
        (typeof v === "number" && Number.isFinite(v)) || Array.isArray(v) ||
        (v && typeof v === "object" && (Object.getPrototypeOf(v) === Object.prototype ||
          Object.getPrototypeOf(v) === null))) return v;
    throw new Error("Non-JSON tool payload");
  });
  if (Buffer.byteLength(serialized) > limit) throw new Error("Tool payload exceeds budget");
  return JSON.parse(serialized);
}

function asRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function ranked(
  catalog: ReadonlyMap<string, CatalogEntry>, allowed: ReadonlySet<string>, query: string,
) {
  const term = query.trim().toLowerCase();
  const words = term.split(/\s+/);
  const first = words[0]!;
  const prefix = first.includes(".") ? first.slice(0, first.indexOf(".")) : undefined;
  const matches = [];
  for (const [name, { namespace, usage, tool }] of catalog) {
    if (!allowed.has(namespace) || (prefix !== undefined && prefix !== namespace)) continue;
    const description = tool.description ?? "";
    const text = name + " " + description.toLowerCase();
    const rank = name === term ? 0
      : tool.name === term ? 1
      : namespace === term ? 2
      : name.startsWith(term) || tool.name.startsWith(term) ? 3
      : words.every(word => text.includes(word)) ? 4 : -1;
    if (rank >= 0) matches.push({ rank, hit: { name, description, usage } });
  }
  return matches.sort((a, b) => a.rank - b.rank);
}

function schema(search: boolean) {
  function valid(value: unknown) {
    if (!asRecord(value)) return false;
    return search
      ? Object.hasOwn(value, "query") && bounded(value.query, 96) &&
        Object.keys(value).every(k => k === "query" || k === "limit") &&
        (!Object.hasOwn(value, "limit") || (typeof value.limit === "number" &&
          Number.isInteger(value.limit) && value.limit >= 1 && value.limit <= 50))
      : Object.keys(value).length === 2 && Object.hasOwn(value, "name") && Object.hasOwn(value, "input") &&
        typeof value.name === "string" && qualified.test(value.name) && asRecord(value.input);
  }
  const definition = () => ({
    type: "object", additionalProperties: false,
    properties: search ? {
      query: { type: "string", minLength: 1, maxLength: 96 },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    }
      : { name: { type: "string", pattern: qualified.source }, input: { type: "object", additionalProperties: true } },
    required: search ? ["query"] : ["name", "input"],
  });
  return { "~standard": {
    vendor: "@ever-zero/runtime-native", version: 1 as const,
    validate: (value: unknown) => valid(value) ? { value } : { issues: [{ message: "Invalid catalog request" }] },
    jsonSchema: { input: definition, output: definition },
  } };
}

export async function composeTurn(
  policy: NativeComposition, ctx: TurnContext, ensureActive: () => void, maxTokens: number,
): Promise<GenOpts> {
  const maxSteps = policy.maxSteps ?? 8;
  const maxOperations = policy.maxOperations ?? 12;
  if (![maxSteps, maxOperations].every(n => Number.isSafeInteger(n) && n > 0 && n <= 64)) {
    throw new Error("Invalid composition limits");
  }
  const active = () => { ctx.signal.throwIfAborted(); ensureActive(); };
  const emit = (operation: CompositionEvent["operation"], outcome: CompositionEvent["outcome"]) => {
    try {
      void Promise.resolve(policy.observe?.(Object.freeze({ operation, outcome }))).catch(() => undefined);
    } catch { /* Diagnostics do not control the turn. */ }
  };
  const context = () => ({ ...ctx, scope: { ...ctx.scope }, files: structuredClone(ctx.files) });
  const catalog = new Map<string, CatalogEntry>();
  const visible = new Set<string>();
  let selected: TurnResources;
  emit("selection", "started");
  try {
    active();
    selected = await policy.select(context());
    active();
    if ((selected.catalog?.length ?? 0) > 128) throw new Error("Catalog limit");
    for (const entry of selected.catalog ?? []) {
      const { namespace, tool, usage } = entry;
      const name = namespace + "." + tool.name;
      if (!bounded(namespace, 31) || !key.test(namespace) || !bounded(tool.name, 31) || !key.test(tool.name) ||
          catalog.has(name) || !bounded(usage, 384) || (tool.description !== undefined && !bounded(tool.description, 384)) ||
          typeof tool.execute !== "function" || typeof tool.inputSchema?.["~standard"]?.validate !== "function") {
        throw new Error("Invalid tool");
      }
      catalog.set(name, { namespace, usage, tool: { ...tool } });
    }
  } catch {
    emit("selection", "unavailable");
    throw new Error("Turn resources unavailable");
  }
  emit("selection", "completed");

  // A new decision invalidates in-flight work, even if a namespace returns in a later step.
  const decide = policy.planStep?.bind(policy);
  const known = new Set([...catalog.values()].map(item => item.namespace));
  let allowed = decide ? new Set<string>() : known;
  let epoch = 0;
  let deciding = false;
  const skills = new Map<string, SkillRef>();
  if (decide) {
    for (const skill of selected.skills ?? []) {
      if (!bounded(skill.id, 128) || skills.has(skill.id) || skills.size >= 64) throw new Error("Invalid skill");
      skills.set(skill.id, skill);
    }
  }
  const planStep: GenOpts["planStep"] = decide && (async metrics => {
    active();
    if (deciding || metrics.step !== epoch || epoch >= maxSteps) throw new Error("Step unavailable");
    deciding = true;
    epoch++;
    allowed = new Set();
    emit("step", "started");
    try {
      const plan = await decide(context(), Object.freeze({ ...metrics }));
      active();
      const names = new Set(plan.namespaces);
      const ids = new Set(plan.skills);
      if (!Array.isArray(plan.namespaces) || plan.namespaces.length !== names.size ||
          (plan.skills !== undefined && (!Array.isArray(plan.skills) || ids.size !== plan.skills.length)) ||
          [...names].some(n => !known.has(n)) || [...ids].some(id => !skills.has(id))) {
        throw new Error("Unknown selection");
      }
      const { keepToolSteps: keep, maxTokens: tokens, model, reasoning, cache } = plan;
      if ((keep !== undefined && (!Number.isSafeInteger(keep) || keep < 0 || keep > 64)) ||
          (tokens !== undefined && (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > maxTokens))) {
        throw new Error("Invalid step limits");
      }
      if (keep !== undefined && keep < metrics.toolSteps) visible.clear();
      for (const name of visible) if (!names.has(catalog.get(name)!.namespace)) visible.delete(name);
      allowed = names;
      deciding = false;
      emit("step", "completed");
      return {
        model, reasoning, cache, maxTokens: tokens, keepToolSteps: keep,
        skills: [...ids].map(id => skills.get(id)!),
      };
    } catch {
      emit("step", "unavailable");
      throw new Error("Step unavailable");
    }
  });

  let operations = 0;
  function operation(kind: "search" | "call", action: (
    args: Record<string, unknown>, check: () => void,
  ) => Promise<unknown>) {
    const inputSchema = schema(kind === "search");
    return {
      name: "catalog_" + kind, source: "wired" as const, inputSchema,
      description: kind === "search"
        ? "Search available tools by keyword. Returns names and usage examples for catalog_call."
        : "Call a previously discovered tool by its exact qualified name and JSON input object.",
      async execute(args: unknown) {
        try {
          const started = epoch;
          const check = () => {
            active();
            if (deciding || started !== epoch || (decide && epoch === 0)) throw new Error("Inactive step");
          };
          check();
          if (++operations > maxOperations) throw new Error("Operation limit");
          emit(kind, "started");
          const input = jsonCopy(args, 8192);
          if (!asRecord(input) || inputSchema["~standard"].validate(input).issues) throw new Error("Bad input");
          // 063 FR-011. An operator name alone cannot reveal anything about a private catalog.
          if (kind === "search" && /^catalog_(?:search|call)(?:\s|$)/i.test(String(input.query).trimStart())) {
            emit(kind, "unavailable");
            return {
              ok: false, code: "catalog_command",
              error: "Call catalog_search or catalog_call directly. Search with plain keywords or a qualified tool name.",
            };
          }
          const value = await action(input, check);
          check();
          const data = jsonCopy(value, 16_384);
          check();
          // Grant visibility only for entries that made it through the entire response budget.
          if (kind === "search") for (const hit of data as { name: string }[]) visible.add(hit.name);
          emit(kind, "completed");
          return { ok: true, data };
        } catch {
          emit(kind, "unavailable");
          return unavailable;
        }
      },
    };
  }
  const tools: ToolSet = {
    catalog_search: operation("search", async ({ query, limit = 8 }, check) => {
      const hits = [];
      let bytes = 2;
      for (const { hit } of ranked(catalog, allowed, String(query))) {
        check();
        const permitted = await policy.authorize(context(), { kind: "discover", name: hit.name });
        check();
        if (permitted !== true) continue;
        bytes += (hits.length ? 1 : 0) + Buffer.byteLength(JSON.stringify(hit));
        if (bytes > 16_384) break;
        hits.push(hit);
        if (hits.length === limit) break;
      }
      return hits;
    }),
    catalog_call: operation("call", async ({ name, input }, check) => {
      if (typeof name !== "string" || !visible.has(name)) throw new Error("Unknown tool");
      const { namespace, tool } = catalog.get(name)!;
      if (!allowed.has(namespace)) throw new Error("Inactive namespace");
      const validated = await tool.inputSchema["~standard"].validate(input);
      if (validated.issues) throw new Error("Bad input");
      const payload = jsonCopy(validated.value, 8192);
      check();
      const permitted = await policy.authorize(context(), { kind: "invoke", name, input: structuredClone(payload) });
      check();
      if (permitted !== true) throw new Error("Not permitted");
      return tool.execute!(payload);
    }),
  };
  return {
    ...(catalog.size ? { tools } : {}),
    ...(selected.model !== undefined && { model: selected.model }),
    ...(selected.memory && { memory: selected.memory }),
    ...(planStep ? { planStep } : selected.skills && { skills: [...selected.skills] }),
    ...(selected.instructions && { providerOptions: { instructionPreamble: selected.instructions } }),
    stopWhen: { kind: "stepCount", n: maxSteps },
  };
}
