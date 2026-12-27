/**
 * `--profile <name>` applies a named DECLARATIVE overlay on top of ever.yml; project (.ever/) scope
 * overrides user (~/.ever/) scope; secrets stay BY NAME, never inlined (T018, FR-021, NFR-006).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { loadProfile, applyProfile, resolveWithProfile } from "../../src/console/profiles/resolve.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";
import type { EverYml } from "../../src/ever-yml.js";

const STAGING = [
  "agent: ever-provider-local",
  "environments:",
  "  preview:",
  "    model: ever-provider-local",
  "    env:",
  "      DATABASE_URL: '@db-url-staging'",
  "",
].join("\n");

describe("named profiles (--profile) (FR-021, NFR-006)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await fs.mkdir(path.join(dir, ".ever", "profiles"), { recursive: true });
    await fs.writeFile(path.join(dir, ".ever", "profiles", "staging.yml"), STAGING, "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("loads a project-scope profile as a declarative overlay (secrets by name)", async () => {
    const profile = await loadProfile(dir, "staging");
    expect(profile).not.toBeNull();
    expect(profile!.scope).toBe("project");
    expect(profile!.overlay["agent"]).toBe("ever-provider-local");
  });

  it("applies the overlay on top of the base ever.yml (deep-merge)", async () => {
    const base: EverYml = { agent: "ever-provider-hosted", plugins: ["x"] };
    const { config, profile } = await resolveWithProfile(dir, base, "staging");
    expect(profile!.name).toBe("staging");
    expect(config["agent"]).toBe("ever-provider-local"); // overlay wins.
    expect(config.plugins).toEqual(["x"]); // base is preserved where the overlay is silent.
  });

  it("rejects an overlay that inlines a literal secret (NFR-006, Principle 9)", async () => {
    const leak = "agent: x\nsecret: " + "z".repeat(60) + "\n";
    await fs.writeFile(path.join(dir, ".ever", "profiles", "leak.yml"), leak, "utf8");
    await expect(loadProfile(dir, "leak")).rejects.toThrow(/secret/i);
  });

  it("returns the base unchanged when the named profile is absent", async () => {
    const base: EverYml = { agent: "a" };
    const { config, profile } = await resolveWithProfile(dir, base, "nope");
    expect(profile).toBeNull();
    expect(config).toEqual(base);
  });

  it("applyProfile is pure (does not mutate the base)", () => {
    const base: EverYml = { agent: "a" };
    applyProfile(base, { name: "p", scope: "project", overlay: { agent: "b" } });
    expect(base.agent).toBe("a");
  });
});
