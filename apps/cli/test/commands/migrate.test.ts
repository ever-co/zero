/**
 * `0 migrate` now DRIVES the real Detect→Extract→Import→Map→Verify orchestration (re-audit #4):
 * it previously returned a hard-coded ZERO summary (the body was deferred to M2). These tests
 * assert REAL effects, creds-free (the deterministic OFFLINE-style echo agent + the REAL local git
 * floor against a tmp working dir):
 *
 *   - EXTRACT: a real Next component's PROPS become a markup-free KitSchema (fields, no JSX), and its
 *     data access becomes a SkillFile (guidance) + a ToolDecl (declaration) — never query code;
 *   - IMPORT: a local CMS export under the repo is walked into REAL content/*.md records on disk;
 *   - MAP: the produced facts are COMMITTED as ONE reviewable DATA diff (a real 40-char sha);
 *   - VERIFY: the extract→re-check loop converges (deterministic synthesis → a stable fact set);
 *   - INVARIANT: every produced path is a FACT path → `summary.appCodeLines === 0`;
 *   - GATES: it refuses with no app detected, and with no agent resolved (Principle 8).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import * as git from "isomorphic-git";
import * as nodeFs from "node:fs";
import {
  driveMigration,
  extractFields,
  extractRouteContent,
  migrateSlug,
  type CmsSource,
} from "../../src/migration-orchestrator.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

/** Write a real Next-style component carrying typed props + a data fetch (the extract target). */
async function writeNextComponent(dir: string): Promise<void> {
  const file = path.join(dir, "components", "JobsBoard.tsx");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    [
      `import { createClient } from "contentful";`,
      `interface JobsBoardProps { title: string; openings: number; department: string }`,
      `export default function JobsBoard({ title, openings, department }: JobsBoardProps) {`,
      `  const client = createClient({ space: process.env.CONTENTFUL_SPACE_ID });`,
      `  return <section><h1>{title}</h1><p>{openings} roles in {department}</p></section>;`,
      `}`,
    ].join("\n"),
    "utf8",
  );
}

/** Write a local CMS export the creds-free import walks (no network). */
async function writeCmsExport(dir: string): Promise<void> {
  const file = path.join(dir, "cms-export", "posts.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    JSON.stringify([
      { id: "e1", slug: "hello-world", title: "Hello World", body: "First post." },
      { id: "e2", slug: "second", title: "Second", body: "Another post." },
    ]),
    "utf8",
  );
}

describe("extractFields — markup-free prop extraction (unit)", () => {
  it("reads typed Props interface fields, never the JSX", () => {
    const fields = extractFields(
      `interface Props { title: string; count: number }\n` +
        `export function X({ title, count }: Props) { return <div>{title}</div>; }`,
    );
    expect(fields).toContain("title");
    expect(fields).toContain("count");
    // markup tokens never leak in as fields.
    expect(fields).not.toContain("div");
  });

  it("reads a destructured props arg with no interface", () => {
    const fields = extractFields(`export const Hero = ({ heading, subtitle }) => <h1>{heading}</h1>;`);
    expect(fields.sort()).toEqual(["heading", "subtitle"]);
  });
});

