/** 060 FR-013. Use installed public tool constructors, with no network calls. */
import { expect, it } from "vitest";
import { defineServiceDelegation, serviceDelegationTool } from "../src/delegation.js";

const choices = { reference: {
  model: "local/reference", description: "Find a book", modelContextWindowTokens: 32768,
} };

it("builds explicit root, routed and named-model definitions", () => {
  for (const binding of [{ mode: "current" }, { mode: "router" }, { mode: "models", choices }] as const) {
    expect(serviceDelegationTool(binding)).toHaveProperty("inputSchema");
    expect(defineServiceDelegation(() => binding)).toBeDefined();
  }
  expect(defineServiceDelegation(() => null)).toBeDefined();
});

it("rejects open, unlabelled, ambiguous and empty menus", () => {
  for (const menu of [{}, { constructor: choices.reference }, { "bad key": choices.reference },
    { open: { ...choices.reference, model: "*" } }, { unlabeled: { ...choices.reference, description: " " } },
    Object.fromEntries(Array.from({ length: 65 }, (_, i) => ["choice" + i, choices.reference])),
  ]) expect(() => serviceDelegationTool({ mode: "models", choices: menu })).toThrow("Invalid delegation menu");
});
