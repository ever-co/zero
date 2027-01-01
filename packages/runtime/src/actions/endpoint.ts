/**
 * 067 FR-002–004. A browser names a prior operation. The authenticated server
 * resolves the delivery and current turn. No provider session ID crosses the wire.
 */
import { applicationDataName, conversationView, type ApplicationDataReader, type ConversationControls, type ConversationSnapshot } from "@ever-zero/core";
import { z } from "zod";
import { createConversationAction, deliveryKey, type ConversationAction } from "./conversation.js";
import { createServerAction, type ActionContext } from "./handler.js";

export interface ConversationEndpoint extends ConversationAction {
  /** Select one approved item on the retained turn. Enforce an independent data grant. */
  readonly card?: {
    readonly id: string;
    reader(actor: ActionContext, turnId: string): ApplicationDataReader | Promise<ApplicationDataReader>;
  };
  /** Mount /steer for hosts that support exclusive, named corrections. Disabled by default. */
  readonly steering?: boolean;
  /** Look up an admission only within this actor's tenant, principal and current binding. */
  receipts(actor: ActionContext, operation: string): Promise<readonly string[] | undefined>;
  /** Append only if previous still names this operation's latest delivery. */
  continued(actor: ActionContext, operation: string, previous: string, next: string): void | Promise<void>;
  invalidateControl(actor: Pick<ActionContext, "tenantId" | "principalId" | "action">): void | Promise<void>;
}

const lookup = z.strictObject({ operation: z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/) });
// Deliberately strip extra fields from the application value.
const cardValue = z.object({
  label: z.string().max(256).refine(label => !/^[\s\u0085]*$/u.test(label) &&
    !/[\0-\x1f\x7f\u0085\u2028\u2029\ud800-\udfff]/u.test(label) && new TextEncoder().encode(label).length <= 256),
  completed: z.number().int().min(0),
  total: z.number().int().min(1).max(1_000_000_000),
}).refine(value => value.completed <= value.total);
const correction = lookup.extend({
  message: z.string().min(1).max(8192).refine(s => !!s.trim() &&
    !/[\0\ud800-\udfff]/u.test(s) && new TextEncoder().encode(s).length <= 8192),
});
const field = z.string().min(1).max(256).refine(value => !!value.trim());
const answer = lookup.extend({
  interactionId: field,
  optionId: field.optional(),
  text: z.string().min(1).max(4096).optional(),
}).refine(value => (value.text === undefined) !== (value.optionId === undefined));

type Turn = ConversationSnapshot["turns"][number];
const refused = { ok: false, reason: "forbidden" } as const;
const stale = { ok: false, reason: "conflict" } as const;

async function current(controls: ConversationControls, chain: readonly string[]): Promise<Turn | undefined> {
  const snapshot = await controls.inspect?.();
  return snapshot && conversationView(snapshot).forOperation(chain);
}

/** Rebuild the public shape. Never pass through provider or tool fields. */
function prompts(turn: Turn) {
  return (turn.prompts ?? []).filter(p => turn.pending.includes(p.id)).map(p => ({
    id: p.id, kind: p.kind, prompt: p.prompt, allowFreeform: p.allowFreeform,
    options: p.options.map(({ id, label }) => ({ id, label })),
  }));
}

async function view(controls: ConversationControls, chain: readonly string[], steering = false) {
  const receipt = chain.at(-1)!;
  const snapshot = await controls.inspect?.(undefined, { observe: receipt });
  const selected = snapshot && conversationView(snapshot);
  const turn = selected?.forOperation(chain);
  const observed = selected?.observation;
  if (!turn || (observed && (observed.receipt !== receipt || observed.status !== turn.status))) {
    return { status: "missing" };
  }
  if (turn.status === "completed") {
    const reply = observed ?? await controls.recover?.(receipt);
    if (reply?.status !== "completed" || reply.receipt !== receipt || typeof reply.text !== "string") return { status: "missing" };
    return { status: "completed", text: reply.text };
  }
  if (turn.status === "awaiting-input") return { status: turn.status, prompts: prompts(turn) };
  if (turn.status !== "running") return { status: turn.status };
  const progress = observed ?? await controls.progress?.(receipt);
  if (progress?.status === "missing") return { status: "missing" };
  return {
    status: "running",
    ...(progress?.status === "running" && progress.preview !== undefined ? { preview: progress.preview } : {}),
    canCancel: controls.behavior?.interrupt === "turn",
    ...(steering && controls.steer && turn.corrections?.available && { canSteer: true }),
  };
}