describe("driveMigration — Detect→Extract→Import→Map→Verify (re-audit #4, creds-free)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await writeNextComponent(dir);
    await writeCmsExport(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("EXTRACTS a markup-free KitSchema from the component's props (no JSX)", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    const schema = run.schemas.find((s) => s.name === "JobsBoard");
    expect(schema).toBeTruthy();
    expect(schema!.containsMarkup).toBe(false);
    expect(schema!.fields).toEqual(expect.arrayContaining(["title", "openings", "department"]));
    expect(schema!.origin).toMatch(/JobsBoard\.tsx$/);
  });

  it("turns data access into a SkillFile (guidance) + a ToolDecl (declaration), never query code", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    // a guidance skill was distilled for the component's data access.
    expect(run.skills.length).toBeGreaterThanOrEqual(1);
    // the contentful access became a capability declaration that does NOT reuse the old code.
    const tool = run.tools.find((t) => t.service.includes("contentful"));
    expect(tool).toBeTruthy();
    expect(tool!.reusesOldCode).toBe(false);
    // the carried env var is referenced BY NAME only (Principle 9) — never a literal value.
    expect(tool!.envRefs).toContain("CONTENTFUL_SPACE_ID");

    // the SKILL.md actually landed on disk as a FACT (guidance), readable back.
    const skillFile = run.files.find((f) => f.endsWith("SKILL.md"));
    expect(skillFile).toBeTruthy();
    const body = await fs.readFile(path.join(dir, skillFile!), "utf8");
    expect(body).toContain("name:"); // SKILL.md front-matter
  });

  it("emits the named skill PAIR (query SKILL.md + schema SCHEMA.md), neither carrying executable code (FR-005)", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    // BOTH files of the pair landed for the reused source.
    const skillFile = run.files.find((f) => /\/SKILL\.md$/.test(f));
    const schemaFile = run.files.find((f) => /\/SCHEMA\.md$/.test(f));
    expect(skillFile).toBeTruthy();
    expect(schemaFile).toBeTruthy();
    // they share the same skill slug dir (the pair is co-located).
    expect(path.dirname(skillFile!)).toBe(path.dirname(schemaFile!));

    const query = await fs.readFile(path.join(dir, skillFile!), "utf8");
    const schema = await fs.readFile(path.join(dir, schemaFile!), "utf8");
    // each declares its kind in front-matter (query vs schema).
    expect(query).toContain("kind: query");
    expect(schema).toContain("kind: schema");
    // NEITHER carries an executable query block — guidance is prose, never a fenced code block (FR-005).
    expect(query).not.toMatch(/```[a-z]*\n[\s\S]*?(SELECT|query|fetch|createClient)[\s\S]*?```/i);
    expect(schema).not.toContain("```");
  });

  it("IMPORTS the local CMS export into REAL content/*.md records on disk", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    expect(run.summary.produced.contentFiles).toBe(2);
    const helloPath = path.join(dir, "content", "hello-world.md");
    const written = await fs.readFile(helloPath, "utf8");
    expect(written).toContain("First post.");
    expect(written).toContain("entryId: e1"); // provenance stamped (NFR-003)
    // the routes the migration mapped include the imported content's route.
    expect(run.summary.routesMigrated).toContain("/hello-world");
  });

  it("COMMITS the produced facts as ONE reviewable diff (a REAL 40-char sha) and `appCodeLines: 0`", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    expect(run.commit).toMatch(/^[0-9a-f]{40}$/);
    // the INVARIANT holds: every produced path is a FACT path (no application code written).
    expect(run.summary.appCodeLines).toBe(0);
    // every produced path is a FACT (.md) OR the declarative ever.yml config (env-carry, FR-007) —
    // never an application-code path. ever.yml is data, not code, so the invariant still holds.
    expect(run.files.every((f) => /\.md$/.test(f) || f === "ever.yml")).toBe(true);
    // the commit is readable back from the real repo (the produced content is in HEAD).
    const status = await git.status({ fs: nodeFs, dir, filepath: "content/hello-world.md" });
    expect(status).toBe("unmodified");
  });

  // A full Detect→Extract→Import→Map→Verify run that COMMITS via real git, re-checked across
  // multiple iterations, so it is doubly git-bound; under full-suite parallel load on Windows the
  // git pack writes can exceed the 5s default, so give it the same generous explicit timeout as the
  // committing media cases above (the work itself completes in ~2s in isolation — see file note).
  it("CONVERGES the extract→re-check loop (deterministic synthesis → a stable fact set)", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    // the loop re-checks until the produced facts are stable; deterministic synthesis converges fast.
    expect(run.summary.iterations).toBeGreaterThanOrEqual(2);
    expect(run.summary.iterations).toBeLessThanOrEqual(3);
  }, 30_000);

  it("RETAINS a CMS as a tool (env-gated live walk) instead of importing it (FR-015)", async () => {
    // a LIVE source the import would walk — but `--retain` keeps it as a declared tool, not imported.
    const liveSource: CmsSource = {
      kind: "shopify",
      entries: async () => [{ id: "p1", slug: "widget", fields: { title: "Widget" } }],
    };
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      sources: [liveSource],
      retains: ["shopify"],
    });
    const decision = run.summary.cms.find((c) => c.kind === "shopify");
    expect(decision?.decision).toBe("retain-as-tool");
    expect(decision?.retired).toBe(false);
    // the retained CMS is declared as a tool, and its entries were NOT imported as content.
    expect(run.tools.some((t) => t.origin === "retained-cms" && t.service === "shopify")).toBe(true);
    expect(run.files).not.toContain("content/widget.md");
  });

  it("MATERIALIZES a retained-cms tool from `--retain` with NO live source (creds-free), writing .ever/tools.md (bug: retain-as-tool)", async () => {
    // The bug: `--retain <cms>` recorded the DECISION (retired:false) but only synthesized a
    // `retained-cms` tool when a matching LIVE `CmsSource` was injected. In the creds-free/offline path
    // (no sources) the retain flag alone produced tools:[] — an orphaned decision with no capability.
    // The fix emits the tool from the decision itself; here we pass NO sources at all.
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      retains: ["contentful"],
    });
    // The decision is still recorded: retain-as-tool, NOT retired (the dep is kept).
    const decision = run.summary.cms.find((c) => c.kind === "contentful");
    expect(decision?.decision).toBe("retain-as-tool");
    expect(decision?.retired).toBe(false);

    // The retained CMS is now MATERIALIZED as an author-defined tool (independent of any live source).
    const retained = run.tools.find((t) => t.origin === "retained-cms" && t.service === "contentful");
    expect(retained).toBeTruthy();
    expect(retained!.name).toBe("cms-contentful");
    expect(retained!.reusesOldCode).toBe(false);
    // Its env refs are BY NAME only (Principle 9) — the CONTENTFUL_* names the component scan carried.
    expect(retained!.envRefs).toContain("CONTENTFUL_SPACE_ID");

    // produced.tools reflects the materialized tool, and .ever/tools.md was written with the capability.
    expect(run.summary.produced.tools).toBeGreaterThanOrEqual(1);
    const toolsDoc = run.files.find((f) => f === ".ever/tools.md");
    expect(toolsDoc).toBeTruthy();
    const doc = await fs.readFile(path.join(dir, ".ever/tools.md"), "utf8");
    expect(doc).toContain("## cms-contentful");
    expect(doc).toContain("retained-cms");
    expect(doc).toContain("CONTENTFUL_SPACE_ID");
    // NEVER a literal secret VALUE — only the name (Principle 9).
    expect(doc).not.toMatch(/CONTENTFUL_SPACE_ID\s*[:=]\s*\S/);
  });

  it("recovers retained-CMS env NAMES from a `.js` / `lib/` client with NO .env and NO component (real bug)", async () => {
    // REGRESSION GUARD (real bug found by end-to-end user-flow testing): a realistic Next shape — the
    // Contentful client is `lib/contentful.js` (a plain `.js` file, under `lib/` — BOTH excluded by the
    // component scan: COMPONENT_FILE omits `.js`, COMPONENT_DIRS omits `lib/`) and its secrets are
    // injected at runtime (NO committed `.env`). Before the fix the retained-cms tool collapsed to
    // `env: (none)`, silently losing the by-name env references the migration promises (Principle 9).
    // The broader source-scan (`libEnvRefsForKind`) now recovers the names directly from source.
    const clean = await makeTmpDir();
    try {
      await makeEverRepo(clean);
      const client = path.join(clean, "lib", "contentful.js");
      await fs.mkdir(path.dirname(client), { recursive: true });
      await fs.writeFile(
        client,
        [
          `const { createClient } = require("contentful");`,
          `module.exports = createClient({`,
          `  space: process.env.CONTENTFUL_SPACE_ID,`,
          `  accessToken: process.env.CONTENTFUL_ACCESS_TOKEN,`,
          `});`,
        ].join("\n"),
        "utf8",
      );
      // No `.env`, no component under a scanned dir — the ONLY signal is the `lib/*.js` source itself.
      const run = await driveMigration({
        cwd: clean,
        agent: makeOfflineEchoAgent(),
        git: new LocalGitProvider(clean),
        detectedApp: "next",
        retains: ["contentful"],
      });
      const retained = run.tools.find((t) => t.origin === "retained-cms" && t.service === "contentful");
      expect(retained).toBeTruthy();
      // BOTH env NAMES recovered directly from the `lib/*.js` client (by name only — never the value).
      expect(retained!.envRefs).toContain("CONTENTFUL_SPACE_ID");
      expect(retained!.envRefs).toContain("CONTENTFUL_ACCESS_TOKEN");
      const doc = await fs.readFile(path.join(clean, ".ever/tools.md"), "utf8");
      expect(doc).toContain("CONTENTFUL_ACCESS_TOKEN");
      // NEVER a literal value (Principle 9) — the client reads from process.env, no secret string.
      expect(doc).not.toMatch(/CONTENTFUL_ACCESS_TOKEN\s*[:=]\s*["'`][A-Za-z0-9]{8,}/);
    } finally {
      await rmTmpDir(clean);
    }
  });

  it("IMPORTS an injected live source's entries when NOT retained (the env-gated leg, opted in)", async () => {
    const liveSource: CmsSource = {
      kind: "shopify",
      entries: async () => [{ id: "p1", slug: "widget", fields: { title: "Widget", body: "A widget." } }],
    };
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      sources: [liveSource],
      imports: ["shopify"],
    });
    expect(run.files).toContain("content/widget.md");
    const widget = await fs.readFile(path.join(dir, "content", "widget.md"), "utf8");
    expect(widget).toContain("A widget.");
    expect(widget).toContain("cms: shopify");
  });

  // A full committing migration run that also rewrites package.json on disk, so it is git-bound;
  // same generous explicit timeout as the other committing cases to stay robust under full-suite
  // parallel load on Windows (the work itself completes in ~1s in isolation — see file note).
  it("RETIRES a CMS dep from package.json on import (FR-014) — the dep is dropped, depRemoved flagged", async () => {
    // a real package.json declaring the CMS that's about to be imported (retired).
    await fs.writeFile(
      path.join(dir, "package.json"),
      JSON.stringify(
        {
          name: "acme-site",
          dependencies: { contentful: "^10.0.0", next: "^14.0.0" },
          devDependencies: { "contentful-management": "^11.0.0" },
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      imports: ["contentful"],
    });

    // FR-014: the imported (retired) CMS package is GONE from package.json on disk.
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.contentful).toBeUndefined();
    // a non-CMS dep is untouched (we only drop the retired CMS).
    expect(pkg.dependencies?.next).toBe("^14.0.0");

    // the removal is recorded on the summary + the decision is flagged depRemoved.
    expect(run.summary.removedDeps.some((r) => r.pkg === "contentful")).toBe(true);
    const decision = run.summary.cms.find((c) => c.kind === "contentful");
    expect(decision?.retired).toBe(true);
    expect(decision?.depRemoved).toBe(true);

    // the package.json edit is part of the same reviewable commit, and stays declarative (no code).
    expect(run.files).toContain("package.json");
    expect(run.summary.appCodeLines).toBe(0);
  }, 30_000);

  it("does NOT touch package.json when a CMS is RETAINED (not retired)", async () => {
    await fs.writeFile(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "acme-site", dependencies: { contentful: "^10.0.0" } }, null, 2) + "\n",
      "utf8",
    );
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      retains: ["contentful"],
    });
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    // retained → the dep stays (it's still used as a declared tool).
    expect(pkg.dependencies?.contentful).toBe("^10.0.0");
    expect(run.summary.removedDeps).toHaveLength(0);
    expect(run.files).not.toContain("package.json");
  });

  it("migrateSlug is deterministic + filesystem-safe", () => {
    expect(migrateSlug("Jobs Board!")).toBe("jobs-board");
    expect(migrateSlug("")).toBe("entry");
  });
});

