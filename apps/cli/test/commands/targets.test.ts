/**
 * `0 targets` — the author-facing OUTPUT-TARGET maturity surface (FR-013, 018-output-modes, §61
 * "honest status per target"). REAL effects, creds-free:
 *
 *   - the pure `assembleTargets` op is exercised over crafted read-outs (sort order, the honest `ready`
 *     flag derived from maturity, the addressable `mode:subMode` target key, the empty-kit case);
 *   - the REAL `0 targets` verb is run through its `oneShot` and asserted to SOURCE the LIVE read-out
 *     from the default render kit (`@ever-zero/kit-html`'s `createDefaultRendererRegistry().rendererMaturity()`)
 *     — a real cross-package code path, not a mock — so the listing reflects the kit the binary ships:
 *     `site` (none / mvp) + `app:islands` (islands / mvp), sorted, read-only (ok + exit 0, no commit).
 *
 * This is the author-facing READ-OUT the audit's CR-4 (FR-013) was missing: the maturity sat on the
 * renderer plugin object only; `0 targets` now surfaces it. Read-only — it changes no lowering.
 */

import { describe, expect, it } from "vitest";
import Targets from "../../src/commands/targets.js";
import {
  assembleTargets,
  type RendererTargetEntry,
  type TargetsReport,
} from "../../src/ops/targets-ops.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import { createDefaultRendererRegistry } from "@ever-zero/kit-html";

describe("assembleTargets — the author-facing output-target read-out (FR-013, pure)", () => {
  it("sorts targets by their addressable `mode:subMode` key and reports the count", () => {
    const entries: RendererTargetEntry[] = [
      { mode: "site", hydration: "none", maturity: "mvp" },
      { mode: "app", subMode: "islands", hydration: "islands", maturity: "mvp" },
    ];
    const report = assembleTargets(entries);
    expect(report.targets.map((t) => t.target)).toEqual(["app:islands", "site"]);
    expect(report.count).toBe(2);
    expect(report.defaultTarget).toBe("site");
  });

  it("derives the addressable target key — `mode` bare, or `mode:subMode` when a sub-mode is present", () => {
    const report = assembleTargets([
      { mode: "app", subMode: "rsc", hydration: "full", maturity: "experimental" },
      { mode: "mobile", hydration: "none", maturity: "experimental" },
    ]);
    const byMode = Object.fromEntries(report.targets.map((t) => [t.mode + (t.subMode ?? ""), t.target]));
    expect(byMode["apprsc"]).toBe("app:rsc");
    expect(byMode["mobile"]).toBe("mobile");
  });

  it("flags the HONEST `ready` status from maturity — first-class/pragmatic-first ready, mvp/experimental not", () => {
    const report = assembleTargets([
      { mode: "site", hydration: "none", maturity: "first-class" },
      { mode: "app", subMode: "islands", hydration: "islands", maturity: "mvp" },
      { mode: "app", subMode: "rsc", hydration: "full", maturity: "experimental" },
      { mode: "mobile", hydration: "none", maturity: "pragmatic-first" },
    ]);
    const ready = Object.fromEntries(report.targets.map((t) => [t.target, t.ready]));
    expect(ready["site"]).toBe(true); // first-class → ready
    expect(ready["mobile"]).toBe(true); // pragmatic-first → ready
    expect(ready["app:islands"]).toBe(false); // mvp → honestly not-ready
    expect(ready["app:rsc"]).toBe(false); // experimental → honestly not-ready
  });

  it("carries hydration + maturity through verbatim for each target", () => {
    const report = assembleTargets([
      { mode: "app", subMode: "islands", hydration: "islands", maturity: "mvp" },
    ]);
    expect(report.targets[0]).toMatchObject({
      target: "app:islands",
      mode: "app",
      subMode: "islands",
      hydration: "islands",
      maturity: "mvp",
      ready: false,
    });
  });

  it("yields an empty, honest report when no renderer is registered (no kit / empty read-out)", () => {
    const report = assembleTargets([]);
    expect(report.targets).toEqual([]);
    expect(report.count).toBe(0);
    expect(report.defaultTarget).toBe("site");
  });

  it("the assembled read-out exactly mirrors the LIVE kit registry (the real source of truth)", () => {
    // Drive the SAME source the `0 targets` verb uses — the default kit's registry read-out — through
    // the op, proving the op is faithful over the real kit declarations (not just crafted fixtures).
    const live = createDefaultRendererRegistry().rendererMaturity() as RendererTargetEntry[];
    const report = assembleTargets(live);
    expect(report.count).toBe(live.length);
    expect(report.targets.map((t) => t.target)).toEqual(["app:islands", "site"]);
  });
});

/** Instantiate the REAL `Targets` verb and run its `oneShot`, returning the result + the report. */
async function runTargets(): Promise<{ result: VerbResult; report: TargetsReport }> {
  const inst = new (Targets as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  // `0 targets` is read-only and creds-free — it ignores ctx entirely (the targets are a kit property).
  const ctx = {} as CommandContext;
  const result = await (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
  return { result, report: result.output as TargetsReport };
}

describe("0 targets — REAL verb sourcing the LIVE kit maturity read-out (creds-free)", () => {
  it("does not require a kernel boot (the targets are a property of the installed kit, not the repo)", () => {
    const inst = new (Targets as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
    expect((inst as { requiresBoot: boolean }).requiresBoot).toBe(false);
  });

  it("succeeds read-only (ok + exit 0, no commit) — it never mutates the repo", async () => {
    const { result } = await runTargets();
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.commit).toBeUndefined();
  });

  it("surfaces the kit's REAL shipped targets + maturity (site:none:mvp + app:islands:islands:mvp)", async () => {
    const { report } = await runTargets();
    // The default kit ships exactly `site` + `app:islands`, both MVP today — sourced LIVE from the
    // registry, so this listing tracks the kit's own declarations (the FR-013 author-facing surface).
    expect(report.targets).toEqual([
      { target: "app:islands", mode: "app", subMode: "islands", hydration: "islands", maturity: "mvp", ready: false },
      { target: "site", mode: "site", hydration: "none", maturity: "mvp", ready: false },
    ]);
    expect(report.count).toBe(2);
    expect(report.defaultTarget).toBe("site");
  });
});
