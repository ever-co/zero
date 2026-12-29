/**
 * 063 FR-001–005. A private, per-turn catalog. Search only discloses metadata.
 * A new decision on the validated arguments is required for every execution.
 */
import type {
  GenOpts, InstructionPreamble, MemoryStore, ModelRef, SkillRef, ToolDef, ToolSet,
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
  operation: "selection" | "search" | "call";
  outcome: "started" | "completed" | "unavailable";
}>;

export interface NativeComposition {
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

function schema(search: boolean) {
  function valid(value: unknown) {
    if (!asRecord(value)) return false;
    return search
      ? Object.keys(value).length === 1 && Object.hasOwn(value, "query") && bounded(value.query, 96)
      : Object.keys(value).length === 2 && Object.hasOwn(value, "name") && Object.hasOwn(value, "input") &&
        typeof value.name === "string" && qualified.test(value.name) && asRecord(value.input);
  }
  const definition = () => ({
    type: "object", additionalProperties: false,
    properties: search ? { query: { type: "string", minLength: 1, maxLength: 96 } }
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
  policy: NativeComposition, ctx: TurnContext, ensureActive: () => void,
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

  let operations = 0;
  function operation(kind: "search" | "call", action: (args: Record<string, unknown>) => Promise<unknown>) {
    const inputSchema = schema(kind === "search");
    return {
      name: "catalog_" + kind, source: "wired" as const, inputSchema,
      description: kind === "search"
        ? "Search available tools by keyword. Returns names and usage examples for catalog_call."
        : "Call a previously discovered tool by its exact qualified name and JSON input object.",
      async execute(args: unknown) {
        try {
          active();
          if (++operations > maxOperations) throw new Error("Operation limit");
          emit(kind, "started");
          const input = jsonCopy(args, 8192);
          if (!asRecord(input) || inputSchema["~standard"].validate(input).issues) throw new Error("Bad input");
          const value = await action(input);
          active();
          const data = jsonCopy(value, 16_384);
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
    catalog_search: operation("search", async ({ query }) => {
      const hits = [];
      const term = String(query).trim().toLowerCase();
      for (const [name, { usage, tool }] of catalog) {
        const description = tool.description ?? "";
        if (!(name + " " + description).toLowerCase().includes(term)) continue;
        active();
        const allowed = await policy.authorize(context(), { kind: "discover", name });
        active();
        if (allowed !== true) continue;
        hits.push({ name, description, usage });
        if (hits.length >= 8) break;
      }
      for (const hit of hits) visible.add(hit.name);
      return hits;
    }),
    catalog_call: operation("call", async ({ name, input }) => {
      if (typeof name !== "string" || !visible.has(name)) throw new Error("Unknown tool");
      const { tool } = catalog.get(name)!;
      const validated = await tool.inputSchema["~standard"].validate(input);
      if (validated.issues) throw new Error("Bad input");
      const payload = jsonCopy(validated.value, 8192);
      active();
      const allowed = await policy.authorize(context(), { kind: "invoke", name, input: structuredClone(payload) });
      active();
      if (allowed !== true) throw new Error("Not permitted");
      return tool.execute!(payload);
    }),
  };
  return {
    ...(catalog.size ? { tools } : {}),
    ...(selected.model !== undefined && { model: selected.model }),
    ...(selected.memory && { memory: selected.memory }),
    ...(selected.skills && { skills: [...selected.skills] }),
    ...(selected.instructions && { providerOptions: { instructionPreamble: selected.instructions } }),
    stopWhen: { kind: "stepCount", n: maxSteps },
  };
}
