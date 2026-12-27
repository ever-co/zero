/**
 * `0 status` now populates the REAL local status (re-audit, the `status` STUB): it previously
 * returned `live: null` with the live query marked `TODO(M2)`. These tests assert REAL effects,
 * creds-free:
 *
 *   - the REPO GATE + dir state, the WIRED PLUGINS (ever.yml `plugins:`), and the RESOLVED PROVIDERS
 *     (whether the kernel booted + whether an Agent resolved — Principle 8) are populated locally;
 *   - the COMMAND SURFACE is summarized (verbs/registers/side-effects) so another agent can discover
 *     what `0` can do (FR-030);
 *   - the LINK + the teaching-entry count come from the repo;
 *   - the LIVE deployment + alias stays ENV-GATED: with no live source it is reported NOT-FETCHED
 *     (never fabricated); with a wired source it is QUERIED.
 */

import { describe, expect, it } from "vitest";
import { assembleStatus, summarizeSurface, type LiveDeploymentSource } from "../../src/status-ops.js";
import { COMMAND_SURFACE } from "../../src/command-surface.js";
import type { EverYml } from "../../src/ever-yml.js";

function baseInputs(over: Partial<Parameters<typeof assembleStatus>[0]> = {}) {
  return {
    isEverRepo: true as const,
    dirState: "ever-repo" as const,
    config: {} as EverYml,
    resolved: null,
    agent: null,
    teachingEntries: 0,
    ...over,
  };
}

describe("summarizeSurface — the command-surface discovery half (FR-030)", () => {
  it("counts every verb and lists the registers + side-effect classes", () => {
    const surface = summarizeSurface();
    expect(surface.verbs).toBe(COMMAND_SURFACE.length);
    expect(surface.registers).toEqual(expect.arrayContaining(["verb", "console"]));
    expect(surface.sideEffects).toEqual(expect.arrayContaining(["read-only", "data-diff", "deploy"]));
  });
});

describe("assembleStatus — REAL local status (re-audit status STUB, creds-free)", () => {
  it("reports the repo gate, dir state, wired plugins, and the command surface", async () => {
    const report = await assembleStatus(
      baseInputs({ config: { plugins: ["@ever-zero/plugin-ui", "deploy-vercel"] } as EverYml }),
    );
    expect(report.isEverRepo).toBe(true);
    expect(report.dirState).toBe("ever-repo");
    expect(report.providers.plugins).toEqual(["@ever-zero/plugin-ui", "deploy-vercel"]);
    expect(report.surface.verbs).toBe(COMMAND_SURFACE.length);
  });

  it("reports resolved providers: booted=false + agent=false when creds-free/offline (Principle 8)", async () => {
    const report = await assembleStatus(baseInputs({ resolved: null, agent: null }));
    expect(report.providers.booted).toBe(false);
    expect(report.providers.agent).toBe(false);
  });

  it("reports booted=true + agent=true when the kernel booted and an Agent resolved", async () => {
    const report = await assembleStatus(
      baseInputs({ resolved: {} as never, agent: {} as never }),
    );
    expect(report.providers.booted).toBe(true);
    expect(report.providers.agent).toBe(true);
    expect(report.providers.agentOffline).toBe(false);
  });

  it("reports agent=false + agentOffline=true when the creds-free OFFLINE FLOOR is bound (gap #1)", async () => {
    // The CLI binds the deterministic offline floor when no real model is configured: an Agent IS
    // present (so the teaching family works), but it is NOT a model-backed provider — status reports
    // that honestly via `agentOffline` so a creds-free run is distinguished from a model-backed one.
    const report = await assembleStatus(
      baseInputs({ resolved: {} as never, agent: {} as never, agentOffline: true }),
    );
    expect(report.providers.agent).toBe(false);
    expect(report.providers.agentOffline).toBe(true);
  });

  it("surfaces the hosted link + the teaching-entry count from the repo", async () => {
    const report = await assembleStatus(
      baseInputs({ config: { link: { project: "acme", target: "vercel" } } as EverYml, teachingEntries: 7 }),
    );
    expect(report.link).toEqual({ project: "acme", target: "vercel" });
    expect(report.teachingEntries).toBe(7);
  });

  it("the LIVE deployment + alias stays ENV-GATED: NOT-FETCHED with no live source (never fabricated)", async () => {
    const report = await assembleStatus(baseInputs());
    expect(report.live.source).toBe("not-fetched");
    expect(report.live.deployment).toBeNull();
    expect(report.live.alias).toBeNull();
  });

  it("QUERIES the live leg when a hosted source is wired (the env-gated hosted half)", async () => {
    const liveSource: LiveDeploymentSource = {
      fetch: async () => ({ deployment: "https://acme.sites.example", alias: "acme.com" }),
    };
    const report = await assembleStatus(baseInputs({ liveSource }));
    expect(report.live.source).toBe("queried");
    expect(report.live.deployment).toBe("https://acme.sites.example");
    expect(report.live.alias).toBe("acme.com");
  });
});