describe("driveMigration — media pull-in + [[links]] cross-reference rewrite on import (R13, FR-012)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    // a local media asset on disk the export references.
    await fs.mkdir(path.join(dir, "assets"), { recursive: true });
    await fs.writeFile(path.join(dir, "assets", "hero.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    // a CMS export: entry A references entry B (by slug) AND a local media file.
    await fs.mkdir(path.join(dir, "cms-export"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "cms-export", "posts.json"),
      JSON.stringify([
        { id: "a1", slug: "alpha", title: "Alpha", related: "beta", hero: "./assets/hero.png", body: "Alpha post." },
        { id: "b1", slug: "beta", title: "Beta", body: "Beta post." },
      ]),
      "utf8",
    );
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  // This case drives a full Detect→Extract→Import→Map→Verify run that COMMITS via real git; under
  // full-suite parallel load on Windows the git pack write can exceed the 5s default, so give it a
  // generous explicit timeout (the work itself completes in ~2-3s in isolation — see file note).
  it("rewrites an entry reference to [[content/<slug>]] and pulls the local media into the repo", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });

    // FR-012(a): entry A's `related: "beta"` was rewritten to a [[content/beta]] cross-link.
    const alpha = await fs.readFile(path.join(dir, "content", "alpha.md"), "utf8");
    expect(alpha).toContain("[[content/beta]]");
    expect(alpha).not.toMatch(/related:\s*beta\s*$/m);

    // FR-012(b): the local media landed on disk under content/media/, and the field points at it.
    expect(run.summary.produced.media).toBe(1);
    const media = run.media[0]!;
    expect(media.via).toBe("local");
    expect(media.path).toMatch(/^content\/media\/hero\.png$/);
    await expect(fs.access(path.join(dir, media.path))).resolves.toBeUndefined();
    expect(alpha).toContain("content/media/hero.png");
    // the media asset is committed as part of the reviewable diff.
    expect(run.files).toContain("content/media/hero.png");
  }, 30_000);

  // Two full committing migration runs (no-fetch + injected-fetcher legs), so doubly git-bound;
  // same generous explicit timeout as above to stay robust under full-suite parallel load.
  it("pulls a REMOTE media URL ONLY through an injected fetcher (the env-gated leg); leaves it otherwise", async () => {
    await fs.writeFile(
      path.join(dir, "cms-export", "posts.json"),
      JSON.stringify([
        { id: "c1", slug: "gamma", title: "Gamma", cover: "https://cdn.example.com/g.jpg", body: "Gamma." },
      ]),
      "utf8",
    );

    // WITHOUT a fetcher: the remote URL is left referenced as-is (no network, creds-free).
    const noFetch = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    expect(noFetch.summary.produced.media).toBe(0);
    const gammaA = await fs.readFile(path.join(dir, "content", "gamma.md"), "utf8");
    expect(gammaA).toContain("https://cdn.example.com/g.jpg");

    // WITH an injected fetcher (the env-gated leg, opted in): the asset is pulled into the repo.
    const pulled: string[] = [];
    const withFetch = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      media: {
        async fetch(url: string) {
          pulled.push(url);
          return new Uint8Array([0xff, 0xd8, 0xff]); // a tiny JPEG header
        },
      },
    });
    expect(pulled).toContain("https://cdn.example.com/g.jpg");
    expect(withFetch.summary.produced.media).toBe(1);
    expect(withFetch.media[0]!.via).toBe("remote");
    const gammaB = await fs.readFile(path.join(dir, "content", "gamma.md"), "utf8");
    expect(gammaB).toContain("content/media/g.jpg");
    expect(gammaB).not.toContain("https://cdn.example.com/g.jpg");
  }, 30_000);
});

