/**
 * T019 — per-artifact regenerate on a dataVersion drift; unaffected artifacts stay hot.
 * @ever-zero/runtime · packages/runtime/test/regenerate.test.ts
 *
 * Asserts FR-021/FR-015: a per-artifact `dataVersion` drift MISSES the cache, re-runs generate +
 * eval-gate for THAT ONE artifact, caches + (optionally) commits it, and leaves every unaffected
 * artifact a hit — the render invalidation loop applied to source artifacts. Editing one fact
 * regenerates exactly one artifact; everything else is served from cache.
 *
 * FR-021, FR-015; data-model §8; acceptance #10.
 */

import { describe, it, expect } from "vitest";
import { regenerateArtifact } from "../src/materialize/regenerate.js";
import { materializeCacheKey, probeMaterializeCache, putMaterializeCache } from "../src/materialize/cache.js";
import { adaptRuntimeValidator } from "../src/materialize/runtime-validator.js";
import {
  defaultFacts,
  instructionsDescriptor,
  sandboxDescriptor,
  makeBundle,
  makeFactEntry,
  makeFakeCache,
  makeFakeAgent,
  makeFakeRuntimeValidator,
} from "./fixtures/materialize-fakes.js";
import { generateDeterministic, dataVersionFor } from "../src/materialize/index.js";

function regenDeps(over: Record<string, unknown> = {}) {
  return {
    target: "runtime:a",
    seed: 7,
    agent: makeFakeAgent(),
    requireGolden: false,
    maxRetries: 1,
    strictness: "baseline" as const,
    typecheck: async () => ({ ok: true }),
    runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
    commit: false,
    log: () => {},
    ...over,
  };
}

describe("regenerateArtifact (T019 — per-artifact, surgical)", () => {
  it("a dataVersion drift MISSES the cache and re-generates + re-gates that one artifact", async () => {
    const cache = makeFakeCache();
    const descriptor = instructionsDescriptor();
    // Seed the cache under the OLD dataVersion.
    const oldFacts = defaultFacts();
    const oldArt = await generateDeterministic(descriptor, oldFacts, { target: "runtime:a", seed: 7 });
    const oldDv = dataVersionFor(descriptor, oldFacts);
    await putMaterializeCache(cache, { target: "runtime:a", dataVersion: oldDv, seed: 7, artifactPath: descriptor.path }, oldArt);

    // The fact changed → a NEW dataVersion → a miss → regenerate.
    const newFacts = makeBundle([makeFactEntry("instructions", "identity", "You are a DIFFERENT assistant now.")]);
    const newDv = dataVersionFor(descriptor, newFacts);
    expect(newDv).not.toBe(oldDv);

    const result = await regenerateArtifact(descriptor, newFacts, cache, regenDeps());
    expect(result.regenerated).toBe(true);
    expect(result.artifact.provenance.dataVersion).toBe(newDv);
    // The new artifact is now cached under the new key.
    const hit = await probeMaterializeCache(cache, { target: "runtime:a", dataVersion: newDv, seed: 7, artifactPath: descriptor.path });
    expect(hit).toBeDefined();
  });

  it("an UNCHANGED fact is a cache HIT — regenerate short-circuits, no generate, no model call", async () => {
    const cache = makeFakeCache();
    const descriptor = sandboxDescriptor();
    const facts = defaultFacts();
    const dv = dataVersionFor(descriptor, facts);
    const cached = await generateDeterministic(descriptor, facts, { target: "runtime:a", seed: 7 });
    await putMaterializeCache(cache, { target: "runtime:a", dataVersion: dv, seed: 7, artifactPath: descriptor.path }, cached);

    let modelCalls = 0;
    const agent = makeFakeAgent({ onCall: () => { modelCalls += 1; } });
    const result = await regenerateArtifact(descriptor, facts, cache, regenDeps({ agent }));
    expect(result.regenerated).toBe(false); // served from cache
    expect(modelCalls).toBe(0);
  });

  it("editing one fact leaves a DIFFERENT artifact's cache untouched (locality)", async () => {
    const cache = makeFakeCache();
    const instr = instructionsDescriptor();
    const sandbox = sandboxDescriptor();
    const facts = defaultFacts();

    const instrDv = dataVersionFor(instr, facts);
    const sandboxDv = dataVersionFor(sandbox, facts);
    await putMaterializeCache(cache,
      { target: "runtime:a", dataVersion: sandboxDv, seed: 7, artifactPath: sandbox.path },
      await generateDeterministic(sandbox, facts, { target: "runtime:a", seed: 7 }));

    // Editing the instructions fact changes ONLY the instructions dataVersion; sandbox's is unaffected.
    const editedFacts = makeBundle([
      makeFactEntry("instructions", "identity", "Changed."),
      makeFactEntry("sandbox", "sandbox", "node:vm"), // same as default → same hash
    ]);
    expect(dataVersionFor(sandbox, editedFacts)).toBe(sandboxDv); // sandbox stays a hit
    expect(dataVersionFor(instr, editedFacts)).not.toBe(instrDv); // instructions misses
  });
});
