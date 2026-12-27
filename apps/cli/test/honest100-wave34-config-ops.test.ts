/**
 * the remaining real-logic gaps in the config + console-bus seams:
 *   - config/runtime.flueSelectionFromEverYml: the per-field VALIDATION error arms (bad mode / bad
 *     deployTarget value / deployTarget-without-deploy / non-boolean commit_generated / a non-object
 *     raw / a secret that is a VALUE not a NAME) — each asserted as a precise readable error.
 *   - config/manifest-bridge.applyManifestBridge: the load-throws no-op, the non-bridge module no-op,
 *     the readManifest-throws / null-manifest no-ops, the bridgeSelection-throws no-op, AND the REAL
 *     `defaultLoader` (a dynamic import of a not-installed package → an honest caught no-op).
 *   - console/hooks/bus-bridge.registerAll: registers MANY hooks onto the REAL fake bus at once.
 *
 * All pure / in-test seams — no network, no real model.
 */

import { describe, expect, it } from "vitest";
import { flueSelectionFromEverYml } from "../src/config/runtime.js";
import { applyManifestBridge, type ManifestBridgeModule, type ManifestPackageLoader } from "../src/config/manifest-bridge.js";
import { ConsoleHookBridge } from "../src/console/hooks/bus-bridge.js";
import type { DeclarativeSelection } from "@ever-zero/kernel";
import { makeFakeKernelBus } from "./fakes.js";

const NATIVE: DeclarativeSelection = { providers: {}, extensions: [] };

describe("flueSelectionFromEverYml — the per-field validation error arms", () => {
  it("a non-object raw is NOT a selection (native default, additive)", () => {
    const r = flueSelectionFromEverYml(42 as unknown);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.selected).toBe(false);
  });

  it("REJECTS an unknown mode", () => {
    const r = flueSelectionFromEverYml({ runtime: "flue", runtime_flue: { mode: "warp-speed" } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/mode must be one of/);
  });

  it("REJECTS an unknown deployTarget value", () => {
    const r = flueSelectionFromEverYml({ runtime: "flue", runtime_flue: { mode: "deploy", deployTarget: "mars" } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/deployTarget must be one of/);
  });

  it("REJECTS a deployTarget when mode is NOT deploy", () => {
    const r = flueSelectionFromEverYml({ runtime: "flue", runtime_flue: { mode: "in-process", deployTarget: "node" } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/only valid when mode is 'deploy'/);
  });

  it("REJECTS a non-boolean commit_generated", () => {
    const r = flueSelectionFromEverYml({ runtime: "flue", runtime_flue: { commit_generated: "yes" } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/commit_generated must be a boolean/);
  });

  it("REJECTS a secret whose value is NOT an env-var NAME (Principle 9)", () => {
    const r = flueSelectionFromEverYml({ runtime: "flue", secrets: { TOKEN: "literal-secret-value" } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/must be an env-var NAME, not a value/);
  });
});

describe("applyManifestBridge — the honest no-op arms + the real defaultLoader", () => {
  const bridgeMod = (opts: { manifest?: unknown; throwRead?: boolean; throwBridge?: boolean }): ManifestBridgeModule => ({
    async readManifest() {
      if (opts.throwRead) throw new Error("read failed");
      return opts.manifest;
    },
    bridgeSelection() {
      if (opts.throwBridge) throw new Error("bridge failed");
      return { secrets: { FROM_MANIFEST: "env:FROM_MANIFEST" } };
    },
  });
  const loaderFor = (byPkg: Record<string, ManifestBridgeModule | "throw" | "non-bridge">): ManifestPackageLoader =>
    async (pkg) => {
      const entry = byPkg[pkg];
      if (entry === "throw") throw new Error("not installed");
      if (entry === "non-bridge") return {} as ManifestBridgeModule; // lacks readManifest/bridgeSelection
      return entry;
    };
  const sel = (extensions: string[]): DeclarativeSelection => ({ ...NATIVE, extensions });

  it("a load that THROWS (package not installed) is an honest no-op (selection unchanged)", async () => {
    const out = await applyManifestBridge({ root: "/repo", selection: sel(["opengap"]), load: loaderFor({ "@ever-zero/plugin-opengap": "throw" }) });
    expect(out.secrets ?? {}).toEqual({});
  });

  it("a NON-bridge module (no readManifest/bridgeSelection) is an honest no-op", async () => {
    const out = await applyManifestBridge({ root: "/repo", selection: sel(["opengap"]), load: loaderFor({ "@ever-zero/plugin-opengap": "non-bridge" }) });
    expect(out.secrets ?? {}).toEqual({});
  });

  it("a readManifest that THROWS is an honest no-op", async () => {
    const out = await applyManifestBridge({ root: "/repo", selection: sel(["opengap"]), load: loaderFor({ "@ever-zero/plugin-opengap": bridgeMod({ throwRead: true }) }) });
    expect(out.secrets ?? {}).toEqual({});
  });

  it("a null/undefined manifest (no manifest in the repo) is an honest no-op", async () => {
    const out = await applyManifestBridge({ root: "/repo", selection: sel(["opengap"]), load: loaderFor({ "@ever-zero/plugin-opengap": bridgeMod({ manifest: null }) }) });
    expect(out.secrets ?? {}).toEqual({});
  });

  it("a bridgeSelection that THROWS is an honest no-op", async () => {
    const out = await applyManifestBridge({ root: "/repo", selection: sel(["opengap"]), load: loaderFor({ "@ever-zero/plugin-opengap": bridgeMod({ manifest: { name: "x" }, throwBridge: true }) }) });
    expect(out.secrets ?? {}).toEqual({});
  });

  it("a recognized manifest merges its by-NAME secret into the selection", async () => {
    const out = await applyManifestBridge({ root: "/repo", selection: sel(["opengap"]), load: loaderFor({ "@ever-zero/plugin-opengap": bridgeMod({ manifest: { name: "x" } }) }) });
    expect(out.secrets).toEqual({ FROM_MANIFEST: "env:FROM_MANIFEST" });
  });

  it("the REAL defaultLoader (no injected load) imports the package — a not-installed one is a caught no-op", async () => {
    // `@acme/totally-not-installed` is an already-qualified ref (resolveCatalogPackage passes it
    // through), so the production defaultLoader runs a REAL dynamic import that rejects → caught no-op.
    const out = await applyManifestBridge({ root: "/repo", selection: sel(["@acme/totally-not-installed-ever-plugin"]) });
    expect(out.secrets ?? {}).toEqual({});
  });
});

describe("ConsoleHookBridge.registerAll — register many hooks at once onto the existing bus", () => {
  it("registers each hook under its namespaced key on the REAL bus", () => {
    const bus = makeFakeKernelBus();
    const bridge = new ConsoleHookBridge(bus.hookable);
    const hooks = [
      { event: "SessionStart" as const, run: () => ({}) },
      { event: "Stop" as const, run: () => ({}) },
    ];
    bridge.registerAll(hooks);
    // Both hooks landed on the bus (one registration per hook).
    expect(bus.registered).toHaveLength(2);
  });
});
