/**
 * RELEASE-TOOLING coverage: the two root `scripts/` the Release workflow runs on push
 * to `main` — `assert-private.mjs` (the publish GUARD that refuses to release if any scoped
 * `@ever-zero/*` package is not `publishConfig.access === "restricted"`) and the pure publish-decision
 * helper behind `publish-bumped.mjs` (`scripts/lib/publish-plan.mjs` — which exact `name@version`
 * packages still need publishing vs are already on the registry).
 *
 * Why this matters: these scripts gate what gets published to npm. A regression in the private
 * guard could publish a package with the wrong access level; a regression in the publish decision could
 * either re-publish (and fail the whole run) or skip a bumped package. Neither was covered.
 *
 * Two strategies, both SAFE (never touch the real registry, never publish anything):
 *   1. `assert-private.mjs` — driven as a SUBPROCESS. It has no network/exec deps: it scans
 *      `<scriptDir>/../{packages,packages/plugins,apps}` for package.json and exits non-zero on an
 *      offender. We (a) run the REAL script against the REAL repo and assert it PASSES, and (b) copy
 *      the REAL script into temp FIXTURE workspaces (so its `import.meta.url` "../" resolves to the
 *      fixture root) to exercise the offender, private-skip, and unscoped-public branches + exit codes.
 *   2. `publish-bumped.mjs` — its only non-trivial logic (the skip-already-published decision) was
 *      extracted, behavior-identically, into the pure `planPublish` helper, which we unit-test with a
 *      fixture tree + an injected `isPublished` probe (no registry, no `pnpm publish`).
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

// @ts-expect-error — plain ESM helper (.mjs) imported for its runtime behavior; no .d.ts by design.
import { planPublish, DEFAULT_ROOTS, prereleaseTag } from "../../../scripts/lib/publish-plan.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)); // apps/e2e/test
const repoRoot = path.resolve(here, "..", "..", ".."); // monorepo root
const ASSERT_PRIVATE = path.join(repoRoot, "scripts", "assert-private.mjs");

const tmpDirs: string[] = [];
afterEach(async () => {
  for (const d of tmpDirs.splice(0)) {
    await fs.rm(d, { recursive: true, force: true }).catch(() => {});
  }
});

/** Build a throwaway fixture workspace `<tmp>/{scripts,packages,...}` and return its root. */
async function makeFixture(
  pkgs: Array<{ root: string; dir: string; json: Record<string, unknown> }>,
): Promise<string> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "ever-rel-"));
  tmpDirs.push(base);
  for (const { root, dir, json } of pkgs) {
    const pdir = path.join(base, root, dir);
    await fs.mkdir(pdir, { recursive: true });
    await fs.writeFile(path.join(pdir, "package.json"), JSON.stringify(json, null, 2), "utf8");
  }
  return base;
}

/** Copy the REAL assert-private.mjs into `<fixtureRoot>/scripts/` so its "../" is the fixture. */
async function plantAssertPrivate(fixtureRoot: string): Promise<string> {
  const dst = path.join(fixtureRoot, "scripts", "assert-private.mjs");
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.copyFile(ASSERT_PRIVATE, dst);
  return dst;
}

function runNode(script: string): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

