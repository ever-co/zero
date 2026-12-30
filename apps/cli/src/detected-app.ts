/** Bare CLI choices for an existing app (§71.2, feature 011 FR-011–016 and FR-030). */
import { createInterface } from "node:readline";
import type { DetectedAppChoice } from "create-ever-zero";
import type { PromptDeps } from "./prompts.js";

export const APP_CHOICES = ["init-in-place", "source-migration", "observe-traffic"] as const satisfies readonly DetectedAppChoice[];

/** Shared success report for the explicit init command and the interactive choice (FR-016). */
export const IN_PLACE_SUCCESS_REPORT: readonly string[] = [
  "+ added .ever/ + ever.yml to THIS repo · your app untouched",
  "✓ Ever Zero now renders alongside what you have",
];

/** Reading a blank, unrelated or interrupted line must never authorize a write. */
export function promptAppChoice(
  framework: string,
  { input = process.stdin, output = process.stdout }: PromptDeps = {},
): Promise<DetectedAppChoice | "cancel" | "invalid"> {
  const prompt = [
    `Ever Zero detected ${framework} in this folder.`,
    "  a) Initialize here and commit .ever/ and ever.yml (create a local Git repo if needed)",
    "  b) Full source migration — show the next command",
    "  c) Observe traffic only — show the next command",
    "Choose a, b or c, or press Enter to cancel: ",
  ].join("\n");
  return new Promise((resolve) => {
    const rl = createInterface({ input, output });
    rl.once("SIGINT", () => rl.close());
    rl.once("close", () => resolve("cancel"));
    rl.question(prompt, (line) => {
      const answer = line.trim().toLowerCase();
      const index = ["a", "b", "c"].indexOf(answer);
      resolve(APP_CHOICES[index] ?? (answer ? "invalid" : "cancel"));
      rl.close();
    });
  });
}
