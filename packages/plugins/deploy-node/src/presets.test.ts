/**
 * @ever-zero/deploy-node — preset tests.
 *
 * Asserts Bun and Deno are reachable as Nitro PRESETS from THIS package — proving no
 * `deploy-bun` / `deploy-deno` package is required (FR-007, §72.6, Appendix L.5).
 */

import { describe, expect, it } from "vitest";

import { buildNitroConfig } from "./target.js";
import { NODE_PRESETS } from "./guard.js";
import type { DeployPreset } from "./deploy-target.js";

describe("Nitro presets reachable from deploy-node (FR-007)", () => {
  it("covers node-server, bun, deno-server, deno-deploy with no separate package", () => {
    expect([...NODE_PRESETS].sort()).toEqual(
      (["bun", "deno-deploy", "deno-server", "node-server"] satisfies DeployPreset[]).sort(),
    );
  });

  it("emits the right preset string for each variant", () => {
    expect(buildNitroConfig("node-server").preset).toBe("node-server");
    expect(buildNitroConfig("bun").preset).toBe("bun");
    expect(buildNitroConfig("deno-server").preset).toBe("deno-server");
    expect(buildNitroConfig("deno-deploy").preset).toBe("deno-deploy");
  });

  it("honors a custom output dir in the emitted config", () => {
    const cfg = buildNitroConfig("node-server", "dist/server");
    expect(cfg.output?.dir).toBe("dist/server");
    expect(cfg.output?.publicDir).toBe("dist/server/public");
  });
});
