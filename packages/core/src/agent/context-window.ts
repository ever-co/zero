/** 075. Profile and counter belong to the host. This never measures billable usage. */
export interface TokenWindow<Input> {
  readonly capacityTokens: number;
  readonly outputTokens: number;
  readonly overheadTokens?: number;
  /** Measure one candidate with a local tokenizer, including its framing. */
  count(input: Input): number;
}

/** Validate once per binding. A failed measurement must never look like an empty prompt. */
export function bindTokenWindow<T>(profile: TokenWindow<T>) {
  const { capacityTokens: capacity, outputTokens: output, overheadTokens: extra = 0, count } = profile;
  if (![capacity, output, extra].every(n => Number.isSafeInteger(n) && n <= 0x7fff_ffff) ||
      extra < 0 || output < 1 || capacity <= output + extra || typeof count !== "function") {
    throw new TypeError("Invalid model window");
  }
  const allowance = capacity - output - extra;
  return Object.freeze({
    outputTokens: output,
    fits(input: T) {
      let tokens: number;
      try { tokens = count.call(profile, input); }
      catch { throw new Error("Token measurement unavailable"); }
      if (!Number.isSafeInteger(tokens) || tokens < 1) throw new Error("Invalid token measurement");
      return tokens <= allowance;
    },
  });
}