describe("driveMigration — scaffold a skeleton ever.yml + .ever/ on a BARE detected-app (R9, FR-002)", () => {
  let dir: string;
  beforeEach(async () => {
    // A BARE Next repo: a real component + a CMS export, but NO `makeEverRepo` (no ever.yml/.ever).
    dir = await makeTmpDir();
    await writeNextComponent(dir);
    await writeCmsExport(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("scaffolds ever.yml + .ever/ when the dir has no Ever Zero anchor, then anchors the facts", async () => {
    // pre-condition: the bare repo has neither anchor.
    await expect(fs.access(path.join(dir, "ever.yml"))).rejects.toBeTruthy();

    // `--in-place` is the explicit opt-in to write into the source dir (the non-destructive DEFAULT now
    // writes to a sibling `../<appname>-ever`; these scaffold-in-place assertions opt in deliberately).
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      inPlace: true,
    });

    // FR-002: the skeleton was scaffolded for this bare-app run.
    expect(run.summary.scaffolded).toBe(true);

    // both anchors now exist on disk.
    const ymlText = await fs.readFile(path.join(dir, "ever.yml"), "utf8");
    const everStat = await fs.stat(path.join(dir, ".ever"));
    expect(everStat.isDirectory()).toBe(true);

    // the skeleton is DECLARATIVE config (framework provenance + kit token + plugins), never code.
    expect(ymlText).toContain("migratedFrom: next");
    expect(ymlText).toContain("@ever-zero/kit-html");
    expect(ymlText).toContain("kit:");

    // the scaffolded ever.yml is part of the SAME reviewable commit, and the facts still anchor.
    expect(run.files).toContain("ever.yml");
    expect(run.commit).toMatch(/^[0-9a-f]{40}$/);
    // the imported content landed under the now-anchored repo.
    expect(run.files).toContain("content/hello-world.md");
    // INVARIANT still holds: ever.yml is declarative config, content/* are facts → no app code.
    expect(run.summary.appCodeLines).toBe(0);
  });

  it("carries EVERY old env var by NAME (FR-007) — dotenv names ∪ component refs, never a value", async () => {
    // a dotenv with THREE vars; only one (CONTENTFUL_SPACE_ID) is referenced inside the component.
    await fs.writeFile(
      path.join(dir, ".env"),
      [
        "# old app env",
        "CONTENTFUL_SPACE_ID=space_abc123_SECRET_VALUE",
        "STRIPE_SECRET_KEY=sk_live_DO_NOT_LEAK",
        "export SENDGRID_API_KEY=SG.SECRET",
        "",
      ].join("\n"),
      "utf8",
    );
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      inPlace: true, // assert the env-carry lands in the SOURCE ever.yml (in-place opt-in).
    });

    // ALL three dotenv vars are carried by NAME — even the two no component referenced (FR-007).
    expect(run.summary.carriedEnv).toEqual(
      expect.arrayContaining(["CONTENTFUL_SPACE_ID", "STRIPE_SECRET_KEY", "SENDGRID_API_KEY"]),
    );

    // they are written to ever.yml as name-only refs (the value lives in the env store, Principle 9).
    const ymlText = await fs.readFile(path.join(dir, "ever.yml"), "utf8");
    expect(ymlText).toContain("STRIPE_SECRET_KEY");
    expect(ymlText).toContain("SENDGRID_API_KEY");
    // CRITICAL: not one literal secret VALUE leaked into ever.yml.
    expect(ymlText).not.toContain("space_abc123_SECRET_VALUE");
    expect(ymlText).not.toContain("sk_live_DO_NOT_LEAK");
    expect(ymlText).not.toContain("SG.SECRET");
  });

  it("is idempotent: an EXISTING Ever Zero repo is NOT re-scaffolded (scaffolded === false)", async () => {
    // make it a real Ever Zero repo FIRST, then migrate → nothing to scaffold. A cwd that is ALREADY an Ever Zero
    // repo is migrated IN-PLACE by default (no sibling needed — the anchor exists), so no inPlace flag.
    await makeEverRepo(dir, "site:\n  name: Existing\n");
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    expect(run.summary.scaffolded).toBe(false);
    expect(run.summary.sourceUntouched).toBe(false); // an existing Ever Zero repo migrates in-place.
    // the owner's pre-existing ever.yml keys are PRESERVED, and the scaffold did NOT inject a
    // `migratedFrom` key over an existing repo (only a bare detected-app gets the skeleton).
    const ymlText = await fs.readFile(path.join(dir, "ever.yml"), "utf8");
    expect(ymlText).toContain("name: Existing");
    expect(ymlText).not.toContain("migratedFrom");
  });
});

