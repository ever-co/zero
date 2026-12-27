/**
 * Materialization hand-off test for the 035 runtime seam (FR-008/CON-002, Principle 1).
 * @ever-zero/core · packages/core/test/artifacts-handoff.test.ts
 *
 * A code-shaped runtime declares a `RequiredArtifactsManifest`; with materialization DISABLED the
 * pure helper `runtimeArtifactStatus(...)` returns `{ state: "pending", target, missing }` — it
 * does NOT fabricate artifacts and does NOT require code in the data repo. A facts-shaped runtime
 * (no `requiredArtifacts`) is `not-applicable`. Acceptance #7, edge case "needs code but
 * materialization off".
 */

import { describe, it, expect } from "vitest";
import type { RequiredArtifactsManifest, ArtifactTarget } from "../src/index.js";
import { runtimeArtifactStatus, createNativeRuntime } from "../src/index.js";
import { makeFakeAgent } from "../test/fakes.js";
import { makeFakeGuestRuntime } from "./fixtures/runtime.js";

const target: ArtifactTarget = { name: "build" };

const manifest: RequiredArtifactsManifest = {
  target,
  artifacts: [
    { path: "generated/tools/search.ts", kind: "tool" },
    { path: "generated/agents/main.ts", kind: "agent" },
  ],
};

describe("Materialization hand-off (FR-008/CON-002)", () => {
  it("a code-shaped runtime + materialization DISABLED => typed pending (which, which target)", () => {
    const guest = makeFakeGuestRuntime({ requiredArtifacts: manifest });
    const status = runtimeArtifactStatus(guest, target, /* materializationEnabled */ false);
    expect(status.state).toBe("pending");
    if (status.state === "pending") {
      expect(status.target).toEqual(target);
      expect(status.missing).toEqual([
        "generated/tools/search.ts",
        "generated/agents/main.ts",
      ]);
    }
  });

  it("does NOT fabricate artifacts — pending lists the missing paths, nothing satisfied", () => {
    const guest = makeFakeGuestRuntime({ requiredArtifacts: manifest });
    const status = runtimeArtifactStatus(guest, target, false);
    expect(status.state).not.toBe("satisfied");
  });

  it("with materialization ENABLED a code-shaped runtime reports satisfied (hand-off cleared)", () => {
    const guest = makeFakeGuestRuntime({ requiredArtifacts: manifest });
    const status = runtimeArtifactStatus(guest, target, true);
    expect(status.state).toBe("satisfied");
  });

  it("a facts-shaped runtime (no requiredArtifacts) => not-applicable", () => {
    const guest = makeFakeGuestRuntime(); // no manifest
    expect(runtimeArtifactStatus(guest, target, false).state).toBe("not-applicable");
  });

  it("the native runtime is facts-shaped => not-applicable", () => {
    const native = createNativeRuntime(makeFakeAgent());
    expect(runtimeArtifactStatus(native, target, false).state).toBe("not-applicable");
    expect(native.requiredArtifacts).toBeUndefined();
  });
});
