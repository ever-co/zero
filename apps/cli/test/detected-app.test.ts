/** Existing-app choice input (feature 011 FR-012 and FR-030). */
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { promptAppChoice } from "../src/detected-app.js";

describe("detected app prompt", () => {
  it.each([
    ["a", "init-in-place"],
    [" B ", "source-migration"],
    ["c", "observe-traffic"],
    ["", "cancel"],
    ["/why", "invalid"],
    ["abc", "invalid"],
  ])("interprets %j without a default write", async (line, expected) => {
    const input = new PassThrough();
    const output = new PassThrough();
    const result = promptAppChoice("Astro", { input, output });
    const text = output.read().toString();
    expect(text).toContain("detected Astro");
    expect(text).toContain("commit .ever/ and ever.yml");
    expect(text).toContain("Full source migration");
    expect(text).toContain("Observe traffic only");
    input.end(`${line}\n`);
    await expect(result).resolves.toBe(expected);
    expect(input.listenerCount("data")).toBe(0);
  });

  it("cancels when stdin closes without an answer", async () => {
    const input = new PassThrough();
    const result = promptAppChoice("Next.js", { input, output: new PassThrough() });
    input.end();
    await expect(result).resolves.toBe("cancel");
  });
});