/* ─────────────────────────── NON-DESTRUCTIVE default + safe-retire (FR-001/FR-014) ───────────── */

describe("driveMigration — NON-DESTRUCTIVE default: the SOURCE app is never mutated (FR-001)", () => {
  let src: string;
  afterEach(async () => {
    await rmTmpDir(src);
    // the derived sibling out dir lives next to src — clean it too (best-effort).
    await rmTmpDir(`${src}-ever`);
  });

  /** A BARE Next source app: a real component + a CMS export + a package.json with `next` + a CMS dep. */
  async function makeNextSourceApp(): Promise<void> {
    src = await makeTmpDir("ever-cli-src-");
    await writeNextComponent(src);
    await writeCmsExport(src);
    await fs.writeFile(
      path.join(src, "package.json"),
      JSON.stringify({ name: "acme", dependencies: { next: "^14.0.0", contentful: "^10.0.0" } }, null, 2) + "\n",
      "utf8",
    );
    await fs.writeFile(path.join(src, "next.config.js"), "module.exports = {};\n", "utf8");
  }

  it("writes to an explicit --out dir, leaves the SOURCE package.json + dir UNCHANGED, summary.sourceUntouched===true", async () => {
    await makeNextSourceApp();
    const out = await makeTmpDir("ever-cli-out-");
    const srcPkgBefore = await fs.readFile(path.join(src, "package.json"), "utf8");
    const srcEntriesBefore = (await fs.readdir(src)).sort();

    const run = await driveMigration({
      cwd: src,
      outDir: out,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(src), // a source-rooted git; the orchestrator must IGNORE it for out-of-place.
      detectedApp: "next",
      imports: ["contentful"],
    });

    // the SOURCE is untouched: package.json byte-identical, no new dir entries (no ever.yml/.ever in src).
    expect(await fs.readFile(path.join(src, "package.json"), "utf8")).toBe(srcPkgBefore);
    expect((await fs.readdir(src)).sort()).toEqual(srcEntriesBefore);
    await expect(fs.access(path.join(src, "ever.yml"))).rejects.toBeTruthy();
    await expect(fs.access(path.join(src, ".ever"))).rejects.toBeTruthy();
    // src/package.json STILL declares next + contentful (nothing stripped from the source).
    const srcPkg = JSON.parse(srcPkgBefore) as { dependencies?: Record<string, string> };
    expect(srcPkg.dependencies?.next).toBe("^14.0.0");
    expect(srcPkg.dependencies?.contentful).toBe("^10.0.0");

    // the migrated facts landed UNDER `out` only: ever.yml + .ever/ + content there.
    await expect(fs.access(path.join(out, "ever.yml"))).resolves.toBeUndefined();
    await expect(fs.access(path.join(out, ".ever"))).resolves.toBeUndefined();
    await expect(fs.access(path.join(out, "content", "hello-world.md"))).resolves.toBeUndefined();

    // the summary reports the out dir + the source-untouched flag.
    expect(run.summary.sourceUntouched).toBe(true);
    expect(path.resolve(run.summary.outDir!)).toBe(path.resolve(out));
    expect(run.commit).toMatch(/^[0-9a-f]{40}$/);

    // out-of-place NEVER mutates the source manifest → no removedDeps; a declarative note is written instead.
    expect(run.summary.removedDeps).toHaveLength(0);
    expect(run.files).toContain(".ever/retired-deps.md");
    const note = await fs.readFile(path.join(out, ".ever", "retired-deps.md"), "utf8");
    expect(note).toContain("contentful"); // the redundant CMS pkg the owner MAY remove.

    await rmTmpDir(out);
  });

  it("DEFAULTS a detected foreign source app to a sibling ../<app>-ever (no --out, no --in-place)", async () => {
    await makeNextSourceApp();
    const sibling = `${src}-ever`;

    const run = await driveMigration({
      cwd: src,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(src),
      detectedApp: "next",
      imports: ["contentful"],
    });

    // the SOURCE got no ever anchor; the sibling did.
    await expect(fs.access(path.join(src, "ever.yml"))).rejects.toBeTruthy();
    await expect(fs.access(path.join(sibling, "ever.yml"))).resolves.toBeUndefined();
    expect(run.summary.sourceUntouched).toBe(true);
    expect(path.resolve(run.summary.outDir!)).toBe(path.resolve(sibling));
  });
});

