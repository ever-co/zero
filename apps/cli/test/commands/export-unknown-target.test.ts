/**
 * T007 (042-cli-agent-verbs, Phase B) — `0 export` typed target failures (FR-001; Principle 5).
 *
 * An unknown target ⇒ typed `unknown-target` LISTING the available targets (a navigable failure, no
 * substitution/fallback). A target the provider advertises but whose plugin is not installed/selected
 * ⇒ typed `target-unavailable`. Either way the verb NEVER falls back to another target or fabricates
 * an artifact (Principle 5). Creds-free against the scripted fake 037 driver (T004). Native-generic.
 */

import { describe, expect, it } from "vitest";
import { runExport, resolveExportTarget } from "../../src/ops/agent-verbs.js";
import {
  makeFakeMaterializeDriver,
  makeFakeResolution,
  FAKE_UNKNOWN_TARGET,
  FAKE_UNAVAILABLE_TARGET,
} from "../fakes.js";

describe("0 export — typed target failures (T007, FR-001)", () => {
  it("an UNKNOWN target fails typed `unknown-target` and lists the available targets", async () => {
    const result = await runExport(FAKE_UNKNOWN_TARGET, undefined, {
      driver: makeFakeMaterializeDriver(),
      resolved: makeFakeResolution(),
    });
    expect(result.exitCode).not.toBe(0);
    const err = result.json as { code?: string; message?: string };
    expect(err.code).toBe("unknown-target");
    // The message lists the navigable available targets (honest discovery, never a fallback).
    expect(err.message).toContain("export:a");
  });

  it("never substitutes/falls back to another target on an unknown id (no fabricated artifact)", async () => {
    const result = await runExport(FAKE_UNKNOWN_TARGET, undefined, {
      driver: makeFakeMaterializeDriver(),
      resolved: makeFakeResolution(),
    });
    expect((result.json as { artifacts?: unknown }).artifacts).toBeUndefined();
    expect((result.json as { target?: string }).target).not.toBe("export:a");
  });

  it("an advertised-but-UNAVAILABLE target fails typed `target-unavailable`", async () => {
    const result = await runExport(FAKE_UNAVAILABLE_TARGET, undefined, {
      driver: makeFakeMaterializeDriver(),
      resolved: makeFakeResolution(),
    });
    expect(result.exitCode).not.toBe(0);
    expect((result.json as { code?: string }).code).toBe("target-unavailable");
  });

  it("resolveExportTarget rejects an unknown id rather than fabricating target info", async () => {
    await expect(
      resolveExportTarget(FAKE_UNKNOWN_TARGET, {
        driver: makeFakeMaterializeDriver(),
        resolved: makeFakeResolution(),
      }),
    ).rejects.toThrow(/unknown-target/);
  });
});
