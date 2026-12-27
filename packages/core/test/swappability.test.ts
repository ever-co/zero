/**
 * Swappability & seam-resolution conformance (contracts/conformance.md §D).
 * @ever-zero/core · packages/core/test/swappability.test.ts
 *
 * D2s: two different fake AgentProviders (hosted-style → local-style) both pass A1–A5 and the
 * surrounding orchestration (resolve → ground → generate → validate → project, stubbed) is
 * behaviourally identical across the swap — only the resolved token differs (FR-015; §75.3).
 * D3s: each seam is referenced by typed token, never a vendor identity on the request path.
 */

import { describe, it, expect } from "vitest";

import {
  AgentProviderRef,
  GroundingProviderRef,
  DecodeBackendRef,
  isPlanNode,
} from "../src/index.js";
import type { AgentProvider, Output } from "../src/index.js";
import { makeFakeAgent, makeFakeGrounding } from "./fakes.js";

/**
 * A tiny stubbed orchestration that exercises the seams the way the runtime would: ground, then
 * generate, then assert the result is a structured Output. It NEVER reads a vendor identity —
 * only the typed `AgentProvider` surface (D3s).
 */
async function orchestrate(agent: AgentProvider): Promise<Output> {
  const grounding = makeFakeGrounding();
  const refs = await grounding.retrieve("conformance");
  const output = await agent.generate({ intent: { kind: "probe" }, grounding: refs });
  return output;
}

describe("Seam swappability (§D)", () => {
  it("D1s/D3s: the three tokens are distinct typed refs with stable ids (no vendor identity)", () => {
    expect(AgentProviderRef.id).toBe("@ever-zero/core:agent-provider");
    expect(GroundingProviderRef.id).toBe("@ever-zero/core:grounding-provider");
    expect(DecodeBackendRef.id).toBe("@ever-zero/core:decode-backend");
    const ids = new Set([AgentProviderRef.id, GroundingProviderRef.id, DecodeBackendRef.id]);
    expect(ids.size).toBe(3);
  });

  it("D2s: swapping the AgentProvider keeps orchestration behaviourally identical", async () => {
    const hostedOut = await orchestrate(makeFakeAgent("hosted"));
    const localOut = await orchestrate(makeFakeAgent("local"));
    // Both paths converge on a structured Output of the same KIND — only content differs.
    expect(isPlanNode(hostedOut.plan)).toBe(true);
    expect(isPlanNode(localOut.plan)).toBe(true);
    expect(hostedOut.plan.type).toBe(localOut.plan.type);
    expect(typeof hostedOut.schema).toBe("object");
    expect(typeof localOut.schema).toBe("object");
  });
});
