/**
 * @ever-zero/deploy-aws — tests over the deploy-time incompatibility GUARDS (src/guard.ts, NFR-008).
 *
 * The guards MUST fail loudly, never silently: a disallowed Nitro preset, an unknown/ambiguous deploy
 * target, and a non-aws native-binary check each surface a clear, attributable `DeployGuardError` that
 * NAMES this target + the available cloud targets — and the ALLOWED paths return without throwing.
 * These are pure, dependency-free functions, so the test drives them directly (no fakes needed).
 */

import { describe, expect, it } from "vitest";

import {
  AWS_TARGET,
  CLOUD_TARGETS,
  DeployGuardError,
  assertPresetAllowed,
  assertNativeBinaryServable,
  assertKnownTarget,
  awsGuards,
} from "./guard.js";

describe("guard — assertPresetAllowed (NFR-008)", () => {
  it("rejects the edge-only deno-deploy preset on the aws container target, naming the alternatives", () => {
    expect(() => assertPresetAllowed(AWS_TARGET, "deno-deploy")).toThrow(DeployGuardError);
    try {
      assertPresetAllowed(AWS_TARGET, "deno-deploy");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(DeployGuardError);
      expect((err as Error).name).toBe("DeployGuardError");
      expect((err as Error).message).toMatch(/deno-deploy/);
      expect((err as Error).message).toContain("'node-server'/'bun'/'deno-server'");
      expect((err as Error).message).toContain("aws");
    }
  });

  it("allows the long-running-server presets without throwing", () => {
    expect(() => assertPresetAllowed(AWS_TARGET, "node-server")).not.toThrow();
    expect(() => assertPresetAllowed(AWS_TARGET, "bun")).not.toThrow();
    expect(() => assertPresetAllowed(AWS_TARGET, "deno-server")).not.toThrow();
  });

  it("only governs the aws target — a deno-deploy preset under a different target is a no-op here", () => {
    // The guard is target-scoped; a non-aws target is out of this plugin's remit, so no throw.
    expect(() => assertPresetAllowed("azure", "deno-deploy")).not.toThrow();
  });
});

describe("guard — assertNativeBinaryServable (NFR-008)", () => {
  it("is a no-op for the aws target (full Node in a container — no edge WASM-fallback constraint)", () => {
    expect(() => assertNativeBinaryServable(AWS_TARGET, "sharp")).not.toThrow();
  });

  it("throws a typed, attributable error for a non-aws target", () => {
    expect(() => assertNativeBinaryServable("cloudflare", "sharp")).toThrow(DeployGuardError);
    try {
      assertNativeBinaryServable("cloudflare", "sharp");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as Error).message).toMatch(/'cloudflare' is not the aws target/);
      expect((err as Error).message).toMatch(/assertNativeBinaryServable/);
    }
  });
});

describe("guard — assertKnownTarget (NFR-008)", () => {
  it("accepts the served aws token", () => {
    expect(() => assertKnownTarget(AWS_TARGET)).not.toThrow();
  });

  it("rejects an unknown/ambiguous target, naming this package's token + every cloud target", () => {
    expect(() => assertKnownTarget("gcp")).toThrow(DeployGuardError);
    try {
      assertKnownTarget("gcp");
      expect.unreachable("should have thrown");
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).toMatch(/Unknown or ambiguous deploy target 'gcp'/);
      expect(msg).toContain("@ever-zero/deploy-aws");
      expect(msg).toContain(AWS_TARGET);
      for (const t of CLOUD_TARGETS) expect(msg).toContain(t);
    }
  });

  it("rejects the empty-string target too (still loud, never silent)", () => {
    expect(() => assertKnownTarget("")).toThrow(/Unknown or ambiguous deploy target ''/);
  });
});

describe("guard — DeployGuards object surface (contract parity)", () => {
  it("awsGuards exposes the two contract methods wired to the same functions", () => {
    expect(typeof awsGuards.assertPresetAllowed).toBe("function");
    expect(typeof awsGuards.assertNativeBinaryServable).toBe("function");
    // Behaves identically through the object form.
    expect(() => awsGuards.assertPresetAllowed(AWS_TARGET, "deno-deploy")).toThrow(DeployGuardError);
    expect(() => awsGuards.assertNativeBinaryServable(AWS_TARGET, "sharp")).not.toThrow();
  });

  it("DeployGuardError is a typed, named Error subclass", () => {
    const err = new DeployGuardError("boom");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("DeployGuardError");
    expect(err.message).toBe("boom");
  });
});