describe("driveMigration — SAFE-RETIRE guard: a framework dep can NEVER be stripped (FR-014)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir); // an ever repo → in-place by default (so retireCmsDeps runs).
    await writeNextComponent(dir);
    await fs.writeFile(
      path.join(dir, "package.json"),
      JSON.stringify(
        { name: "acme", dependencies: { next: "^14.0.0", contentful: "^10.0.0" } },
        null,
        2,
      ) + "\n",
      "utf8",
    );
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("in-place `--import next` does NOT remove `next` (denylist), but `--import contentful` still drops contentful", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      inPlace: true,
      imports: ["next", "contentful"], // `next` is a framework dep → must survive; contentful is a CMS → drops.
    });
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    // the framework dep SURVIVED — the root-cause fix for the destructive `--import next` bug.
    expect(pkg.dependencies?.next).toBe("^14.0.0");
    expect(run.summary.removedDeps.some((r) => r.pkg === "next")).toBe(false);
    // the genuine CMS dep was still retired.
    expect(pkg.dependencies?.contentful).toBeUndefined();
    expect(run.summary.removedDeps.some((r) => r.pkg === "contentful")).toBe(true);
  });
});

/* ─────────────────────────── Minimal Next route-content extractor (FR-001/FR-003) ───────────── */

