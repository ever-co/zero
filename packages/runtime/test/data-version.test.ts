/**
 * T016 — `dataVersionFor` is a CONTENT hash of the gathered fact subset, NOT a git SHA.
 * @ever-zero/runtime · packages/runtime/test/data-version.test.ts
 *
 * Asserts the per-artifact content hash (the cache-locality substrate):
 *  - it is a content hash (sha256 over kind + hint + sorted sourceFact hashes), NOT a git SHA;
 *  - a COSMETIC edit (CRLF / trailing whitespace / reordered keys at gather-normalize time) yields
 *    the SAME dataVersion (cosmetic-stable, order-independent);
 *  - editing ONE fact changes ONLY the artifacts whose sourceFacts include it; every other artifact
 *    keeps its dataVersion (locality);
 *  - flipping the generatorHint shifts the dataVersion even with unchanged facts;
 *  - a sourceFacts ref with no FactBundle entry throws MissingFactError (never generate from a hole).
 *
 * FR-014, FR-015; data-model §7; acceptance #10/#11.
 */

import { describe, it, expect } from "vitest";
import { MissingFactError } from "@ever-zero/core";
import { dataVersionFor } from "../src/materialize/gather.js";
import {
  makeBundle,
  makeFactEntry,
  instructionsDescriptor,
  sandboxDescriptor,
  aiToolDescriptor,
  defaultFacts,
} from "./fixtures/materialize-fakes.js";

describe("dataVersionFor (T016 — content hash, not git SHA)", () => {
  it("is a stable lowercase hex content hash (sha256-shaped), not a git SHA", () => {
    const dv = dataVersionFor(instructionsDescriptor(), defaultFacts());
    expect(dv).toMatch(/^[0-9a-f]{16,64}$/);
  });

  it("a COSMETIC edit (CRLF + trailing whitespace) yields the SAME dataVersion (cosmetic-stable)", () => {
    const clean = makeBundle([makeFactEntry("instructions", "identity", "You are a triage assistant. Be terse.")]);
    // Same logical content, churned with CRLF + trailing spaces — normalization collapses it.
    const churned = makeBundle([
      makeFactEntry("instructions", "identity", "You are a triage assistant. Be terse.   \r\n   "),
    ]);
    expect(dataVersionFor(instructionsDescriptor(), churned)).toBe(
      dataVersionFor(instructionsDescriptor(), clean),
    );
  });

  it("editing ONE fact invalidates ONLY the artifacts it feeds; others stay hot (locality)", () => {
    const before = defaultFacts();
    const instrDvBefore = dataVersionFor(instructionsDescriptor(), before);
    const sandboxDvBefore = dataVersionFor(sandboxDescriptor(), before);

    // Edit ONLY the instructions fact (a real content change).
    const after = makeBundle([
      makeFactEntry("instructions", "identity", "You are a triage assistant. Be VERY terse."),
      makeFactEntry("sandbox", "sandbox", "node:vm"),
      makeFactEntry("config", "agent.model", "gpt-offline-dev"),
    ]);
    const instrDvAfter = dataVersionFor(instructionsDescriptor(), after);
    const sandboxDvAfter = dataVersionFor(sandboxDescriptor(), after);

    expect(instrDvAfter).not.toBe(instrDvBefore); // the edited fact's artifact regenerates
    expect(sandboxDvAfter).toBe(sandboxDvBefore); // every other artifact stays hot
  });

  it("flipping the generatorHint shifts the dataVersion even with unchanged facts", () => {
    const facts = defaultFacts();
    const det = dataVersionFor(aiToolDescriptor({ generatorHint: "deterministic" }), facts);
    const ai = dataVersionFor(aiToolDescriptor({ generatorHint: "ai" }), facts);
    expect(det).not.toBe(ai);
  });

  it("is order-independent over sourceFacts (the two-fact set hashes identically regardless of order)", () => {
    const facts = defaultFacts();
    const desc1 = instructionsDescriptor({
      sourceFacts: [
        { source: "instructions", key: "identity" },
        { source: "config", key: "agent.model" },
      ],
    });
    const desc2 = instructionsDescriptor({
      sourceFacts: [
        { source: "config", key: "agent.model" },
        { source: "instructions", key: "identity" },
      ],
    });
    expect(dataVersionFor(desc1, facts)).toBe(dataVersionFor(desc2, facts));
  });

  it("throws MissingFactError when a sourceFacts ref has no FactBundle entry (never generate from a hole)", () => {
    const emptyBundle = makeBundle([]);
    expect(() => dataVersionFor(instructionsDescriptor(), emptyBundle)).toThrow(MissingFactError);
  });
});
