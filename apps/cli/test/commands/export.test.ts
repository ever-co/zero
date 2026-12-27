/**
 * T005 (042-cli-agent-verbs, Phase B) — `0 export <target>` is a THIN FRONT DOOR to the 037
 * materialization provider (FR-001..FR-004; NFR-001; Principle 1/5/6/8).
 *
 * The verb owns NO codegen: it RESOLVES the named target against the resolved provider, drives the
 * provider's materialize pipeline, and PROJECTS the provider's honest provenance into the
 * `ExportReport`. Every artifact the report carries originates SOLELY from the (fake) driver — the
 * verb never fabricates a path, a strategy, or a gate verdict (front-door purity). An artifact is
 * surfaced as inert `Untrusted` carrying its gate verdict; the verb never executes or marks-trusted.
 *
 * Creds-free / offline-deterministic: drives the scripted fake 037 driver (T004), no model/network.
 * Native-generic: the target is an opaque id ("export:a"), never a product name.
 */

import { describe, expect, it } from "vitest";
import { runExport, resolveExportTarget, listTargets } from "../../src/ops/agent-verbs.js";
import {
  makeFakeMaterializeDriver,
  makeFakeResolution,
  FAKE_EXPORT_TARGET,
} from "../fakes.js";

describe("0 export — front door to 037 (T005, FR-001..FR-004)", () => {
  it("returns exitCode 0 and an ExportReport projected from the resolved provider's run", async () => {
    const driver = makeFakeMaterializeDriver();
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, {
      driver,
      resolved: makeFakeResolution(),
    });

    expect(result.exitCode).toBe(0);
    expect(result.json).toBeTruthy();
    const report = result.json!;
    expect(report.target).toBe(FAKE_EXPORT_TARGET);
    // The honest outDir is the build-cache dir OUTSIDE the data repo (never under .ever/).
    expect(report.outDir).not.toContain(".ever/");
    expect(report.outDir.startsWith(".ever-build") || report.outDir.includes(".ever-build")).toBe(true);
  });

  it("projects the provider's per-artifact path + strategy verbatim (no synthesis in the verb)", async () => {
    const driver = makeFakeMaterializeDriver();
    const expected = driver.report();
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, {
      driver,
      resolved: makeFakeResolution(),
    });

    const report = result.json!;
    expect(report.artifacts.map((a) => a.path)).toEqual(expected.artifacts.map((a) => a.path));
    // The det/ai/copy strategy split comes SOLELY from 037 — surfaced, not invented.
    const strategies = report.artifacts.map((a) => (a as { strategy?: string }).strategy);
    expect(strategies).toEqual(["deterministic", "ai", "copy"]);
  });

  it("surfaces each artifact as inert Untrusted carrying the gate verdict (never marks-trusted)", async () => {
    const driver = makeFakeMaterializeDriver(); // default gate: pass
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, {
      driver,
      resolved: makeFakeResolution(),
    });

    const report = result.json!;
    // Born Untrusted — the verb reports the verdict but never flips it to Trusted (P6).
    for (const a of report.artifacts) {
      expect(a.status).toBe("Untrusted");
    }
    // The gate verdict is the provider's, projected honestly.
    expect(report.gated).toBe(true);
  });

  it("reports the honest per-element fidelity map verbatim (a dropped element is surfaced)", async () => {
    const driver = makeFakeMaterializeDriver();
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, {
      driver,
      resolved: makeFakeResolution(),
    });
    const fidelity = result.json!.fidelity;
    expect(fidelity.get("agent-entry")).toBe("full");
    expect(fidelity.get("tool-module")).toBe("partial");
    // An absent element is NOT silently dropped (Principle 5).
    expect(fidelity.get("channel-module")).toBe("absent");
  });

  it("a gate FAILURE is reported honestly (gated=false), never green-on-failure", async () => {
    const driver = makeFakeMaterializeDriver({ gate: "fail" });
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, {
      driver,
      resolved: makeFakeResolution(),
    });
    // gate-blocked is a typed failure — a non-zero exit, never a fabricated success (P5/P6).
    expect(result.exitCode).not.toBe(0);
    expect((result.json as { code?: string }).code).toBe("gate-blocked");
  });

  it("resolveExportTarget returns the advertised target info for a known id", async () => {
    const driver = makeFakeMaterializeDriver();
    const info = await resolveExportTarget(FAKE_EXPORT_TARGET, { driver, resolved: makeFakeResolution() });
    expect(info.id).toBe(FAKE_EXPORT_TARGET);
    expect(info.available).toBe(true);
  });

  it("listTargets surfaces the provider's advertised opaque ids (one available, one not)", async () => {
    const driver = makeFakeMaterializeDriver();
    const targets = await listTargets({ driver, resolved: makeFakeResolution() });
    const ids = targets.map((t) => t.id);
    expect(ids).toContain("export:a");
    expect(ids).toContain("export:b");
    expect(targets.find((t) => t.id === "export:b")!.available).toBe(false);
  });
});
