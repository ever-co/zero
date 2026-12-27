/**
 * @ever-zero/plugin-opengap — T022 plugin shape (045, FR-001, NFR-006; Principle 9).
 *
 * Offline-deterministic. The default export is a valid `EverPlugin` (`definePlugin`) that is opt-in
 * (`apply` predicate), `provides` the deterministic target against the REAL `MaterializationProviderRef`
 * token, and declares a least-privilege `needs` manifest (filesystem READ of the repo; `net: []`;
 * `secrets: []`). It mints NO new token / extension point.
 */

import { MaterializationProviderRef } from "@ever-zero/plugin";

import { describe, expect, it } from "vitest";

import plugin, { OPENGAP_NEEDS } from "../src/index.js";

describe("T022 — plugin shape: opt-in, provides materialize, least-privilege (FR-001, NFR-006)", () => {
  it("is a EverPlugin with the canonical name and an opt-in apply predicate", () => {
    expect(plugin.name).toBe("@ever-zero/plugin-opengap");
    expect(plugin.apply).toBeTypeOf("function");
  });

  it("provides the deterministic target against the REAL MaterializationProviderRef token", () => {
    expect(Array.isArray(plugin.provides)).toBe(true);
    const reg = plugin.provides!.find((p) => p.ref === MaterializationProviderRef);
    expect(reg).toBeDefined();
    expect(reg!.impl).toBeDefined();
  });

  it("declares least-privilege needs: filesystem read only; no network; no secrets (P9)", () => {
    expect(OPENGAP_NEEDS.filesystem.read).toEqual(["<root>/**"]);
    expect(OPENGAP_NEEDS.filesystem.write).toEqual([]);
    expect(OPENGAP_NEEDS.network).toEqual([]);
    expect(OPENGAP_NEEDS.secrets).toEqual([]);
  });

  it("mints NO winner-take-all provider beyond materialize (single provides entry)", () => {
    // The ONLY real provider registration is the MaterializationProviderRef target.
    expect(plugin.provides!.length).toBe(1);
    expect(plugin.provides![0]!.ref).toBe(MaterializationProviderRef);
  });
});
