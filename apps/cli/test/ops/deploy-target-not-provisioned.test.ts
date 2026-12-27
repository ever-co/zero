/**
 * The deploy-family verbs (deploy/promote/rollback/logs/inspect/domains, plus alias + repointStatus)
 * fail with the TYPED {@link DeployTargetNotProvisionedError} when NO `DeployTargetOps` is resolved —
 * never a bare `Error`, never a silent no-op (re-audit #8). This mirrors the codebase's typed
 * `*NotProvisionedError` convention (e.g. `SandboxNotProvisionedError`).
 *
 * "Not provisioned" = no target injected AND no `resolved` runtime whose registry resolves the
 * `DeployTargetOpsRef` provider — i.e. the resolver falls through to the typed throw.
 */

import { describe, expect, it } from "vitest";
import {
  DeployOps,
  DeployTargetNotProvisionedError,
  renderForDeploy,
} from "../../src/ops/deploy-ops.js";

/** A DeployOps with NO target and NO resolved runtime → every deploy-family verb is un-provisioned. */
function unprovisionedOps(): DeployOps {
  return new DeployOps({ cwd: ".", resolved: null });
}

describe("DeployTargetNotProvisionedError — typed deploy-family failure (re-audit #8)", () => {
  it("is an Error subclass carrying a stable discriminant code + name + actionable message", () => {
    const err = new DeployTargetNotProvisionedError();
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(DeployTargetNotProvisionedError);
    expect(err.code).toBe("deploy-target-not-provisioned");
    expect(err.name).toBe("DeployTargetNotProvisionedError");
    // The actionable remediation is preserved from the previous bare Error.
    expect(err.message).toMatch(/0 add <deploy-target>/);
    expect(err.message).toMatch(/0 link/);
    // instanceof survives across the prototype-restored boundary (transpiled-class safety).
    try {
      throw new DeployTargetNotProvisionedError();
    } catch (caught) {
      expect(caught).toBeInstanceOf(DeployTargetNotProvisionedError);
    }
  });

  it("deploy(...) throws the typed error when no target is provisioned", async () => {
    const ops = unprovisionedOps();
    const render = await renderForDeploy(".", "preview");
    await expect(ops.deploy(render, { prod: false })).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
  });

  it("promote(id) throws the typed error when no target is provisioned (before any render guard)", async () => {
    await expect(unprovisionedOps().promote("rndr_001")).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
  });

  it("rollback(id) throws the typed error when no target is provisioned", async () => {
    await expect(unprovisionedOps().rollback("rndr_001")).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
  });

  it("bare rollback() throws the typed error when no target is provisioned", async () => {
    await expect(unprovisionedOps().rollback()).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
  });

  it("logs(...) throws the typed error when no target is provisioned", () => {
    // logs() resolves the target eagerly (synchronously) before returning the async iterable.
    expect(() => unprovisionedOps().logs({ follow: false })).toThrow(
      DeployTargetNotProvisionedError,
    );
  });

  it("inspect(id) throws the typed error when no target is provisioned", async () => {
    await expect(unprovisionedOps().inspect("rndr_001", { logs: false })).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
  });

  it("domains(action) throws the typed error when no target is provisioned", async () => {
    await expect(unprovisionedOps().domains("ls")).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
  });

  it("alias(...) + repointStatus() also throw the typed error (the same resolveTarget path)", async () => {
    await expect(unprovisionedOps().alias("rndr_001", "example.com")).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
    await expect(unprovisionedOps().repointStatus()).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
  });
});
