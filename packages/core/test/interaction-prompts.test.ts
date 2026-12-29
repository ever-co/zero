/** 059 FR-002. Interaction descriptions are bounded display data, never grants. */
import { expect, it } from "vitest";
import { describeInteraction } from "../src/runtime/prompts.js";

it("keeps sign-in challenges and provider payloads out of the private prompt", () => {
  const hidden = "never-copy";
  const result = describeInteraction("interaction", {
    kind: "sign-in", prompt: hidden, title: hidden, allowFreeform: true,
    link: { url: hidden }, signIn: { url: hidden, callbackUrl: hidden, userCode: hidden },
    options: [{ id: "deny", label: "Cancel", description: hidden }],
  });
  expect(result).toEqual({ id: "interaction", kind: "sign-in",
    prompt: "Sign in through the application to continue.", allowFreeform: false,
    options: [{ id: "deny", label: "Cancel" }] });
  expect(JSON.stringify(result)).not.toContain(hidden);
});

it("projects choices as fresh values without implicit answers", () => {
  const option = { id: "one", label: "The reading room" };
  const result = describeInteraction("q", {
    kind: "question", prompt: "Which room?", options: [option], initialOptionId: "one", allowFreeform: true,
  });
  option.label = "changed";
  expect(result).toEqual({
    id: "q", kind: "question", prompt: "Which room?", allowFreeform: true,
    options: [{ id: "one", label: "The reading room" }],
  });
});

it("omits unsupported, excessive, ambiguous and malformed interactions", () => {
  const option = { id: "approve", label: "Approve" };
  const approval = { kind: "approval", prompt: "Continue?", options: [option] };
  expect(describeInteraction(" ", approval)).toBeUndefined();
  for (const invalid of [null, [], {}, { ...approval, kind: "unknown" },
    { ...approval, options: [option, option] }, { ...approval, allowFreeform: "yes" },
    { ...approval, prompt: "x".repeat(4097) }, { ...approval, prompt: "\ud800" },
    { ...approval, options: [{ ...option, label: "" }] }, { ...approval, options: [undefined] },
    { ...approval, options: Array.from({ length: 33 }, (_, i) => ({ id: String(i), label: "ok" })) },
    { kind: "budget", prompt: "Spend?", allowFreeform: true }]) {
    expect(describeInteraction("input", invalid)).toBeUndefined();
  }
});
