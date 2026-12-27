/**
 * @ever-zero/plugin-runtime-eve · test/materialize-handoff.test.ts — T008 hand-off half (RED-first) for T021.
 *
 * Asserts the 037 hand-off + use-existing-agent behavior (FR-004/FR-005/CON-002, Principle 1):
 *   - `eveArtifactStatus({ ctx })` with materialization OFF returns a typed `pending` carrying the
 *     generic `runtime:eve` target + the EXACT missing Eve `agent/` paths from the manifest — and
 *     fabricates NOTHING (never satisfied, never `not-applicable`);
 *   - with a fake 037 `MaterializationProvider` present, the status is `satisfied` (the 037 engine
 *     owns produce/eval-gate/cache; the hand-off declares the manifest to it, generating nothing);
 *   - registering the Eve target against the fake provider records the SAME manifest the runtime
 *     declares (`declareEveManifest`), with the generic `runtime:eve` target id (no product name in 037);
 *   - a user's EXISTING `agent/` artifact (resolved via the 036 layout) is used AS-IS: only the GAP
 *     (the artifacts the layout does NOT already resolve) is reported pending, never re-requested;
 *   - nothing is written and `.ever/` stays code-free (the helper reads presence/shape only).
 *
 * Drives the SCRIPTED fakes (fake `MaterializationProvider` + fake `ResolvedLayoutView` over the
 * code-free facts repo) — never a mock of the seam under build. RED until T021 lands the hand-off.
 */

import { describe, expect, it } from "vitest";

import {
  eveArtifactStatus,
  declareEveManifest,
  EVE_TARGET_ID,
} from "../src/index.js";
import {
  createFakeTargetContext,
  createFakeLayout,
  createFakeMaterializationProvider,
} from "./fixtures/materialize.js";

describe("materialize-handoff — eveArtifactStatus (FR-004/FR-005; declare-only, generate nothing)", () => {
  it("materialization OFF ⇒ typed pending with the generic target + the exact missing paths", () => {
    const ctx = createFakeTargetContext();
    const status = eveArtifactStatus({ ctx });

    expect(status.state).toBe("pending");
    if (status.state !== "pending") return; // narrow
    expect(status.target.name).toBe(EVE_TARGET_ID);

    // The missing set equals the manifest's declared paths (nothing fabricated, nothing dropped).
    const declared = declareEveManifest(ctx).artifacts.map((a) => a.path);
    expect([...status.missing].sort()).toEqual([...declared].sort());
  });

  it("the pending status never fabricates an artifact (only declared manifest paths appear)", () => {
    const ctx = createFakeTargetContext();
    const status = eveArtifactStatus({ ctx });
    if (status.state !== "pending") throw new Error("expected pending");
    for (const path of status.missing) {
      expect(path.startsWith("agent/")).toBe(true);
    }
    // .ever/ stays code-free — no missing path lives under the fact namespace.
    expect(status.missing.some((p) => p.startsWith(".ever/"))).toBe(false);
  });

  it("materialization ON (a 037 engine present) ⇒ satisfied (037 owns produce/eval-gate/cache)", () => {
    const ctx = createFakeTargetContext();
    const provider = createFakeMaterializationProvider(declareEveManifest);
    const status = eveArtifactStatus({ ctx, provider });
    expect(status.state).toBe("satisfied");
  });

  it("registering the Eve target records the SAME manifest the runtime declares (runtime:eve)", () => {
    const ctx = createFakeTargetContext();
    const provider = createFakeMaterializationProvider(declareEveManifest);
    // Drive the hand-off (which asks the provider for the manifest).
    eveArtifactStatus({ ctx, provider });

    expect(provider.requestedTargets).toContain(EVE_TARGET_ID);
    expect(provider.lastManifest?.target).toBe(EVE_TARGET_ID);
    expect(provider.lastManifest?.artifacts.map((a) => a.path).sort()).toEqual(
      declareEveManifest(ctx).artifacts.map((a) => a.path).sort(),
    );
  });

  it("a user's EXISTING agent/ artifact is used as-is — only the GAP is reported pending", () => {
    // The layout already resolves the agent entry + instructions (user committed an agent/).
    const layout = createFakeLayout({
      instructions: ["instructions"],
      tool: ["search"],
      skill: ["triage"],
    });
    // Mark agent.ts + instructions.md as already present on disk (use-as-is): the gap excludes them.
    const existing = ["agent/agent.ts", "agent/instructions.md"];
    const ctx = createFakeTargetContext({ layout });
    const status = eveArtifactStatus({ ctx, layout, existing });

    expect(status.state).toBe("pending");
    if (status.state !== "pending") return;
    // The existing artifacts are NOT re-requested.
    for (const path of existing) {
      expect(status.missing).not.toContain(path);
    }
    // The remaining gap is still reported (e.g. the search tool module).
    expect(status.missing).toContain("agent/tools/search.ts");
  });

  it("when the existing set covers the whole manifest ⇒ satisfied (nothing to materialize)", () => {
    const ctx = createFakeTargetContext();
    const allPaths = declareEveManifest(ctx).artifacts.map((a) => a.path);
    const status = eveArtifactStatus({ ctx, existing: allPaths });
    expect(status.state).toBe("satisfied");
  });

  it("is deterministic + creds-free (no write, no model): identical input ⇒ identical status", () => {
    const ctx = createFakeTargetContext();
    expect(eveArtifactStatus({ ctx })).toEqual(eveArtifactStatus({ ctx }));
  });
});
