/** 059 FR-002. Project only presentation fields onto the authenticated private view. */
export interface InteractionPrompt {
  readonly id: string;
  readonly kind: "question" | "approval" | "sign-in" | "budget";
  readonly prompt: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly allowFreeform: boolean;
}

function text(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit && !!value.trim() &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u.test(value);
}

/** Return no controls for unknown kinds, invalid choices or an ambiguous approval. */
export function describeInteraction(id: string, input: unknown): InteractionPrompt | undefined {
  if (!text(id, 256) || !input || typeof input !== "object") return;
  const { kind, prompt, options, allowFreeform } = input as Record<string, unknown>;
  if (kind !== "question" && kind !== "approval" && kind !== "sign-in" && kind !== "budget") return;
  if (kind !== "sign-in" && !text(prompt, 4096)) return;
  if (allowFreeform !== undefined && typeof allowFreeform !== "boolean") return;
  if (options !== undefined && (!Array.isArray(options) || options.length > 32)) return;
  const choices: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const option of options ?? []) {
    if (!option || typeof option !== "object") return;
    const { id, label } = option;
    if (!text(id, 128) || !text(label, 512) || seen.has(id)) return;
    seen.add(id);
    choices.push({ id, label });
  }
  const free = kind === "question" && allowFreeform === true;
  if (!free && !choices.length && kind !== "sign-in") return;
  return {
    id, kind, prompt: kind === "sign-in" ? "Sign in through the application to continue." : prompt as string,
    options: choices, allowFreeform: free,
  };
}
