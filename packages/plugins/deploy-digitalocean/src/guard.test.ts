/**
 * @ever-zero/deploy-digitalocean — tests over the deploy-time incompatibility GUARDS (src/guard.ts, NFR-008).
 *
 * The guards MUST fail loudly, never silently. DigitalOcean runs the standalone Nitro `node-server`
 * bundle inside a CONTAINER, so its guard surface differs subtly from the other clouds:
 *   - `assertPresetAllowed` rejects ONLY the edge-only `deno-deploy` preset on the digitalocean target;
 *   - `assertNativeBinaryServable` is target-SCOPED and throws for ANY non-digitalocean token (it is a
 *     no-op only for the digitalocean container path — there is no Workers/edge WASM-fallback constraint);
 *   - `assertKnownTarget` rejects an unknown/ambiguous token, naming this package's token + the cloud set.
 * These are pure, dependency-free functions, so the test drives them directly (no fakes needed).
 *
 * This pins the uncovered throw branches (guard.ts 40-46 + 51-55) + the allowed paths.
 */

import { describe, expect, it } from "vitest";

import {
  DIGITALOCEAN_TARGET,
  CLOUD_TARGETS,
  DeployGuardError,
  assertPresetAllowed,
  assertNativeBinaryServable,
  assertKnownTarget,
  digitalOceanGuards,
} from "./guard.js";

describe("guard — assertPresetAllowed (NFR-008)", () => {
  it("rejects the edge-only deno-deploy preset on the digitalocean container target, naming the alternatives", () => {
    expect(() => assertPresetAllowed(DIGITALOCEAN_TARGET, "deno-deploy")).toThrow(DeployGuardError);
    try {
      assertPresetAllowed(DIGITALOCEAN_TARGET, "deno-deploy");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(DeployGuardError);
      expect((err as Error).name).toBe("DeployGuardError");
      expect((err as Error).message).toMatch(/deno-deploy/);
      expect((err as Error).message).toContain("'node-server'/'bun'/'deno-server'");
      expect((err as Error).message).toContain("digitalocean");
    }
  });

  it("allows the long-running-server presets without throwing", () => {
    expect(() => assertPresetAllowed(DIGITALOCEAN_TARGET, "node-server")).not.toThrow();
    expect(() => assertPresetAllowed(DIGITALOCEAN_TARGET, "bun")).not.toThrow();
    expect(() => assertPresetAllowed(DIGITALOCEAN_TARGET, "deno-server")).not.toThrow();
  });

  it("only governs the digitalocean target — a deno-deploy preset under a different target is a no-op here", () => {
    // The preset guard is target-scoped; a non-digitalocean target is out of this plugin's remit.
    expect(() => assertPresetAllowed("aws", "deno-deploy")).not.toThrow();
  });
});

describe("guard — assertNativeBinaryServable (NFR-008)", () => {
  it("is a no-op for the digitalocean target (full Node in a container — no edge WASM-fallback constraint)", () => {
    expect(() => assertNativeBinaryServable(DIGITALOCEAN_TARGET, "sharp")).not.toThrow();
  });

  it("throws a typed, attributable error for a non-digitalocean target (guard 40-46)", () => {
    expect(() => assertNativeBinaryServable("cloudflare", "sharp")).toThrow(DeployGuardError);
    try {
      assertNativeBinaryServable("cloudflare", "sharp");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(DeployGuardError);
      expect((err as Error).message).toMatch(/'cloudflare' is not the digitalocean target/);
      expect((err as Error).message).toMatch(/assertNativeBinaryServable/);
      expect((err as Error).message).toMatch(/governs the digitalocean deploy path/);
    }
  });

  it("also throws for the empty-string target (still loud, never silent)", () => {
    expect(() => assertNativeBinaryServable("", "sharp")).toThrow(DeployGuardError);
  });
});

describe("guard — assertKnownTarget (NFR-008)", () => {
  it("accepts the served digitalocean token", () => {
    expect(() => assertKnownTarget(DIGITALOCEAN_TARGET)).not.toThrow();
  });

  it("rejects an unknown/ambiguous target, naming this package's token + every cloud target (guard 51-55)", () => {
    expect(() => assertKnownTarget("gcp")).toThrow(DeployGuardError);
    try {
      assertKnownTarget("gcp");
      expect.unreachable("should have thrown");
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).toMatch(/Unknown or ambiguous deploy target 'gcp'/);
      expect(msg).toContain("@ever-zero/deploy-digitalocean");
      expect(msg).toContain(DIGITALOCEAN_TARGET);
      for (const t of CLOUD_TARGETS) expect(msg).toContain(t);
    }
  });

  it("rejects the empty-string target too (still loud, never silent)", () => {
    expect(() => assertKnownTarget("")).toThrow(/Unknown or ambiguous deploy target ''/);
  });
});

describe("guard — DeployGuards object surface (contract parity)", () => {
  it("digitalOceanGuards exposes the two contract methods wired to the same functions", () => {
    expect(typeof digitalOceanGuards.assertPresetAllowed).toBe("function");
    expect(typeof digitalOceanGuards.assertNativeBinaryServable).toBe("function");
    // Behaves identically through the object form.
    expect(() => digitalOceanGuards.assertPresetAllowed(DIGITALOCEAN_TARGET, "deno-deploy")).toThrow(
      DeployGuardError,
    );
    expect(() => digitalOceanGuards.assertNativeBinaryServable(DIGITALOCEAN_TARGET, "sharp")).not.toThrow();
    // The object form also propagates the non-target throw.
    expect(() => digitalOceanGuards.assertNativeBinaryServable("azure", "sharp")).toThrow(
      DeployGuardError,
    );
  });

  it("DeployGuardError is a typed, named Error subclass", () => {
    const err = new DeployGuardError("boom");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("DeployGuardError");
    expect(err.message).toBe("boom");
  });
});
