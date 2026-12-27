/**
 * 045 T039 — the HOST-side agent-manifest bridge into the kernel `DeclarativeSelection`.
 *
 * When the operator opts into a compatibility plugin (named in ever.yml `extensions:`) that recognizes
 * a repo's external agent manifest, the HOST (apps/cli) — never the kernel — reads that manifest and
 * folds its declarative selection fragment (model/runtime advisory facts + secrets BY NAME) into the
 * `DeclarativeSelection` it hands the kernel at boot. The kernel still NEVER opens the manifest
 * (FR-015; Principle 9). The host stays GENERIC: it resolves the selected extension token to a real
 * package via the catalog (data) and loads that package's optional bridge — the standard's name lives
 * only in the catalog table + the plugin, never in this CLI source.
 *
 * RED first (TDD): drives `applyManifestBridge` (apps/cli/src/config/manifest-bridge.ts) before it
 * exists. Creds-free + offline-deterministic: the package loader + the manifest read are SCRIPTED
 * FAKES (no real dynamic import, no disk, no kernel boot, no network).
 */

import { describe, expect, it } from "vitest";

import {
  applyManifestBridge,
  type ManifestBridgeModule,
  type ManifestPackageLoader,
} from "../src/config/manifest-bridge.js";
import type { DeclarativeSelection } from "@ever-zero/kernel";

/** A scripted fake bridge module mirroring the plugin's `readManifest` + `bridgeSelection` exports. */
function fakeBridgeModule(opts: {
  manifest?: unknown;
  fragment?: { model?: unknown; runtime?: unknown; secrets?: Record<string, string> };
}): ManifestBridgeModule {
  return {
    async readManifest(_root: string): Promise<unknown> {
      return opts.manifest;
    },
    bridgeSelection(_manifest: unknown) {
      return opts.fragment ?? { secrets: {} };
    },
  };
}

/** A scripted fake loader: returns the prepared module for the resolved package, else undefined. */
function fakeLoader(byPackage: Record<string, ManifestBridgeModule>): ManifestPackageLoader {
  return async (pkg: string): Promise<ManifestBridgeModule | undefined> => byPackage[pkg];
}

const NATIVE: DeclarativeSelection = { providers: {}, extensions: [] };

describe("applyManifestBridge — opt-in only (the plugin must be NAMED in extensions)", () => {
  it("returns the selection UNCHANGED when no compatibility plugin is selected (additive)", async () => {
    const out = await applyManifestBridge({
      root: "/repo",
      selection: NATIVE,
      load: fakeLoader({ "@ever-zero/plugin-opengap": fakeBridgeModule({ manifest: { name: "x" } }) }),
    });
    expect(out).toEqual(NATIVE);
    expect(out.secrets ?? {}).toEqual({});
  });

  it("returns the selection UNCHANGED when the selected token maps to no catalog package", async () => {
    const out = await applyManifestBridge({
      root: "/repo",
      selection: { providers: {}, extensions: ["totally-unknown-token"] },
      load: fakeLoader({}),
    });
    expect(out.secrets ?? {}).toEqual({});
  });
});

describe("applyManifestBridge — folds the recognized manifest fragment into the selection", () => {
  it("loads the catalog-resolved package for the selected token and merges its by-NAME secrets", async () => {
    const out = await applyManifestBridge({
      root: "/repo",
      selection: { providers: {}, extensions: ["opengap"] },
      load: fakeLoader({
        "@ever-zero/plugin-opengap": fakeBridgeModule({
          manifest: { name: "analyst", version: "1.0.0", description: "x" },
          fragment: { secrets: { OPENAI_API_KEY: "env:OPENAI_API_KEY" } },
        }),
      }),
    });
    // Secrets are merged BY NAME only (env-var NAMES, never values) — Principle 9.
    expect(out.secrets).toEqual({ OPENAI_API_KEY: "env:OPENAI_API_KEY" });
  });

  it("does NOT overwrite a secret name the ever.yml selection already declared (host wins, additive)", async () => {
    const base: DeclarativeSelection = {
      providers: {},
      extensions: ["opengap"],
      secrets: { OPENAI_API_KEY: "env:HOST_DECLARED" },
    };
    const out = await applyManifestBridge({
      root: "/repo",
      selection: base,
      load: fakeLoader({
        "@ever-zero/plugin-opengap": fakeBridgeModule({
          manifest: { name: "a", version: "1.0.0", description: "x" },
          fragment: { secrets: { OPENAI_API_KEY: "env:FROM_MANIFEST" } },
        }),
      }),
    });
    expect(out.secrets?.OPENAI_API_KEY).toBe("env:HOST_DECLARED");
  });

  it("never mutates the input selection (a reviewable data read — Principle 1)", async () => {
    const base: DeclarativeSelection = { providers: {}, extensions: ["opengap"] };
    const out = await applyManifestBridge({
      root: "/repo",
      selection: base,
      load: fakeLoader({
        "@ever-zero/plugin-opengap": fakeBridgeModule({
          manifest: { name: "a", version: "1.0.0", description: "x" },
          fragment: { secrets: { TOK: "env:TOK" } },
        }),
      }),
    });
    expect(base.secrets).toBeUndefined(); // input untouched
    expect(out).not.toBe(base);
    expect(out.secrets).toEqual({ TOK: "env:TOK" });
  });
});

describe("applyManifestBridge — honest no-op when there is nothing to recognize", () => {
  it("returns the selection unchanged when the package exposes no manifest (no agent.yaml present)", async () => {
    const out = await applyManifestBridge({
      root: "/repo",
      selection: { providers: {}, extensions: ["opengap"] },
      load: fakeLoader({
        "@ever-zero/plugin-opengap": fakeBridgeModule({ manifest: undefined }),
      }),
    });
    expect(out.secrets ?? {}).toEqual({});
  });

  it("never throws when the loaded module lacks a bridge surface (a non-bridge plugin)", async () => {
    const load: ManifestPackageLoader = async () => ({} as ManifestBridgeModule);
    const out = await applyManifestBridge({
      root: "/repo",
      selection: { providers: {}, extensions: ["opengap"] },
      load,
    });
    expect(out.secrets ?? {}).toEqual({});
  });

  it("never throws when the loader itself fails (a missing/not-installed package)", async () => {
    const load: ManifestPackageLoader = async () => {
      throw new Error("Cannot find module '@ever-zero/plugin-opengap'");
    };
    const out = await applyManifestBridge({
      root: "/repo",
      selection: { providers: {}, extensions: ["opengap"] },
      load,
    });
    expect(out.secrets ?? {}).toEqual({});
  });
});

describe("applyManifestBridge — does NOT name any external standard in this CLI source", () => {
  it("the implementation contains no external-standard product literal (generic host edge)", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const { dirname, join } = await import("node:path");
    const here = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(join(here, "..", "src", "config", "manifest-bridge.ts"), "utf8");
    // The standard's name must appear ONLY via the catalog table + the plugin — never as a literal
    // in apps/cli source (integration-naming rule; FR-016/FR-018).
    expect(src.toLowerCase()).not.toContain("opengap");
    expect(src.toLowerCase()).not.toContain("gitagent");
  });
});
