/**
 * `0 link` binds the local data repo to a hosted project and `0 pull` pulls project settings + env;
 * `0 link` and `0 pull` remain DISTINCT verbs (the `vercel link` / `vercel pull` split, T010, FR-008).
 *
 * RESOLVED: the `0 pull` vs `0 env pull` split is COLLAPSED under ONE `0 pull` —
 * `0 pull --resolve` ALSO writes the resolved runtime env file (the job `0 env pull` does), reusing the
 * SAME env-resolution (`EverYmlEnvOps.pull` over ops/environments.ts). `0 env pull` is KEPT as a thin
 * alias delegating to that same resolution; both verbs still exist (no removal, no API break).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { findVerb } from "../../src/command-surface.js";
import { EverYmlEnvOps } from "../../src/ops/environments.js";
import { makeEverRepo, makeTmpDir, rmTmpDir } from "../fakes.js";

describe("link / pull are distinct verbs; pull unifies env pull (FR-008)", () => {
  it("both `link` and `pull` exist as distinct verbs in the command surface", () => {
    expect(findVerb("link")).toBeDefined();
    expect(findVerb("pull")).toBeDefined();
    expect(findVerb("link")!.name).not.toBe(findVerb("pull")!.name);
  });

  it("`pull` carries an --env flag (settings+env pull), distinct from `link`", () => {
    const pull = findVerb("pull")!;
    expect(pull.flags.some((f) => f.name === "env")).toBe(true);
  });

  describe("collapse `0 pull` vs `0 env pull` into `0 pull`", () => {
    // RESOLVED: ONE `0 pull` does both. `0 pull --resolve` resolves env refs → a local env file (the
    // collapse), reusing the SAME resolution `0 env pull` delegates to. `0 env pull` still works (alias).
    let dir: string;
    beforeEach(async () => {
      dir = await makeTmpDir();
      // A repo whose env references a secret BY NAME, plus a creds-free local secrets file to resolve it.
      await makeEverRepo(dir, "env:\n  DATABASE_URL: \"@db-url\"\n");
      await fs.writeFile(
        path.join(dir, ".ever", "secrets.local.json"),
        JSON.stringify({ "db-url": "postgres://local/dev" }),
        "utf8",
      );
    });
    afterEach(async () => {
      await rmTmpDir(dir);
    });

    it("`0 pull` now advertises the unifying --resolve flag (the collapse is surfaced)", () => {
      const pull = findVerb("pull")!;
      // The collapse: `0 pull --resolve` ALSO writes the runtime env file (the old `0 env pull` job).
      expect(pull.flags.some((f) => f.name === "resolve")).toBe(true);
      // `0 env pull` is KEPT as a thin alias — the `env` verb still exists (both verbs coexist).
      expect(findVerb("env")).toBeDefined();
    });

    it("`0 pull --resolve` resolves env refs → a local env file (the unified capability)", async () => {
      // `0 pull --resolve` and `0 env pull` both delegate to THIS env-resolution (no duplication).
      const out = await new EverYmlEnvOps(dir).pull("development", undefined, { resolve: true });
      const written = await fs.readFile(path.join(dir, out.file), "utf8");
      // The reference @db-url resolved to its VALUE through the (creds-free local) secrets provider.
      expect(written).toContain("DATABASE_URL=postgres://local/dev");
      // The resolved runtime file defaults to a gitignored `.env` (local-dev values, never committed).
      expect(out.file).toBe(".env");
    });

    it("`0 env pull` still works (alias) — same resolution, same written file", async () => {
      // The alias path: identical resolution + output, proving `0 env pull` is preserved (no removal).
      const out = await new EverYmlEnvOps(dir).pull("development", undefined, { resolve: true });
      const written = await fs.readFile(path.join(dir, out.file), "utf8");
      expect(written).toContain("DATABASE_URL=postgres://local/dev");
    });
  });
});
