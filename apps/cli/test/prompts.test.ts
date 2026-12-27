/**
 * prompts — `promptYesNo` over `node:readline`. Tests inject fake streams so no real terminal is used.
 * The non-TTY path returns the default WITHOUT reading; the TTY path reads y/n/empty answers.
 */

import { describe, expect, it } from "vitest";
import { PassThrough } from "node:stream";
import { promptYesNo } from "../src/prompts.js";

/** A fake TTY input stream that emits `answer` (with a newline) once a reader attaches. */
function ttyInputEmitting(answer: string): NodeJS.ReadableStream & { isTTY: boolean } {
  const s = new PassThrough() as unknown as PassThrough & { isTTY: boolean };
  s.isTTY = true;
  // Push the answer on the next tick so readline's line listener is registered first.
  setImmediate(() => {
    s.write(`${answer}\n`);
  });
  return s as unknown as NodeJS.ReadableStream & { isTTY: boolean };
}

/** A throwaway writable sink for the question output. */
function sink(): NodeJS.WritableStream {
  return new PassThrough();
}

describe("promptYesNo — non-TTY", () => {
  it("returns the default WITHOUT prompting when the input is not a TTY", async () => {
    const input = new PassThrough() as unknown as NodeJS.ReadableStream & { isTTY?: boolean };
    // isTTY is undefined (non-TTY) — the prompt must resolve immediately to the default.
    await expect(promptYesNo("ask? ", { input, output: sink(), defaultYes: true })).resolves.toBe(true);
    await expect(promptYesNo("ask? ", { input, output: sink(), defaultYes: false })).resolves.toBe(false);
  });
});

describe("promptYesNo — TTY answers", () => {
  it("'y' / 'yes' → true", async () => {
    await expect(promptYesNo("ask? ", { input: ttyInputEmitting("y"), output: sink() })).resolves.toBe(true);
    await expect(promptYesNo("ask? ", { input: ttyInputEmitting("YES"), output: sink() })).resolves.toBe(true);
  });

  it("'n' / 'no' → false", async () => {
    await expect(promptYesNo("ask? ", { input: ttyInputEmitting("n"), output: sink() })).resolves.toBe(false);
    await expect(promptYesNo("ask? ", { input: ttyInputEmitting("No"), output: sink() })).resolves.toBe(false);
  });

  it("an empty answer (bare Enter) → the default", async () => {
    await expect(
      promptYesNo("ask? ", { input: ttyInputEmitting(""), output: sink(), defaultYes: true }),
    ).resolves.toBe(true);
    await expect(
      promptYesNo("ask? ", { input: ttyInputEmitting(""), output: sink(), defaultYes: false }),
    ).resolves.toBe(false);
  });

  it("an unrecognized answer → the default", async () => {
    await expect(
      promptYesNo("ask? ", { input: ttyInputEmitting("maybe"), output: sink(), defaultYes: false }),
    ).resolves.toBe(false);
  });
});
