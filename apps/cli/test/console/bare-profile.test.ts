/**
 * Bare `0 --profile <name>` threads the named overlay into the console's context (§006/FR-028, CR-4).
 *
 * The bare-`0` path parses no oclif command, so before CR-4 a `--profile` token on bare argv was
 * dropped and the console always rendered against the UNOVERLAID ever.yml. These tests prove the real
 * fix end to end, creds-free:
 *   - `parseBareArgs` lifts `--profile <name>` AND `--profile=<name>` out of bare argv (and ignores a
 *     dangling/empty flag) — the tiny explicit parse the bare path owns;
 *   - the parsed name, threaded into `makeContext({ profile })`, resolves the named DECLARATIVE overlay
 *     on top of ever.yml (`resolveWithProfile`): `ctx.profile.name` is the selection and the overlay
 *     value WINS in `ctx.config` — the exact config the console renders against.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { parseBareArgs } from "../../src/bare.js";
import { makeContext } from "../../src/kernel-bridge.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

const STAGING = [
  "agent: ever-provider-local",
  "environments:",
  "  preview:",
  "    model: ever-provider-local",
  "",
].join("\n");

describe("parseBareArgs — bare-`0` --profile parse (CR-4, FR-028)", () => {
  it("lifts `--profile <name>` (space form)", () => {
    expect(parseBareArgs(["--profile", "staging"])).toEqual({ profile: "staging" });
  });

  it("lifts `--profile=<name>` (equals form)", () => {
    expect(parseBareArgs(["--profile=prod"])).toEqual({ profile: "prod" });
  });

  it("finds the flag among other residual tokens", () => {
    expect(parseBareArgs(["foo", "--profile", "staging", "bar"])).toEqual({ profile: "staging" });
  });

  it("ignores a dangling `--profile` with no value (no crash, no overlay)", () => {
    expect(parseBareArgs(["--profile"])).toEqual({});
    expect(parseBareArgs(["--profile", "--other"])).toEqual({});
    expect(parseBareArgs(["--profile="])).toEqual({});
  });

  it("returns no profile when the flag is absent", () => {
    expect(parseBareArgs([])).toEqual({});
    expect(parseBareArgs(["something", "else"])).toEqual({});
  });
});

describe("bare `0 --profile staging` → makeContext applies the overlay (CR-4, FR-028)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    // An ever repo whose BASE agent differs from the overlay, so the overlay winning is observable.
    await makeEverRepo(dir, "agent: ever-provider-hosted\n");
    await fs.mkdir(path.join(dir, ".ever", "profiles"), { recursive: true });
    await fs.writeFile(path.join(dir, ".ever", "profiles", "staging.yml"), STAGING, "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("the parsed profile, threaded into makeContext, resolves ctx.profile + the overlaid config", async () => {
    // The exact chain `runBare` performs: parse bare argv → makeContext({ cwd, profile }).
    const { profile } = parseBareArgs(["--profile", "staging"]);
    expect(profile).toBe("staging");

    const ctx = await makeContext({ cwd: dir, ...(profile !== undefined ? { profile } : {}) });
    // The named overlay was selected + applied (resolveWithProfile) — the console renders against this.
    expect(ctx.profile).not.toBeNull();
    expect(ctx.profile!.name).toBe("staging");
    // The overlay's agent WON over the base ever.yml (`ever-provider-hosted` → `ever-provider-local`).
    expect(ctx.config["agent"]).toBe("ever-provider-local");
  });

  it("without --profile, no overlay is applied (base config unchanged) — additive", async () => {
    const { profile } = parseBareArgs([]);
    const ctx = await makeContext({ cwd: dir, ...(profile !== undefined ? { profile } : {}) });
    expect(ctx.profile).toBeNull();
    expect(ctx.config["agent"]).toBe("ever-provider-hosted"); // the base, no overlay.
  });
});
