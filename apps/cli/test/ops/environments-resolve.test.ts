/**
 * ops/environments — the pure env-resolution helpers (T026, FR-006/-007, §62).
 *
 * Complements env.test.ts (which drives EverYmlEnvOps over disk). Here we unit-test the pure
 * functions directly: the exactly-three environment model, the `asEnvironment` narrowing, the
 * declarative per-environment model resolution + its fallback chain, and the per-branch glob
 * override layering. No disk, no model, no network.
 */

import { describe, expect, it } from "vitest";
import {
  ENVIRONMENTS,
  asEnvironment,
  resolveEnvVars,
  resolveModelFor,
} from "../../src/ops/environments.js";
import type { EverYml } from "../../src/ever-yml.js";

describe("ops/environments — pure resolvers (FR-006/-007, §62)", () => {
  it("there are EXACTLY three environments (§62)", () => {
    expect([...ENVIRONMENTS]).toEqual(["production", "preview", "development"]);
    expect(ENVIRONMENTS).toHaveLength(3);
  });

  it("asEnvironment narrows a known value and defaults unknown/undefined to development", () => {
    expect(asEnvironment("production")).toBe("production");
    expect(asEnvironment("preview")).toBe("preview");
    expect(asEnvironment("development")).toBe("development");
    expect(asEnvironment("staging")).toBe("development"); // unknown → default
    expect(asEnvironment(undefined)).toBe("development");
    expect(asEnvironment("")).toBe("development");
  });

  it("resolveModelFor prefers the per-environment model (cheap local in preview, hosted in prod)", () => {
    const doc: EverYml = {
      agent: "ever-provider-hosted",
      environments: {
        production: { model: "ever-provider-hosted" },
        preview: { model: "ever-provider-local" },
      },
    };
    expect(resolveModelFor(doc, "preview")).toBe("ever-provider-local");
    expect(resolveModelFor(doc, "production")).toBe("ever-provider-hosted");
  });

  it("resolveModelFor falls back to the top-level agent: selection, then to null", () => {
    // No per-env model → top-level agent.
    const withTop: EverYml = { agent: "ever-provider-top", environments: { preview: {} } };
    expect(resolveModelFor(withTop, "preview")).toBe("ever-provider-top");
    expect(resolveModelFor(withTop, "development")).toBe("ever-provider-top");

    // Nothing declared anywhere → null (no model resolved).
    expect(resolveModelFor({}, "production")).toBeNull();
  });

  it("resolveEnvVars layers a matching per-branch glob override on top of the env scope (FR-006)", () => {
    const doc: EverYml = {
      env: { GLOBAL: "@g" },
      environments: {
        production: { env: { BASE: "@base" } },
        branches: {
          "feat/*": { env: { FLAG: "@flag" } },
          "release/*": { env: { BASE: "@base-release" } }, // a non-matching branch
        },
      },
    };
    // No branch → only global + env-scope.
    expect(resolveEnvVars(doc, "production")).toEqual({ GLOBAL: "@g", BASE: "@base" });
    // A matching branch glob overlays FLAG (and could override BASE) on top.
    expect(resolveEnvVars(doc, "production", "feat/new-thing")).toEqual({
      GLOBAL: "@g",
      BASE: "@base",
      FLAG: "@flag",
    });
    // A branch that matches a different glob overrides only that glob's keys.
    expect(resolveEnvVars(doc, "production", "release/1.0")).toEqual({
      GLOBAL: "@g",
      BASE: "@base-release",
    });
  });

  it("resolveEnvVars returns only globals when an environment declares nothing", () => {
    const doc: EverYml = { env: { GLOBAL: "@g" } };
    expect(resolveEnvVars(doc, "development")).toEqual({ GLOBAL: "@g" });
  });
});