describe("scripts/assert-private.mjs (publish private-guard)", () => {
  it("PASSES on the real workspace — every scoped @ever-zero/* package is restricted", () => {
    const { status, stdout } = runNode(ASSERT_PRIVATE);
    expect(status).toBe(0);
    expect(stdout).toMatch(/all \d+ scoped @ever-zero\/\* packages are private/);
    // The repo really does ship many scoped packages — the count must be a real, non-zero number.
    const m = stdout.match(/all (\d+) scoped/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThan(10);
  });

  it("FAILS (exit 1) when a scoped @ever-zero/* package is not access-restricted", async () => {
    const root = await makeFixture([
      {
        root: "packages",
        dir: "good",
        json: { name: "@ever-zero/good", version: "1.0.0", publishConfig: { access: "restricted" } },
      },
      {
        root: "packages/plugins",
        dir: "leaky",
        json: { name: "@ever-zero/leaky", version: "1.0.0", publishConfig: { access: "public" } },
      },
    ]);
    const planted = await plantAssertPrivate(root);
    const { status, stderr } = runNode(planted);
    expect(status).toBe(1);
    expect(stderr).toContain("@ever-zero/leaky");
    expect(stderr).toContain("publishConfig.access=public");
    // The compliant one must NOT be reported as an offender.
    expect(stderr).not.toContain("@ever-zero/good");
  });

  it("FAILS when a scoped package has NO publishConfig.access at all (undefined)", async () => {
    const root = await makeFixture([
      { root: "packages", dir: "bare", json: { name: "@ever-zero/bare", version: "1.0.0" } },
    ]);
    const planted = await plantAssertPrivate(root);
    const { status, stderr } = runNode(planted);
    expect(status).toBe(1);
    expect(stderr).toContain("@ever-zero/bare (publishConfig.access=undefined)");
  });

  it("SKIPS private:true packages and IGNORES unscoped (non-@ever-zero) packages", async () => {
    const root = await makeFixture([
      // private:true → never published → must be skipped even though it's a public @ever-zero pkg
      {
        root: "apps",
        dir: "e2e",
        json: { name: "@ever-zero/e2e", version: "0.0.0", private: true, publishConfig: { access: "public" } },
      },
      // unscoped → npm cannot make it private → allowed to be public, not checked
      { root: "apps", dir: "scaffolder", json: { name: "create-ever-zero", version: "1.0.0" } },
      // one compliant scoped pkg so the script reports a real checked count
      {
        root: "packages",
        dir: "ok",
        json: { name: "@ever-zero/ok", version: "1.0.0", publishConfig: { access: "restricted" } },
      },
    ]);
    const planted = await plantAssertPrivate(root);
    const { status, stdout } = runNode(planted);
    expect(status).toBe(0);
    // exactly ONE scoped pkg was actually checked (the @ever-zero/ok one)
    expect(stdout).toContain("all 1 scoped @ever-zero/* packages are private");
  });

  it("tolerates a malformed package.json (continues, does not crash)", async () => {
    const root = await makeFixture([
      {
        root: "packages",
        dir: "ok",
        json: { name: "@ever-zero/ok", version: "1.0.0", publishConfig: { access: "restricted" } },
      },
    ]);
    // plant a broken package.json next to the good one
    await fs.mkdir(path.join(root, "packages", "broken"), { recursive: true });
    await fs.writeFile(path.join(root, "packages", "broken", "package.json"), "{ not json", "utf8");
    const planted = await plantAssertPrivate(root);
    const { status, stdout } = runNode(planted);
    expect(status).toBe(0);
    expect(stdout).toContain("all 1 scoped @ever-zero/* packages are private");
  });

  // `@ever-zero/cli` 0.1.19 published with a runtime dependency on `@ever-zero/compliance-sec`, which was
  // `"private": true` and so never reached npm: every install of the CLI 404'd.
  it("FAILS when a published package depends at runtime on a private workspace package", async () => {
    const root = await makeFixture([
      {
        root: "apps",
        dir: "cli",
        json: {
          name: "@ever-zero/cli",
          version: "1.0.0",
          publishConfig: { access: "restricted" },
          dependencies: { "@ever-zero/never-published": "workspace:*" },
        },
      },
      {
        root: "packages",
        dir: "never-published",
        json: { name: "@ever-zero/never-published", version: "1.0.0", private: true },
      },
    ]);
    const planted = await plantAssertPrivate(root);
    const { status, stderr } = runNode(planted);
    expect(status).toBe(1);
    expect(stderr).toContain("@ever-zero/cli (apps/cli) dependencies → @ever-zero/never-published");
  });

  it("FAILS for an unscoped published package too, but ignores optional deps and optional peers", async () => {
    const root = await makeFixture([
      {
        root: "apps",
        dir: "scaffolder",
        json: { name: "create-ever-zero", version: "1.0.0", dependencies: { "@ever-zero/never-published": "workspace:*" } },
      },
      {
        root: "packages",
        dir: "ok",
        json: {
          name: "@ever-zero/ok",
          version: "1.0.0",
          publishConfig: { access: "restricted" },
          optionalDependencies: { "@ever-zero/never-published": "workspace:*" },
          peerDependencies: { "@ever-zero/never-published": "workspace:*" },
          peerDependenciesMeta: { "@ever-zero/never-published": { optional: true } },
        },
      },
      {
        root: "examples",
        dir: "never-published",
        json: { name: "@ever-zero/never-published", version: "1.0.0", private: true },
      },
    ]);
    const planted = await plantAssertPrivate(root);
    const { status, stderr } = runNode(planted);
    expect(status).toBe(1);
    expect(stderr).toContain("create-ever-zero (apps/scaffolder) dependencies → @ever-zero/never-published");
    expect(stderr).not.toContain("@ever-zero/ok");
  });

  it("allows a private workspace package as a devDependency (never installed by consumers)", async () => {
    const root = await makeFixture([
      {
        root: "apps",
        dir: "cli",
        json: {
          name: "@ever-zero/cli",
          version: "1.0.0",
          publishConfig: { access: "restricted" },
          devDependencies: { "@ever-zero/e2e": "workspace:*" },
        },
      },
      { root: "apps", dir: "e2e", json: { name: "@ever-zero/e2e", version: "0.0.0", private: true } },
    ]);
    const planted = await plantAssertPrivate(root);
    const { status, stdout } = runNode(planted);
    expect(status).toBe(0);
    expect(stdout).toContain("no published package depends at runtime on a private workspace package");
  });
});

describe("scripts/lib/publish-plan.mjs · planPublish (idempotent-publish decision)", () => {
  it("exposes the same workspace roots the scripts scan", () => {
    expect(DEFAULT_ROOTS).toEqual(["packages", "packages/plugins", "apps"]);
  });

  it("partitions publishable packages into skip (already on registry) vs publish", async () => {
    const root = await makeFixture([
      { root: "packages", dir: "a", json: { name: "@ever-zero/a", version: "1.0.0" } },
      { root: "packages", dir: "b", json: { name: "@ever-zero/b", version: "2.0.0" } },
      { root: "apps", dir: "c", json: { name: "create-ever-zero", version: "3.0.0" } },
    ]);
    // pretend @ever-zero/a@1.0.0 is already published; the others are not.
    const isPublished = (n: string, v: string) => n === "@ever-zero/a" && v === "1.0.0";
    const { entries, toPublish, toSkip } = planPublish({ repoRoot: root, isPublished });

    expect(entries).toHaveLength(3);
    expect(toSkip.map((e: { name: string }) => e.name)).toEqual(["@ever-zero/a"]);
    expect(toPublish.map((e: { name: string }) => e.name).sort()).toEqual([
      "@ever-zero/b",
      "create-ever-zero",
    ]);
    // every publish entry carries the dir the script will `cwd` into for `pnpm publish`
    for (const e of toPublish) {
      expect(typeof e.dir).toBe("string");
      expect(e.dir.length).toBeGreaterThan(0);
    }
  });

  it("entries preserve workspace-encounter order with a per-item skip flag (log fidelity)", async () => {
    const root = await makeFixture([
      { root: "packages", dir: "first", json: { name: "@ever-zero/first", version: "1.0.0" } },
      { root: "packages/plugins", dir: "mid", json: { name: "@ever-zero/mid", version: "1.0.0" } },
      { root: "apps", dir: "last", json: { name: "create-ever-zero", version: "1.0.0" } },
    ]);
    // roots are scanned in DEFAULT_ROOTS order: packages, packages/plugins, apps
    const { entries } = planPublish({
      repoRoot: root,
      isPublished: (n: string) => n === "@ever-zero/mid",
    });
    expect(entries.map((e: { name: string }) => e.name)).toEqual([
      "@ever-zero/first",
      "@ever-zero/mid",
      "create-ever-zero",
    ]);
    expect(entries.map((e: { skip: boolean }) => e.skip)).toEqual([false, true, false]);
  });

  it("skips private:true and version/name-less shells (never publishable)", async () => {
    const root = await makeFixture([
      { root: "packages", dir: "priv", json: { name: "@ever-zero/priv", version: "1.0.0", private: true } },
      { root: "packages", dir: "noname", json: { version: "1.0.0" } },
      { root: "packages", dir: "nover", json: { name: "@ever-zero/nover" } },
      { root: "packages", dir: "real", json: { name: "@ever-zero/real", version: "1.0.0" } },
    ]);
    const { entries, toPublish } = planPublish({ repoRoot: root, isPublished: () => false });
    expect(entries.map((e: { name: string }) => e.name)).toEqual(["@ever-zero/real"]);
    expect(toPublish.map((e: { name: string }) => e.name)).toEqual(["@ever-zero/real"]);
  });

  it("tolerates a malformed package.json and a dir with no package.json", async () => {
    const root = await makeFixture([
      { root: "packages", dir: "real", json: { name: "@ever-zero/real", version: "1.0.0" } },
    ]);
    await fs.mkdir(path.join(root, "packages", "broken"), { recursive: true });
    await fs.writeFile(path.join(root, "packages", "broken", "package.json"), "{nope", "utf8");
    await fs.mkdir(path.join(root, "packages", "empty"), { recursive: true }); // no package.json
    const { entries } = planPublish({ repoRoot: root, isPublished: () => false });
    expect(entries.map((e: { name: string }) => e.name)).toEqual(["@ever-zero/real"]);
  });

  it("skips a missing root directory without throwing", async () => {
    // fixture only has packages/; packages/plugins and apps are absent
    const root = await makeFixture([
      { root: "packages", dir: "only", json: { name: "@ever-zero/only", version: "1.0.0" } },
    ]);
    const { entries } = planPublish({ repoRoot: root, isPublished: () => false });
    expect(entries).toHaveLength(1);
  });

  it("honors a caller-supplied roots list", async () => {
    const root = await makeFixture([
      { root: "packages", dir: "p", json: { name: "@ever-zero/p", version: "1.0.0" } },
      { root: "apps", dir: "a", json: { name: "@ever-zero/a", version: "1.0.0" } },
    ]);
    const { entries } = planPublish({ repoRoot: root, isPublished: () => false, roots: ["apps"] });
    expect(entries.map((e: { name: string }) => e.name)).toEqual(["@ever-zero/a"]);
  });

  it("supports an injected fs (drives a virtual tree without touching disk)", () => {
    const tree: Record<string, string[]> = {
      [path.join("/virt", "packages")]: ["x", "y"],
    };
    const files: Record<string, string> = {
      [path.join("/virt", "packages", "x", "package.json")]: JSON.stringify({
        name: "@ever-zero/x",
        version: "1.0.0",
      }),
      [path.join("/virt", "packages", "y", "package.json")]: JSON.stringify({
        name: "@ever-zero/y",
        version: "2.0.0",
        private: true,
      }),
    };
    const fakeFs = {
      existsSync: (p: string) => p in tree || p in files,
      readdirSync: (p: string) => tree[p] ?? [],
      readFileSync: (p: string) => files[p] ?? (() => { throw new Error("ENOENT"); })(),
    };
    const { entries } = planPublish({
      repoRoot: "/virt",
      isPublished: () => false,
      roots: ["packages"],
      fs: fakeFs as never,
    });
    expect(entries.map((e: { name: string }) => e.name)).toEqual(["@ever-zero/x"]); // y is private
  });

  it("validates its inputs (defensive contract)", () => {
    expect(() => planPublish({ repoRoot: "", isPublished: () => false })).toThrow(/repoRoot/);
    // @ts-expect-error — intentionally wrong type to exercise the guard
    expect(() => planPublish({ repoRoot: "/x", isPublished: 123 })).toThrow(/isPublished/);
  });

  it("real workspace: all-unpublished => every publishable package is queued, none skipped", () => {
    const all = planPublish({ repoRoot, isPublished: () => false });
    const none = planPublish({ repoRoot, isPublished: () => true });
    expect(all.toPublish.length).toBeGreaterThan(10); // the repo really ships many packages
    expect(all.toSkip).toHaveLength(0);
    expect(none.toPublish).toHaveLength(0);
    expect(none.toSkip.length).toBe(all.toPublish.length);
    // create-ever-zero (the one unscoped public package) is among the publishable set
    expect(all.entries.some((e: { name: string }) => e.name === "create-ever-zero")).toBe(true);
  });
});

describe("scripts/lib/publish-plan.mjs · prereleaseTag (the --tag the publish step passes)", () => {
  it("returns null for a STABLE version (publishes to the default `latest` dist-tag, no --tag)", () => {
    // The load-bearing requirement: stable releases keep publishing to `latest` exactly as today.
    expect(prereleaseTag("1.0.0")).toBeNull();
    expect(prereleaseTag("0.1.3")).toBeNull();
    expect(prereleaseTag("12.34.56")).toBeNull();
  });

  it("picks the prerelease IDENTIFIER (segment before the first dot) as the dist-tag", () => {
    // npm rejects a prerelease published with no --tag; we publish it under its own channel so the
    // rc/beta never moves `latest`. These are the exact cases the task calls out.
    expect(prereleaseTag("0.2.0-rc.5")).toBe("rc");
    expect(prereleaseTag("1.0.0-beta.2")).toBe("beta");
    expect(prereleaseTag("0.2.0-rc.4")).toBe("rc");
    expect(prereleaseTag("3.0.0-alpha.0")).toBe("alpha");
    expect(prereleaseTag("2.1.0-next.7")).toBe("next");
  });

  it("handles a single-identifier prerelease with no dot (e.g. `1.0.0-rc`)", () => {
    expect(prereleaseTag("1.0.0-rc")).toBe("rc");
    expect(prereleaseTag("1.0.0-beta")).toBe("beta");
  });

  it("ignores SemVer build metadata (`+…`) — it does not mark a prerelease", () => {
    expect(prereleaseTag("1.0.0+ci.7")).toBeNull(); // build metadata only → still stable → latest
    // build metadata AFTER a prerelease is stripped before the id is read
    expect(prereleaseTag("0.2.0-rc.5+build.9")).toBe("rc");
  });

  it("falls back to `prerelease` for a numeric-only or empty prerelease id (npm forbids those tags)", () => {
    // npm dist-tags must not be parseable as a version, so a bare-number id is not a valid tag.
    expect(prereleaseTag("1.0.0-0")).toBe("prerelease");
    expect(prereleaseTag("1.0.0-0.1")).toBe("prerelease");
    expect(prereleaseTag("1.0.0-")).toBe("prerelease"); // empty pre-release component
  });

  it("sanitizes a dist-tag-unsafe id down to its leading [A-Za-z0-9-] run", () => {
    // Only dist-tag-safe leading characters survive; the rest is dropped at the first bad char.
    expect(prereleaseTag("1.0.0-rc!weird.1")).toBe("rc");
  });

  it("rejects a non-string / empty version (defensive contract)", () => {
    expect(() => prereleaseTag("")).toThrow(/version/);
    // @ts-expect-error — intentionally wrong type to exercise the guard
    expect(() => prereleaseTag(123)).toThrow(/version/);
  });
});

describe("package attribution", () => {
  const script = path.join(repoRoot, "scripts", "pack-notices.mjs");

  it("stages the notices for every publishable workspace package", async () => {
    const { entries } = planPublish({ repoRoot, isPublished: () => false });
    expect(entries.length).toBeGreaterThan(0);
    for (const { dir, name } of entries) {
      const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8"));
      const hook = "node " + path.relative(dir, script).split(path.sep).join("/");
      expect(pkg.scripts.prepack.split(" && "), name).toContain(hook);
      if (name === "ever-zero-cli") {
        expect(pkg.scripts.prepack).toContain("node --import tsx scripts/oclif-manifest.mjs");
        expect(pkg.scripts.postpack).toContain("node scripts/oclif-manifest.mjs --remove");
      }
      expect(pkg.files, name).toContain("dist");
      expect(pkg.files, name).not.toContain(".turbo");
    }
  });

  async function fixture() {
    const root = await makeFixture([{ root: "packages", dir: "sample", json: {} }]);
    const cwd = path.join(root, "packages", "sample");
    const dist = path.join(cwd, "dist");
    const target = path.join(root, "scripts", "pack-notices.mjs");
    await fs.mkdir(path.dirname(target));
    await fs.copyFile(script, target);
    await fs.writeFile(path.join(root, "NOTICE"), "See CREDITS.md\n");
    await fs.writeFile(path.join(root, "CREDITS.md"), "Sample contributors\n");
    const pack = () => spawnSync(process.execPath, [target], { cwd, encoding: "utf8" });
    return { root, dist, pack };
  }

  it("keeps the original bytes and refreshes the credits when they change", async () => {
    const { root, dist, pack } = await fixture();
    await fs.mkdir(dist);
    expect(pack().status).toBe(0);
    expect(pack().status).toBe(0);
    for (const name of ["NOTICE", "CREDITS.md"]) {
      expect(await fs.readFile(path.join(dist, name))).toEqual(await fs.readFile(path.join(root, name)));
    }
    await fs.writeFile(path.join(root, "CREDITS.md"), "Revised credits\n");
    expect(pack().status).toBe(0);
    expect(await fs.readFile(path.join(dist, "CREDITS.md"), "utf8")).toBe("Revised credits\n");
  });

  it("refuses an unbuilt package or a missing credit file", async () => {
    const { root, dist, pack } = await fixture();
    expect(pack().status).not.toBe(0);
    await fs.mkdir(dist);
    await fs.rename(path.join(root, "CREDITS.md"), path.join(root, "missing.md"));
    expect(pack().status).not.toBe(0);
  });

  it("leaves an existing linked file untouched", async () => {
    const { root, dist, pack } = await fixture();
    await fs.mkdir(dist);
    const original = path.join(root, "original");
    await fs.writeFile(original, "keep");
    await fs.link(original, path.join(dist, "NOTICE"));
    expect(pack().status).not.toBe(0);
    expect(await fs.readFile(original, "utf8")).toBe("keep");
  });
});