describe("extractRouteContent — Next route-content extraction grounds content in real source text", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-route-");
    // app/about/page.tsx — a static <h1>About Us</h1> + an exported metadata title (static text only).
    await fs.mkdir(path.join(dir, "app", "about"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "app", "about", "page.tsx"),
      [
        `export const metadata = { title: "About Acme", description: "Who we are" };`,
        `export default function About() {`,
        `  const year = new Date().getFullYear();`,
        `  return (<main><h1>About Us</h1><p>We build things. Founded {year}.</p></main>);`,
        `}`,
      ].join("\n"),
      "utf8",
    );
    // app/blog/post/page.mdx — prose copied verbatim.
    await fs.mkdir(path.join(dir, "app", "blog", "post"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "app", "blog", "post", "page.mdx"),
      ["---", "title: First Post", "---", "", "# First Post", "", "This is the **first** blog post body."].join("\n"),
      "utf8",
    );
    // a co-located data file next to the about page.
    await fs.writeFile(
      path.join(dir, "app", "about", "data.json"),
      JSON.stringify({ team: ["Ada", "Linus"], hq: "Berlin" }),
      "utf8",
    );
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("extracts >=3 content facts: static text (no JSX), verbatim mdx prose, and a json data record with provenance", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      inPlace: true,
    });
    // at least 3 content files produced: about.md + blog/post.md + about.data-0.json.
    expect(run.summary.produced.contentFiles).toBeGreaterThanOrEqual(3);

    // ── static-text extraction (.tsx): the JSX text node survives, the markup + expressions are gone. ──
    const about = await fs.readFile(path.join(dir, "content", "about.md"), "utf8");
    expect(about).toContain("About Us"); // the <h1> text node
    expect(about).toContain("We build things."); // the <p> text node
    expect(about).toContain("title: About Acme"); // exported metadata title → frontmatter
    expect(about).toContain("source: app/about/page.tsx"); // provenance
    expect(about).toContain("provenance: migration");
    // NO JSX markup leaked into the content fact.
    expect(about).not.toContain("<h1>");
    expect(about).not.toContain("<main>");
    expect(about).not.toContain("<p>");
    // the `{year}` expression was discarded (never fabricated into prose).
    expect(about).not.toContain("{year}");
    expect(about).not.toContain("getFullYear");

    // ── verbatim mdx prose: the markdown body is copied through unchanged. ──
    const post = await fs.readFile(path.join(dir, "content", "blog", "post.md"), "utf8");
    expect(post).toContain("# First Post");
    expect(post).toContain("This is the **first** blog post body.");
    expect(post).toContain("route: /blog/post");

    // ── co-located json data record with provenance (FR-011). ──
    const dataFile = run.files.find((f) => /about\.data-0\.json$/.test(f));
    expect(dataFile).toBeTruthy();
    const rec = JSON.parse(await fs.readFile(path.join(dir, dataFile!), "utf8")) as {
      route: string;
      provenance: string;
      record: { team: string[]; hq: string };
    };
    expect(rec.route).toBe("/about");
    expect(rec.provenance).toBe("migration");
    expect(rec.record.hq).toBe("Berlin");
    expect(rec.record.team).toEqual(["Ada", "Linus"]);
  });

  it("maps Next route conventions: index/page→parent, [slug]→literal :slug placeholder, (group) stripped", async () => {
    // a route-group + a dynamic segment; the extractor maps them via Next conventions.
    await fs.mkdir(path.join(dir, "app", "(marketing)", "pricing"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "app", "(marketing)", "pricing", "page.tsx"),
      `export default function P() { return <h1>Pricing</h1>; }`,
      "utf8",
    );
    await fs.mkdir(path.join(dir, "app", "docs", "[slug]"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "app", "docs", "[slug]", "page.tsx"),
      `export default function D() { return <h1>A doc page</h1>; }`,
      "utf8",
    );
    const pages = await extractRouteContent(dir, "next");
    const routes = pages.map((p) => p.route).sort();
    // the (marketing) group is stripped; pricing keeps its URL.
    expect(routes).toContain("/pricing");
    // the [slug] dynamic segment becomes the LITERAL placeholder (never a fabricated value).
    expect(routes).toContain("/docs/:slug");
    // the about index page collapses to /about (page.tsx → parent dir).
    expect(routes).toContain("/about");
  });
});
