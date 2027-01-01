/** 075. A local per-route tokenizer receives only serialized model input.
 * Include the model's protocol cost in its profile. Never persist the input. */
import type { TokenWindow } from "@ever-zero/core";

export type ModelWindow = (model: string) => TokenWindow<string> | undefined;

// Filter the SDK envelope only. User-defined argument and result keys survive verbatim.
function content(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) =>
    key !== "providerOptions" && key !== "providerMetadata"));
}

export function modelData(input: {
  prompt: readonly { content: unknown }[];
  tools?: readonly unknown[];
  toolChoice?: unknown;
  responseFormat?: unknown;
}): string {
  return JSON.stringify({
    prompt: input.prompt.map(message => ({
      ...content(message) as object,
      content: Array.isArray(message.content) ? message.content.map(content) : message.content,
    })),
    tools: input.tools?.map(content),
    toolChoice: input.toolChoice,
    responseFormat: input.responseFormat,
  });
}
