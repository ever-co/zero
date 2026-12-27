/**
 * console/profiles/resolve — the branches the existing `profiles` / `primitive-helpers` suites do NOT
 * reach (T040, FR-021, NFR-006):
 *   - `assertSecretsByName` recursing through an ARRAY overlay (`overlay[i]` path), surfacing the
 *     leaked-secret path inside the array;
 *   - `loadProfile` falling back to USER scope (`~/.ever/profiles/<name>.yml`) when the project scope
 *     does not define the profile, and STILL asserting secrets-by-name on the user overlay;
 *   - `loadProfile` returning null when NEITHER scope defines it.
 *
 * The user-scope fallback is exercised by pointing `os.homedir()` at a tmp dir via the HOME/USERPROFILE
 * env vars `os.homedir()` reads (no real HOME touched). All creds-free; no network.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { assertSecretsByName, loadProfile } from "../../src/console/profiles/resolve.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

describe("assertSecretsByName — array recursion branch (pure)", () => {
  it("recurses into ARRAY elements and names the offending index", () => {
    // The array branch (overlay.forEach) — a leaked secret nested in a list is caught with its [i] path.
    expect(() => assertSecretsByName({ tokens: ["@ok", "z".repeat(60)] })).toThrow(/\.tokens\[1\]/);
  });

  it("a clean array (only @name references / short values) passes", () => {
    expect(() => assertSecretsByName({ tokens: ["@a", "@b", "short value"] })).not.toThrow();
  });
});

describe("loadProfile — USER-scope fallback (~/.ever) + no-match (FR-021, NFR-006)", () => {
  let projectRoot: string;
  let home: string;
  let savedHome: string | undefined;
  let savedUserProfile: string | undefined;

  beforeEach(async () => {
    projectRoot = await makeTmpDir("ever-proj-");
    home = await makeTmpDir("ever-home-");
    // Point os.homedir() at the tmp HOME via the env vars it reads (USERPROFILE on Windows, HOME on
    // POSIX) so the user-scope read hits our fixture — the real home is never touched.
    savedHome = process.env["HOME"];
    savedUserProfile = process.env["USERPROFILE"];
    process.env["HOME"] = home;
    process.env["USERPROFILE"] = home;
  });
  afterEach(async () => {
    if (savedHome === undefined) delete process.env["HOME"];
    else process.env["HOME"] = savedHome;
    if (savedUserProfile === undefined) delete process.env["USERPROFILE"];
    else process.env["USERPROFILE"] = savedUserProfile;
    await rmTmpDir(projectRoot);
    await rmTmpDir(home);
  });

  it("falls back to ~/.ever/profiles/<name>.yml when project scope does not define the profile", async () => {
    // No project profile; only a USER-scope one.
    await fs.mkdir(path.join(home, ".ever", "profiles"), { recursive: true });
    await fs.writeFile(
      path.join(home, ".ever", "profiles", "staging.yml"),
      "agent: ever-provider-local\nenv:\n  DATABASE_URL: \"@db-url-staging\"\n",
      "utf8",
    );

    const profile = await loadProfile(projectRoot, "staging");
    expect(profile).not.toBeNull();
    expect(profile!.scope).toBe("user");
    expect(profile!.overlay).toMatchObject({ agent: "ever-provider-local" });
  });

  it("project scope WINS over user scope when both define the profile", async () => {
    await fs.mkdir(path.join(projectRoot, ".ever", "profiles"), { recursive: true });
    await fs.mkdir(path.join(home, ".ever", "profiles"), { recursive: true });
    await fs.writeFile(path.join(projectRoot, ".ever", "profiles", "p.yml"), "agent: project-agent\n", "utf8");
    await fs.writeFile(path.join(home, ".ever", "profiles", "p.yml"), "agent: user-agent\n", "utf8");

    const profile = await loadProfile(projectRoot, "p");
    expect(profile!.scope).toBe("project");
    expect(profile!.overlay).toMatchObject({ agent: "project-agent" });
  });

  it("a leaked secret in the USER-scope overlay is still rejected (NFR-006 applies to both scopes)", async () => {
    await fs.mkdir(path.join(home, ".ever", "profiles"), { recursive: true });
    await fs.writeFile(
      path.join(home, ".ever", "profiles", "leak.yml"),
      `env:\n  TOKEN: ${"z".repeat(60)}\n`,
      "utf8",
    );
    await expect(loadProfile(projectRoot, "leak")).rejects.toThrow(/secret/i);
  });

  it("returns null when NEITHER project nor user scope defines the profile", async () => {
    const profile = await loadProfile(projectRoot, "absent");
    expect(profile).toBeNull();
  });
});
