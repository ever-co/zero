/**
 * T037 / T038 / T039 (038-channels) — the cross-feature SEAM-NOTE guard over the channel surface.
 * @ever-zero/runtime · packages/runtime/test/channel-seam-notes.test.ts
 *
 * The native channel seam DRAWS but does not OWN several adjacent seams; the contract requires those
 * boundaries to be recorded as JSDoc/contract notes at their decision sites (docs-only, no wiring):
 *
 *   T037 (035): the per-turn `ConversationRef` is owned here; the durable multi-turn session, the
 *     scheduled delivery/overlap semantics, and a guest runtime's OWN channels bridging through this
 *     SAME seam (FR-014) are owned by 035 — noted on @ever-zero/core inbound-message.ts + runtime bridge.ts.
 *   T038 (016 + 003): the inbound gate CALLS 016's policy-before-execution hook (never implements
 *     policy); the bridge's *handle* segment IS 003's unchanged pipeline — noted on gate-inbound.ts +
 *     bridge.ts.
 *   T039 (009): channels RECEIVE (inbound) and are DISTINCT from the outward protocols that EMIT;
 *     MCP-as-output is NOT a channel — noted on channels/index.ts.
 *
 * Creds-free / offline-deterministic: each assertion is a file read + a regex over the source bytes.
 * The notes are load-bearing documentation of the seam boundaries (CON-002, FR-014/FR-015).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function read(rel: string): string {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

describe("038 channels — cross-feature seam notes (T037/T038/T039)", () => {
  it("T037: inbound-message.ts records the ConversationRef<->durable-session + guest-runtime-channels routing to 035", () => {
    const src = read("../../core/src/channels/inbound-message.ts");
    expect(src).toMatch(/035/);
    expect(src.toLowerCase()).toMatch(/conversationref/);
    expect(src.toLowerCase()).toMatch(/durable[- ]?session/);
    // FR-014: a guest runtime's own channels bridge through this SAME seam; that lifecycle is 035's.
    expect(src).toMatch(/FR-014/);
  });

  it("T037: bridge.ts notes the per-turn ConversationRef is owned here; durable continuation routes to 035", () => {
    const src = read("../src/channels/bridge.ts");
    expect(src).toMatch(/035/);
    expect(src.toLowerCase()).toMatch(/conversationref/);
    expect(src.toLowerCase()).toMatch(/durable/);
  });

  it("T038: gate-inbound.ts notes it CALLS 016's gate (never implements policy)", () => {
    const src = read("../src/channels/gate-inbound.ts");
    expect(src).toMatch(/016/);
    expect(src.toLowerCase()).toMatch(/policy/);
    // it consumes the hook; it does not own the impl.
    expect(src.toLowerCase()).toMatch(/does not implement|never implements|consumes/);
  });

  it("T038: bridge.ts notes the handle segment IS the unchanged 003 pipeline", () => {
    const src = read("../src/channels/bridge.ts");
    expect(src).toMatch(/003/);
    expect(src.toLowerCase()).toMatch(/unchanged/);
    expect(src.toLowerCase()).toMatch(/route\s*->\s*ground\s*->\s*constrain\s*->\s*project|route → ground → constrain → project/);
  });

  it("T039: channels/index.ts draws the boundary to the outward protocols (009): channels RECEIVE, protocols EMIT; MCP-as-output is not a channel", () => {
    const src = read("../src/channels/index.ts");
    expect(src).toMatch(/009/);
    expect(src.toLowerCase()).toMatch(/receive/);
    expect(src.toLowerCase()).toMatch(/emit/);
    expect(src.toLowerCase()).toMatch(/mcp/);
    // The boundary must stay native-generic: NO product/framework name (re-checked by no-product guard).
  });
});
