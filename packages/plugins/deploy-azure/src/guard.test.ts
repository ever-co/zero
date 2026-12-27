/**
 * @ever-zero/deploy-azure — tests over the deploy-time incompatibility GUARDS (src/guard.ts, NFR-008).
 *
 * The guards MUST fail loudly, never silently: a disallowed Nitro preset, an unknown/ambiguous deploy
 * target, and a non-azure native-binary check each surface a clear, attributable `DeployGuardError`
 * that NAMES this target + the available cloud targets — and the ALLOWED paths return without throwing.
 * These are pure, dependency-free functions, so the test drives them directly (no fakes needed).
 */

import { describe, expect, it } from "vitest";

import {
  AZURE_TARGET,
  CLOUD_TARGETS,
  DeployGuardError,
  assertPresetAllowed,
  assertNativeBinaryServable,
  assertKnownTarget,
  azureGuards,
} from "./guard.js";

describe("guard — assertPresetAllowed (NFR-008)", () => {
  it("rejects the edge-only deno-deploy preset on the azure container target, naming the alternatives", () => {
    expect(() => assertPresetAllowed(AZURE_TARGET, "deno-deploy")).toThrow(DeployGuardError);
    try {
      assertPresetAllowed(AZURE_TARGET, "deno-deploy");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(DeployGuardError);
      expect((err as Error).name).toBe("DeployGuardError");
      expect((err as Error).message).toMatch(/deno-deploy/);
      expect((err as Error).message).toContain("'node-server'/'bun'/'deno-server'");
      expect((err as Error).message).toContain("azure");
    }
  });

  it("allows the long-running-server presets without throwing", () => {
    expect(() => assertPresetAllowed(AZURE_TARGET, "node-server")).not.toThrow();
    expect(() => assertPresetAllowed(AZURE_TARGET, "bun")).not.toThrow();
    expect(() => assertPresetAllowed(AZURE_TARGET, "deno-server")).not.toThrow();
  });

  it("only governs the azure target — a deno-deploy preset under a different target is a no-op here", () => {
    expect(() => assertPresetAllowed("aws", "deno-deploy")).not.toThrow();
  });
});

describe("guard — assertNativeBinaryServable (NFR-008)", () => {
  it("is a no-op for the azure target (full Node in a container — no edge WASM-fallback constraint)", () => {
    expect(() => assertNativeBinaryServable(AZURE_TARGET, "sharp")).not.toThrow();
  });

  it("throws a typed, attributable error for a non-azure target", () => {
    expect(() => assertNativeBinaryServable("cloudflare", "sharp")).toThrow(DeployGuardError);
    try {
      assertNativeBinaryServable("cloudflare", "sharp");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as Error).message).toMatch(/'cloudflare' is not the azure target/);
      expect((err as Error).message).toMatch(/assertNativeBinaryServable/);
    }
  });
});

describe("guard — assertKnownTarget (NFR-008)", () => {
  it("accepts the served azure token", () => {
    expect(() => assertKnownTarget(AZURE_TARGET)).not.toThrow();
  });

  it("rejects an unknown/ambiguous target, naming this package's token + every cloud target", () => {
    expect(() => assertKnownTarget("gcp")).toThrow(DeployGuardError);
    try {
      assertKnownTarget("gcp");
      expect.unreachable("should have thrown");
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).toMatch(/Unknown or ambiguous deploy target 'gcp'/);
      expect(msg).toContain("@ever-zero/deploy-azure");
      expect(msg).toContain(AZURE_TARGET);
      for (const t of CLOUD_TARGETS) expect(msg).toContain(t);
    }
  });

  it("rejects the empty-string target too (still loud, never silent)", () => {
    expect(() => assertKnownTarget("")).toThrow(/Unknown or ambiguous deploy target ''/);
  });
});

describe("guard — DeployGuards object surface (contract parity)", () => {
  it("azureGuards exposes the two contract methods wired to the same functions", () => {
    expect(typeof azureGuards.assertPresetAllowed).toBe("function");
    expect(typeof azureGuards.assertNativeBinaryServable).toBe("function");
    expect(() => azureGuards.assertPresetAllowed(AZURE_TARGET, "deno-deploy")).toThrow(
      DeployGuardError,
    );
    expect(() => azureGuards.assertNativeBinaryServable(AZURE_TARGET, "sharp")).not.toThrow();
  });

  it("DeployGuardError is a typed, named Error subclass", () => {
    const err = new DeployGuardError("boom");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("DeployGuardError");
    expect(err.message).toBe("boom");
  });
});
