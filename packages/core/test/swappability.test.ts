/**
 * Swappability & seam-resolution conformance (contracts/conformance.md §D).
 * @ever-zero/core · packages/core/test/swappability.test.ts
 *
 * D2s: contracts.test.ts runs A1–A5 for both fakes. Here the caller sends the
 * same grounded request to both and validates both responses (FR-015).
 * D3s: each seam is referenced by typed token, never a vendor identity on the request path.
 */

import { describe, it, expect, vi } from "vitest";

import {
  AgentProviderRef,
  GroundingProviderRef,
  DecodeBackendRef,
  isPlanNode,
  isSchemaSuccess,
  validate,
} from "../src/index.js";
import type { AgentProvider } from "../src/index.js";
import { makeFakeAgent, makeFakeGrounding } from "./fakes.js";

/**
 * A tiny stubbed orchestration that exercises the seams the way the runtime would: ground, then
 * generate, then assert the result is a structured Output. It NEVER reads a vendor identity —
 * only the typed `AgentProvider` surface (D3s).
 */
async function orchestrate(agent: AgentProvider) {
  const grounding = makeFakeGrounding();
  const refs = await grounding.retrieve("conformance");
  const generate = vi.spyOn(agent, "generate");
  const output = await agent.generate(
    { intent: { kind: "probe" }, grounding: refs },
    { model: "test/probe", seed: 42 },
  );
  expect(isPlanNode(output.plan)).toBe(true);
  expect(isSchemaSuccess(await validate(output.schema, output.plan))).toBe(true);
  expect(generate).toHaveBeenCalledExactlyOnceWith(
    { intent: { kind: "probe" }, grounding: [expect.objectContaining({ id: "fact-1" })] },
    { model: "test/probe", seed: 42 },
  );
  return {
    request: new TextEncoder().encode(JSON.stringify(generate.mock.calls[0])),
    plan: output.plan,
  };
}

describe("Seam swappability (§D)", () => {
  it("D1s/D3s: the three tokens are distinct typed refs with stable ids (no vendor identity)", () => {
    expect(AgentProviderRef.id).toBe("@ever-zero/core:agent-provider");
    expect(GroundingProviderRef.id).toBe("@ever-zero/core:grounding-provider");
    expect(DecodeBackendRef.id).toBe("@ever-zero/core:decode-backend");
    const ids = new Set([AgentProviderRef.id, GroundingProviderRef.id, DecodeBackendRef.id]);
    expect(ids.size).toBe(3);
  });

  it("D2s: swapping the AgentProvider preserves the request bytes and each response", async () => {
    const hostedOut = await orchestrate(makeFakeAgent("hosted"));
    const localOut = await orchestrate(makeFakeAgent("local"));
    expect(hostedOut.request).toEqual(localOut.request);
    expect(hostedOut.plan.type).toBe(localOut.plan.type);
    expect(hostedOut.plan.props).toEqual({ label: "hosted" });
    expect(localOut.plan.props).toEqual({ label: "local" });
  });
});
