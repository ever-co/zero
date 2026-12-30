/** 066 T007. Render and decode real control payloads without a Slack installation. */
import { expect, it } from "vitest";
import { answerFromSlackAction } from "eve/channels/slack";
import { privateSlackControls, type PrivateSlackCard } from "../src/slack.js";

const route = { channelId: "C00000001", threadTs: "1234567890.000123", continuationToken: "desk" };
const approval = {
  interactionId: "approval-1", turnId: "turn-1", stepIndex: 1, status: "open",
  request: { kind: "approval", display: "confirmation", prompt: "Submit?", options: [
    { id: "approve", label: "Approve" }, { id: "deny", label: "Deny" },
  ] },
} as const;
const card: PrivateSlackCard = { audience: "private", destination: "direct-message", interaction: approval, route };

it("keeps a custom return route when a private approval is restyled", () => {
  const presentation = { options: { approve: { label: "Confirm", style: "primary" as const } },
    route: { channelId: "other", codeChannel: true } };
  const button = privateSlackControls(card, presentation)?.elements[0];
  if (button?.type !== "button") throw new Error("Missing button");
  expect(button.text.text).toBe("Confirm");
  expect(answerFromSlackAction({ actionId: button.action_id, value: button.value })).toMatchObject({
    response: { interactionId: "approval-1", optionId: "approve" }, route,
  });
});

it("resolves the selected option in a private code channel", () => {
  const target = { channelId: "C00000002", codeChannel: true } as const;
  const interaction = { ...approval, request: {
    ...approval.request, kind: "question" as const, display: "select" as const,
    options: Array.from({ length: 12 }, (_, i) => ({ id: "book-" + i, label: "Book " + i })),
  } };
  const control = privateSlackControls({ ...card, destination: "ephemeral", route: target, interaction })?.elements[0];
  if (control?.type !== "static_select") throw new Error("Missing selection");
  expect(answerFromSlackAction({ actionId: control.action_id, selectedOptionValue: control.options[3]!.value }))
    .toMatchObject({ response: { interactionId: "approval-1", optionId: "book-3" }, route: target });
});

it("lets the provider open a free-text form in the originating thread", () => {
  const interaction = { ...approval, request: { kind: "question", prompt: "Title?", allowFreeform: true } } as const;
  expect(privateSlackControls({ ...card, destination:"thread", interaction, route:undefined },
    { freeform:{ label:"Write a title" } })?.elements[0])
    .toMatchObject({ type:"button", text:{ text:"Write a title" } });
});

it("hides controls outside a private open question or approval", () => {
  for (const audience of ["public", "unknown"] as const) expect(privateSlackControls({ ...card, audience })).toBeNull();
  expect(privateSlackControls({ ...card, route: undefined })).toBeNull();
  for (const interaction of [
    { ...approval, answer: { interactionId: "approval-1", optionId: "deny" } },
    { ...approval, status: "settled" as const },
    { ...approval, request: { kind: "sign-in" as const, prompt: "Sign in" } },
    { ...approval, request: { kind: "budget" as const, prompt: "Raise?" } },
  ]) expect(privateSlackControls({ ...card, interaction })).toBeNull();
});
