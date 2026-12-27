/**
 * T006 (042-cli-agent-verbs, Phase B) — `0 export` write/gate policy mirrors 037 (FR-002; Principle 1/10).
 *
 *   - DEFAULT: a gitignored build-cache outDir (037 outDir; default `.ever-build`-class), NEVER under
 *     `.ever/` — a materialized artifact is a build artifact, never a data-repo FACT (Principle 1).
 *   - `--commit`: mirrors `materialize.commit` (a clearly-marked generated artifact, golden-raised).
 *   - `--out` INSIDE the data repo (.ever/) is REJECTED typed `io` — the verb never writes a fact.
 *
 * Creds-free / offline-deterministic against the scripted fake 037 driver (T004). Native-generic.
 */

import { describe, expect, it } from "vitest";
import { runExport } from "../../src/ops/agent-verbs.js";
import { makeFakeMaterializeDriver, makeFakeResolution, FAKE_EXPORT_TARGET } from "../fakes.js";

describe("0 export — write/gate policy (T006, FR-002)", () => {
  it("DEFAULT writes to the build-cache outDir OUTSIDE the data repo (never under .ever/)", async () => {
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, {
      driver: makeFakeMaterializeDriver(),
      resolved: makeFakeResolution(),
    });
    expect(result.exitCode).toBe(0);
    const outDir = result.json!.outDir;
    expect(outDir.replace(/\\/g, "/")).not.toMatch(/(^|\/)\.ever\//);
    expect(outDir).toContain(".ever-build");
    expect(result.json!.committed).toBe(false);
  });

  it("--commit surfaces the artifact as a marked, committed generated artifact (committed=true)", async () => {
    const result = await runExport(FAKE_EXPORT_TARGET, { commit: true }, {
      driver: makeFakeMaterializeDriver(),
      resolved: makeFakeResolution(),
    });
    expect(result.exitCode).toBe(0);
    expect(result.json!.committed).toBe(true);
  });

  it("--out INSIDE the data repo (.ever/) is REJECTED typed `io` — never writes a fact", async () => {
    const result = await runExport(FAKE_EXPORT_TARGET, { out: ".ever/skills/export-out" }, {
      driver: makeFakeMaterializeDriver(),
      resolved: makeFakeResolution(),
    });
    expect(result.exitCode).not.toBe(0);
    expect((result.json as { code?: string }).code).toBe("io");
    // It is rejected BEFORE the driver runs — no artifact path is fabricated.
    expect((result.json as { artifacts?: unknown }).artifacts).toBeUndefined();
  });

  it("an --out OUTSIDE the data repo is honored (the override is surfaced as the report outDir)", async () => {
    const result = await runExport(FAKE_EXPORT_TARGET, { out: "build/export" }, {
      driver: makeFakeMaterializeDriver(),
      resolved: makeFakeResolution(),
    });
    expect(result.exitCode).toBe(0);
    expect(result.json!.outDir.replace(/\\/g, "/")).toContain("build/export");
  });
});
