/**
 * prompts — a tiny, dependency-free interactive yes/no prompt over `node:readline`.
 *
 * Used by the bare-`0` startup OFFER (`bare.ts`) to ask the operator whether to wire a DETECTED local
 * AI provider for this session. Kept here (not inline) so it is unit-testable with injected I/O and
 * reusable by any other one-shot confirmation the CLI grows.
 *
 * NON-TTY SAFE: when the input stream is not a TTY (piped input, CI, `</dev/null`) the prompt cannot
 * be answered, so it returns the supplied default WITHOUT reading — never blocking a non-interactive
 * run. Fail-safe: any readline error resolves to the default rather than throwing, so a prompt can
 * never crash the path that offered it.
 */

import * as readline from "node:readline";

/** Injectable I/O for {@link promptYesNo} so a test drives it without a real terminal. */
export interface PromptDeps {
  /** The input stream read for the answer. Defaults to `process.stdin`. */
  readonly input?: NodeJS.ReadableStream & { isTTY?: boolean };
  /** The output stream the question is written to. Defaults to `process.stdout`. */
  readonly output?: NodeJS.WritableStream;
}

/** Options for {@link promptYesNo}. */
export interface YesNoOptions extends PromptDeps {
  /** The answer returned on a bare Enter / a non-TTY input / an error. Defaults to `true`. */
  readonly defaultYes?: boolean;
}

/**
 * Ask a yes/no question and resolve the operator's choice.
 *
 *  - On a NON-TTY input (piped / CI / redirected), resolve the default WITHOUT prompting — a
 *    non-interactive run is never blocked.
 *  - On an empty answer (bare Enter), resolve the default.
 *  - `y`/`yes` → true; `n`/`no` → false (case-insensitive, trimmed).
 *  - Any other answer resolves the default (kept simple — the caller can re-ask if it wants strictness).
 *  - Any readline error resolves the default (fail-safe — never throws into the caller).
 *
 * The `message` is written verbatim (the caller includes the `[Y/n]`/`[y/N]` hint), so this stays a
 * pure prompt primitive.
 */
export function promptYesNo(message: string, opts: YesNoOptions = {}): Promise<boolean> {
  const input = (opts.input ?? process.stdin) as NodeJS.ReadableStream & { isTTY?: boolean };
  const output = opts.output ?? process.stdout;
  const defaultYes = opts.defaultYes ?? true;

  // Non-TTY input can never answer — return the default without prompting (no block, no hang).
  if (input.isTTY !== true) return Promise.resolve(defaultYes);

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      try {
        rl.close();
      } catch {
        /* already closed — ignore */
      }
      resolve(value);
    };
    let rl: readline.Interface;
    try {
      rl = readline.createInterface({ input, output });
    } catch {
      // readline could not attach (e.g. a stream that rejects the interface) — fail safe to the default.
      resolve(defaultYes);
      return;
    }
    rl.on("error", () => finish(defaultYes));
    rl.question(message, (answer) => {
      const a = answer.trim().toLowerCase();
      if (a.length === 0) return finish(defaultYes);
      if (a === "y" || a === "yes") return finish(true);
      if (a === "n" || a === "no") return finish(false);
      // An unrecognized answer falls back to the default (caller stays simple).
      return finish(defaultYes);
    });
  });
}