/** Mount at the configured URL and its /view, /cancel, /respond and optional /steer and /card children. */
export function createConversationEndpoint(options: ConversationEndpoint): (request: Request) => Promise<Response> {
  const { url, action, binding, resolve, receipts, continued, ledger, invalidateControl } = options;
  if (url.endsWith("/")) throw new TypeError("Conversation endpoint must end in a route name");
  async function find(actor: ActionContext, operation: string) {
    const entries = await receipts(actor, operation);
    if (!entries?.length || entries.length > 256 || entries.some(id => !id) || new Set(entries).size !== entries.length) return;
    const chain = [...entries];
    const controls = await resolve(actor);
    if (controls) return { chain, controls };
  }
  const writes = {
    authenticate: options.authenticate, verifyCsrf: options.verifyCsrf, audit: options.audit,
    ledger: { run: (op: Parameters<typeof ledger.run>[0]) =>
      ledger.run({ ...op, scope: JSON.stringify([binding, op.scope]) }) },
    invalidate: (_: unknown, actor: Pick<ActionContext, "tenantId" | "principalId" | "action">) => invalidateControl(actor),
  };
  const send = createConversationAction(options);
  const read = createServerAction<z.infer<typeof lookup>>({
    ...writes, url: url + "/view", action: action + ".view", input: lookup,
    // Observations are read-only and always fresh. Never store previews in an action receipt.
    ledger: { run: operation => operation.mutate() },
    async execute({ operation }, actor) {
      const match = await find(actor, operation);
      return { ok: true, data: match ? await view(match.controls, match.chain, !!steer) : { status: "missing" } };
    },
  });
  const cardId = options.card?.id;
  const reader = options.card?.reader.bind(options.card);
  if (options.card && (!applicationDataName(cardId) || !reader)) throw new TypeError("Invalid card binding");
  const card = reader && cardId && createServerAction<z.infer<typeof lookup>>({
    ...writes, url: url + "/card", action: action + ".card", input: lookup,
    ledger: { run: operation => operation.mutate() },
    async execute({ operation }, actor) {
      const match = await find(actor, operation);
      const turn = match && await current(match.controls, match.chain);
      const missing = { ok: true, data: { status: "missing" } } as const;
      if (!turn) return missing;
      try {
        const feed = await reader(actor, turn.turnId);
        const item = await feed.latest(cardId);
        if (!item) return missing;
        if (item.id !== cardId) return refused;
        const parsed = cardValue.safeParse(item.value);
        if (!parsed.success) return refused;
        return { ok: true, data: { status: "available", ...parsed.data } };
      } catch { return refused; }
    },
  });
  const steer = options.steering === true && createServerAction<z.infer<typeof correction>>({
    ...writes, url: url + "/steer", action: action + ".steer", input: correction,
    async execute({ operation, message }, actor) {
      if (operation === actor.idempotencyKey) return stale;
      const match = await find(actor, operation);
      if (!match?.controls.steer) return refused;
      const turn = await current(match.controls, match.chain);
      if (turn?.status !== "running" || !turn.corrections?.available) return stale;
      await match.controls.steer(turn.turnId, message, { idempotencyKey: await deliveryKey(options, actor) });
      return { ok: true, data: await view(match.controls, match.chain, true) };
    },
  });
  const cancel = createServerAction<z.infer<typeof lookup>>({
    ...writes, url: url + "/cancel", action: action + ".cancel", input: lookup,
    async execute({ operation }, actor) {
      const match = await find(actor, operation);
      if (!match || match.controls.behavior?.interrupt !== "turn") return refused;
      const turn = await current(match.controls, match.chain);
      if (turn?.status !== "running") return stale;
      await match.controls.cancel(turn.turnId);
      return { ok: true, data: await view(match.controls, match.chain) };
    },
  });
  const respond = createServerAction<z.infer<typeof answer>>({
    ...writes, url: url + "/respond", action: action + ".respond", input: answer,
    async execute({ operation, ...input }, actor) {
      const match = await find(actor, operation);
      if (!match) return refused;
      const turn = await current(match.controls, match.chain);
      if (turn?.status !== "awaiting-input" || turn.pending.length !== 1) return stale;
      const prompt = prompts(turn).find(p => p.id === input.interactionId);
      if (!prompt || (input.optionId !== undefined
        ? !prompt.options.some(choice => choice.id === input.optionId)
        : !prompt.allowFreeform || !input.text?.trim())) return stale;
      const append = async (id: string) => {
        const previous = match.chain.at(-1)!;
        if (previous === id) return;
        if (!id || match.chain.length >= 256 || match.chain.includes(id)) throw new Error("Invalid continuation");
        await continued(actor, operation, previous, id);
        match.chain.push(id);
      };
      const reply = await match.controls.respond([input], undefined, append);
      await append(reply.receipt);
      return { ok: true, data: await view(match.controls, match.chain) };
    },
  });
  return request => {
    if (request.url === url + "/view") return read(request);
    if (card && request.url === url + "/card") return card(request);
    if (steer && request.url === url + "/steer") return steer(request);
    if (request.url === url + "/cancel") return cancel(request);
    if (request.url === url + "/respond") return respond(request);
    return send(request);
  };
}
