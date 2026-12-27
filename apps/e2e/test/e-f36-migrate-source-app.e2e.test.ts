/**
 * E-F36 · WHOLE-FLOW e2e: the REAL `0 migrate` path over a Next SOURCE app, end to end (015 FR-001/
 * FR-002/FR-005/FR-007/FR-012/FR-014/FR-021, NFR-001).
 *
 * The migration is real-tested at the CLI unit level (apps/cli/test/commands/migrate.test.ts), but no
 * whole-flow e2e drove `0 migrate` over a real Next-SOURCE repo (the acme-careers fixture is an Ever Zero
 * DATA repo, not a source app). This is that leg: it copies a real Next source fixture (typed-prop
 * components + a Contentful data access + a local CMS export with cross-refs + a media asset) to a
 * throwaway temp dir and drives the EXACT production migration entrypoint — `ever-zero-cli`'s
 * `driveMigration` over the SHIPPED creds-free offline AgentProvider floor (`makeOfflineAgent`) and the
 * REAL `LocalGitProvider` (an actual isomorphic-git commit) — then asserts the whole Detect → Scaffold
 * → Extract → Import → Map → Verify flow landed as ONE reviewable DATA diff with `appCodeLines: 0`.
 *
 * CREDS-FREE BY DESIGN: nothing here calls a model or the network. The offline floor is the deterministic
 * synthesis the CLI binds when no provider is configured (the common zero-config checkout), and the local
 * git data-plane commits with NO_NETWORK http. The migration mutates a COPY of the fixture, so the
 * checked-in fixture stays pristine across runs (the e2e is repeatable).
 *
 * What it proves (each maps an audited 015 FR / the P2 plan gap it closes):
 *   - FR-022 (detection): the temp repo is detected as a Next source app with NO Ever Zero anchor yet.
 *   - FR-002 (R9 scaffold): a skeleton declarative ever.yml + .ever/ is scaffolded so the facts anchor;
 *     after the run the repo reads as a REAL Ever Zero repo (resolveRepoContext flips to ever-repo).
 *   - FR-001 + extract: the typed-prop components become MARKUP-FREE KitSchemas; the Contentful access
 *     becomes a SkillFile + a ToolDecl (never query code).
 *   - FR-005 (R11 skill pair): each reused source emits the PAIR — SKILL.md (query) + SCHEMA.md (schema).
 *   - FR-007 (R10 env carry): every dotenv var is carried by NAME into ever.yml — no literal value leaks.
 *   - FR-012 (R13 media + links): the local hero image is pulled into content/media/ and the cross-ref
 *     `related: "second-post"` is rewritten to a [[content/second-post]] link.
 *   - FR-014 (R12 dep retire): --import contentful drops `contentful` from the fixture package.json.
 *   - FR-001/NFR-001: one real commit lands the produced facts; `summary.appCodeLines === 0` and every
 *     committed path is a FACT / declarative-config path (no application code is written).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

// The EXACT production migration entrypoint + the creds-free offline floor + the real local git plane,
// all from the SHIPPED `ever-zero-cli` public surface (never a re-implementation).
import {
  driveMigration,
  LocalGitProvider,
  makeOfflineAgent,
  resolveRepoContext,
} from "ever-zero-cli";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, "..", "fixtures", "migrate-next");

/** Recursively copy the fixture tree into `dest` (so the migration mutates a COPY, not the fixture). */
async function copyTree(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyTree(from, to);
    else await fs.copyFile(from, to);
  }
}

