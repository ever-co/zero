/**
 * @ever-zero/deploy-container — tests over the PACKAGE BARREL (src/index.ts), pricing §5.1.
 *
 * `@ever-zero/deploy-container` is a LIBRARY (no `definePlugin` default, no `DeployTargetRef`): the cloud
 * targets import its shared bake helper through this barrel. These tests pin the barrel surface so a
 * future re-export rename / deletion is caught (consumers `deploy-aws`/`-azure`/`-digitalocean` rely
 * on these exact names) and assert the package `VERSION` marker is present (parity with sibling pkgs).
 *
 * Pure import-surface assertions — no Nitro build, instant.
 */

import { describe, expect, it } from "vitest";

import * as barrel from "./index.js";
import {
  bakeContainerContext,
  renderDockerfile,
  renderDockerignore,
  DEFAULT_BASE_IMAGE,
  DEFAULT_CONTAINER_PORT,
  VERSION,
} from "./index.js";

describe("@ever-zero/deploy-container barrel — the shared bake helper's public surface (§5.1)", () => {
  it("re-exports the bake helper + Dockerfile renderers the cloud targets import by name", () => {
    expect(typeof bakeContainerContext).toBe("function");
    expect(typeof renderDockerfile).toBe("function");
    expect(typeof renderDockerignore).toBe("function");
  });

  it("re-exports the deterministic default base image + container port constants", () => {
    expect(DEFAULT_BASE_IMAGE).toBe("node:26-slim");
    expect(DEFAULT_CONTAINER_PORT).toBe(3000);
  });

  it("the re-exported renderers behave identically to the underlying ./bake implementation", () => {
    // The barrel must forward the REAL functions, not stubs: a render through the barrel produces a
    // genuine Dockerfile referencing the baked node-server entry.
    const dockerfile = renderDockerfile({ baseImage: DEFAULT_BASE_IMAGE, port: DEFAULT_CONTAINER_PORT });
    expect(dockerfile).toContain(`FROM ${DEFAULT_BASE_IMAGE}`);
    expect(dockerfile).toContain('CMD ["node", "server/index.mjs"]');
    const ignore = renderDockerignore();
    expect(ignore).toContain("node_modules");
  });

  it("exposes a VERSION marker string (parity with sibling @ever-zero/* packages)", () => {
    expect(typeof VERSION).toBe("string");
    expect(VERSION).toBe("0.0.0");
  });

  it("does NOT expose a definePlugin default export — it is a library, not a DeployTarget plugin", () => {
    // The barrel intentionally has no default export (no plugin / no DeployTargetRef provider).
    expect((barrel as Record<string, unknown>).default).toBeUndefined();
  });
});
