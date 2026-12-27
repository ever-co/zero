/**
 * @ever-zero/deploy-kubernetes — tests over the deploy-time incompatibility GUARDS (src/guard.ts, NFR-008).
 *
 * The guards MUST fail loudly, never silently. Kubernetes runs the standalone Nitro `node-server`
 * bundle inside a CONTAINER (a Deployment behind an Ingress), so its guard surface mirrors the other
 * container clouds (deploy-aws/azure/digitalocean):
 *   - `assertPresetAllowed` rejects ONLY the edge-only `deno-deploy` preset on the kubernetes target;
 *   - `assertNativeBinaryServable` is target-SCOPED and throws for ANY non-kubernetes token (it is a
 *     no-op only for the kubernetes container path — full Node in a container has no edge constraint);
 *   - `assertKnownTarget` rejects an unknown/ambiguous token, naming this package's token + the cloud
 *     set (the cloud family + BYO-k8s).
 * These are pure, dependency-free functions, so the test drives them directly (no fakes needed).
 *
 * This pins the previously-uncovered throw branches (guard.ts 48-54 + 58-63) + the allowed paths.
 */

import { describe, expect, it } from "vitest";

import {
  KUBERNETES_TARGET,
  CLOUD_TARGETS,
  DeployGuardError,
  assertPresetAllowed,
  assertNativeBinaryServable,
  assertKnownTarget,
  kubernetesGuards,
} from "./guard.js";

describe("guard — assertPresetAllowed (NFR-008)", () => {
  it("rejects the edge-only deno-deploy preset on the kubernetes container target, naming the alternatives", () => {
    expect(() => assertPresetAllowed(KUBERNETES_TARGET, "deno-deploy")).toThrow(DeployGuardError);
    try {
      assertPresetAllowed(KUBERNETES_TARGET, "deno-deploy");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(DeployGuardError);
      expect((err as Error).name).toBe("DeployGuardError");
      expect((err as Error).message).toMatch(/deno-deploy/);
      expect((err as Error).message).toContain("'node-server'/'bun'/'deno-server'");
      expect((err as Error).message).toContain("kubernetes");
      expect((err as Error).message).toMatch(/NFR-008/);
    }
  });

  it("allows the long-running-server presets without throwing", () => {
    expect(() => assertPresetAllowed(KUBERNETES_TARGET, "node-server")).not.toThrow();
    expect(() => assertPresetAllowed(KUBERNETES_TARGET, "bun")).not.toThrow();
    expect(() => assertPresetAllowed(KUBERNETES_TARGET, "deno-server")).not.toThrow();
  });

  it("only governs the kubernetes target — a deno-deploy preset under a different target is a no-op here", () => {
    // The preset guard is target-scoped; a non-kubernetes target is out of this plugin's remit.
    expect(() => assertPresetAllowed("aws", "deno-deploy")).not.toThrow();
  });
});

describe("guard — assertNativeBinaryServable (NFR-008, guard.ts 48-54)", () => {
  it("is a no-op for the kubernetes target (full Node in a container — no edge WASM-fallback constraint)", () => {
    expect(() => assertNativeBinaryServable(KUBERNETES_TARGET, "sharp")).not.toThrow();
  });

  it("throws a typed, attributable error for a non-kubernetes target", () => {
    expect(() => assertNativeBinaryServable("cloudflare", "sharp")).toThrow(DeployGuardError);
    try {
      assertNativeBinaryServable("cloudflare", "sharp");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(DeployGuardError);
      expect((err as Error).name).toBe("DeployGuardError");
      expect((err as Error).message).toMatch(/'cloudflare' is not the kubernetes target/);
      expect((err as Error).message).toMatch(/assertNativeBinaryServable/);
      expect((err as Error).message).toMatch(/governs the kubernetes deploy path/);
    }
  });

  it("also throws for the empty-string target (still loud, never silent)", () => {
    expect(() => assertNativeBinaryServable("", "sharp")).toThrow(DeployGuardError);
  });
});

describe("guard — assertKnownTarget (NFR-008, guard.ts 58-63)", () => {
  it("accepts the served kubernetes token", () => {
    expect(() => assertKnownTarget(KUBERNETES_TARGET)).not.toThrow();
  });

  it("rejects an unknown/ambiguous target, naming this package's token + every cloud/k8s target", () => {
    expect(() => assertKnownTarget("gcp")).toThrow(DeployGuardError);
    try {
      assertKnownTarget("gcp");
      expect.unreachable("should have thrown");
    } catch (err) {
      const msg = (err as Error).message;
      expect((err as Error).name).toBe("DeployGuardError");
      expect(msg).toMatch(/Unknown or ambiguous deploy target 'gcp'/);
      expect(msg).toContain("@ever-zero/deploy-kubernetes");
      expect(msg).toContain(KUBERNETES_TARGET);
      for (const t of CLOUD_TARGETS) expect(msg).toContain(t);
    }
  });

  it("rejects the empty-string target too (still loud, never silent)", () => {
    expect(() => assertKnownTarget("")).toThrow(/Unknown or ambiguous deploy target ''/);
  });
});

describe("guard — CLOUD_TARGETS + DeployGuards object surface (contract parity)", () => {
  it("CLOUD_TARGETS names the cloud family plus BYO-k8s (the alternatives surfaced on a mismatch)", () => {
    expect([...CLOUD_TARGETS]).toEqual(["aws", "azure", "digitalocean", "kubernetes"]);
  });

  it("kubernetesGuards exposes the two contract methods wired to the same functions", () => {
    expect(typeof kubernetesGuards.assertPresetAllowed).toBe("function");
    expect(typeof kubernetesGuards.assertNativeBinaryServable).toBe("function");
    // Behaves identically through the object form.
    expect(() => kubernetesGuards.assertPresetAllowed(KUBERNETES_TARGET, "deno-deploy")).toThrow(
      DeployGuardError,
    );
    expect(() => kubernetesGuards.assertNativeBinaryServable(KUBERNETES_TARGET, "sharp")).not.toThrow();
    // The object form also propagates the non-target throw.
    expect(() => kubernetesGuards.assertNativeBinaryServable("azure", "sharp")).toThrow(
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