describe("E-F36 · whole-flow `0 migrate` over a Next source app (REAL driveMigration + git, creds-free)", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-migrate-"));
    await copyTree(FIXTURE, dir);
    // Carry-all env: a dotenv the old app received (NAMES carried, values must never leak).
    await fs.writeFile(
      path.join(dir, ".env"),
      [
        "CONTENTFUL_SPACE_ID=space_LIVE_SECRET",
        "CONTENTFUL_ACCESS_TOKEN=cfpat_LIVE_SECRET",
        "ANALYTICS_WRITE_KEY=seg_LIVE_SECRET",
        "",
      ].join("\n"),
      "utf8",
    );
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("detects → scaffolds → extracts → imports → maps the source app into an Ever Zero data repo (one commit, appCodeLines 0)", async () => {
    // DETECT (FR-022): the temp repo is a Next source app, and is NOT yet an Ever Zero repo.
    const before = await resolveRepoContext(dir);
    expect(before.detectedApp).toBe("next");
    expect(before.isEverRepo).toBe(false);

    // DRIVE the REAL migration over the SHIPPED offline floor + the REAL local git data-plane.
    // `inPlace: true` opts into writing INTO the throwaway source copy (this suite asserts the in-place
    // scaffold/import); the NON-DESTRUCTIVE default (a sibling `../<app>-ever`) is covered by the spawned
    // suite e-f36-migrate-out-source-untouched.e2e.test.ts.
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      inPlace: true,
      imports: ["contentful"],
    });

    // ── FR-002 (scaffold): the skeleton anchor was created; the repo now reads as an Ever Zero repo. ──
    expect(run.summary.scaffolded).toBe(true);
    const after = await resolveRepoContext(dir);
    expect(after.isEverRepo).toBe(true);
    const ymlText = await fs.readFile(path.join(dir, "ever.yml"), "utf8");
    expect(ymlText).toContain("migratedFrom: next");

    // ── extract: BOTH typed components became markup-free KitSchemas (props, never JSX). ──
    const postList = run.schemas.find((s) => s.name === "PostList");
    const authorCard = run.schemas.find((s) => s.name === "AuthorCard");
    expect(postList?.containsMarkup).toBe(false);
    expect(postList?.fields).toEqual(expect.arrayContaining(["heading", "posts", "category"]));
    expect(authorCard?.fields).toEqual(expect.arrayContaining(["name", "bio", "avatarUrl"]));

    // ── extract: the Contentful access became a ToolDecl (never reused code) + a guidance skill. ──
    const tool = run.tools.find((t) => t.service.includes("contentful"));
    expect(tool?.reusesOldCode).toBe(false);
    expect(run.skills.length).toBeGreaterThanOrEqual(1);

    // ── FR-005 (skill pair): each reused source emitted SKILL.md (query) + SCHEMA.md (schema). ──
    const skillFile = run.files.find((f) => /\/SKILL\.md$/.test(f));
    const schemaFile = run.files.find((f) => /\/SCHEMA\.md$/.test(f));
    expect(skillFile).toBeTruthy();
    expect(schemaFile).toBeTruthy();
    expect(path.dirname(skillFile!)).toBe(path.dirname(schemaFile!));
    const query = await fs.readFile(path.join(dir, skillFile!), "utf8");
    expect(query).toContain("kind: query");
    expect(query).not.toContain("```"); // guidance, never an executable query block

    // ── FR-007 (env carry): every dotenv var carried by NAME; not one literal value leaked. ──
    expect(run.summary.carriedEnv).toEqual(
      expect.arrayContaining(["CONTENTFUL_SPACE_ID", "CONTENTFUL_ACCESS_TOKEN", "ANALYTICS_WRITE_KEY"]),
    );
    expect(ymlText).not.toContain("space_LIVE_SECRET");
    expect(ymlText).not.toContain("cfpat_LIVE_SECRET");
    expect(ymlText).not.toContain("seg_LIVE_SECRET");

    // ── import: the local CMS export became real content/*.md records on disk. ──
    expect(run.summary.produced.contentFiles).toBe(2);
    const hello = await fs.readFile(path.join(dir, "content", "hello-ever.md"), "utf8");
    expect(hello).toContain("Our first migrated post.");
    expect(hello).toContain("entryId: post-1"); // provenance stamped

    // ── FR-012 (media + links): the local hero image was pulled in; the cross-ref became a [[link]]. ──
    expect(run.summary.produced.media).toBe(1);
    expect(run.media[0]!.via).toBe("local");
    await expect(fs.access(path.join(dir, "content", "media", "hero.png"))).resolves.toBeUndefined();
    expect(hello).toContain("[[content/second-post]]");

    // ── FR-014 (dep retire): --import contentful dropped `contentful` from package.json on disk. ──
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.contentful).toBeUndefined();
    expect(pkg.dependencies?.next).toBe("^14.0.0"); // a non-CMS dep is untouched
    expect(run.summary.removedDeps.some((r) => r.pkg === "contentful")).toBe(true);

    // ── FR-001/NFR-001: ONE real commit; appCodeLines 0; every path is a fact / declarative config. ──
    expect(run.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(run.summary.appCodeLines).toBe(0);
    for (const f of run.files) {
      const isFact =
        /\.md$/.test(f) || // content / skills / schemas / tools markdown
        f.startsWith("content/media/") || // pulled media assets (FR-012)
        f === "ever.yml" || // declarative config (scaffold + env carry)
        f === "package.json"; // declarative manifest (dep retire)
      expect(isFact, `unexpected non-fact path committed: ${f}`).toBe(true);
    }
  });
});
