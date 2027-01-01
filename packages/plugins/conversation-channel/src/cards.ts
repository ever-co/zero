/** 066 FR-006. Correlate a verified private answer with one currently open prompt. */
import { createHash } from "node:crypto";
import { describeInteraction, type InteractionAnswer, type InteractionPrompt } from "@ever-zero/core";

export interface CardContext {
  readonly audience: "private" | "public" | "unknown";
  /** Opaque binding issued by the host. Never obtain this from the action. */
  readonly route: string;
}
export interface CardControl {
  readonly mode: "option" | "text";
  readonly label: string;
  readonly action: string;
}
export interface PrivateCard {
  readonly prompt: string;
  readonly controls: readonly CardControl[];
}

function bounded(s: string, n: number): boolean {
  return typeof s === "string" && s.trim() !== "" && !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(s) &&
    Buffer.byteLength(s) <= n;
}

/** Pass only a freshly inspected pending prompt after checking private channel access. */
export function privateCard(context: CardContext, current: InteractionPrompt): PrivateCard | undefined {
  const { audience, route } = context;
  if (audience !== "private" || !bounded(route, 256)) return;
  const item = describeInteraction(current.id, current);
  if (!item || !bounded(item.id, 256) || !bounded(item.prompt, 4096)) return;
  const { id, kind, prompt, options, allowFreeform } = item;
  if (kind === "approval") {
    if (current.allowFreeform || options.length !== 2 ||
        options[0]?.id !== "approve" || options[0].label !== "Approve" ||
        options[1]?.id !== "deny" || options[1].label !== "Deny") return;
  } else if (kind !== "question" || (allowFreeform && options.length > 0) || options.length > 16) return;
  const digest = createHash("sha256");
  const add = (s: string) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(Buffer.byteLength(s));
    digest.update(length).update(s);
  };
  for (const part of ["card-v1", route, id, kind, prompt]) add(part);
  for (const { id, label } of options) {
    if (!bounded(id, 128) || !bounded(label, 512)) return;
    add(id);
    add(label);
  }
  const prefix = digest.digest("hex") + ".";
  return { prompt, controls: allowFreeform ?
    [{ mode: "text", label: "Answer", action: prefix + "text" }] :
    options.map(({ label }, i) => ({ mode: "option", label, action: prefix + i })) };
}

/** A correlation match alone confers no authority. The session still validates and consumes the answer. */
export function privateAnswer(
  context: CardContext, current: InteractionPrompt, action: string, text?: string,
): InteractionAnswer | undefined {
  const card = privateCard(context, current);
  if (!card) return;
  const index = card.controls.findIndex(control => control.action === action);
  if (index < 0) return;
  if (card.controls[index]!.mode === "text") {
    if (text !== undefined && bounded(text, 4096)) return { interactionId: current.id, text };
  } else if (text === undefined) {
    return { interactionId: current.id, optionId: current.options[index]!.id };
  }
}
