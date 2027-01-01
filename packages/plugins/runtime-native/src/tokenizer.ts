/** 075. Optional, isolated tokenizer. Load one public vocabulary at host boot. */
import { GptEncoding } from "gpt-tokenizer/GptEncoding";

export type TextEncoding = "o200k_base" | "cl100k_base";

export async function loadTextCounter(encoding: TextEncoding): Promise<(text: string) => number> {
  if (encoding !== "o200k_base" && encoding !== "cl100k_base") throw new TypeError("Unknown text encoding");
  const { default: ranks } = encoding === "o200k_base"
    ? await import("gpt-tokenizer/bpeRanks/o200k_base")
    : await import("gpt-tokenizer/bpeRanks/cl100k_base");
  const encoder = GptEncoding.getEncodingApi(encoding, () => ranks);
  // This encoder is private to the binding. Do not retain reader text in a shared merge cache.
  encoder.setMergeCacheSize(0);
  const ordinary = { allowedSpecial: new Set<string>(), disallowedSpecial: new Set<string>() };
  return text => {
    if (typeof text !== "string" || Buffer.byteLength(text) > 262_144 || /[\ud800-\udfff]/u.test(text)) {
      throw new RangeError("Invalid or oversized tokenizer input");
    }
    return encoder.countTokens(text, ordinary);
  };
}
