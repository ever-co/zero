/**
 * `0 domains <ls|add|rm>` manages custom domains and `0 alias <deployment> <domain>` attaches/moves
 * a URL onto a deployment, both delegating to DeployTargetOps (T012, FR-011).
 */

import { describe, expect, it, vi } from "vitest";
import { DeployOps } from "../../src/ops/deploy-ops.js";
import { makeFakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";

describe("domains/alias (FR-011)", () => {
  it("domains delegates to DeployTargetOps.domains", async () => {
    const target = makeFakeDeployTarget();
    const spy = vi.spyOn(target, "domains");
    const ops = new DeployOps({ cwd: ".", target });
    const domains = await ops.domains("ls");
    expect(spy).toHaveBeenCalledWith("ls", undefined);
    expect(domains).toContain("example.com");
  });

  it("alias delegates to DeployTargetOps.alias", async () => {
    const target = makeFakeDeployTarget();
    const spy = vi.spyOn(target, "alias");
    const ops = new DeployOps({ cwd: ".", target });
    await ops.alias("rndr_001", "example.com");
    expect(spy).toHaveBeenCalledWith("rndr_001", "example.com");
  });
});
