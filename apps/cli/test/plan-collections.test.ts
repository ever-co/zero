/**
 * ops/plan — the ROUTED-COLLECTION discovery pass (§13.1 folder-role inference, FR-008/FR-006).
 *
 * `0 build`/`0 dev`/`0 deploy` discover routes via TWO disjoint, additive passes that BOTH feed the
 * same deterministic plan: the `content`/`pages`/`data` CONTENT_DIRS scan, and `scanCollections`, which
 * routes any immediate subdir marked `use: collection` in its own `<dir>/.ever.yml`. The runtime
 * grounding already serves flat `<collection>/<id>` (grounding-data-repo); these tests pin the CLI-side
 * SCAN that previously reported `routeCount:0` for the jobs-site `jobs/` folder because only the three
 * content roots were ever scanned.
 *
 * Each routed collection emits ONE index route {route: base} + ONE detail route per record
 * {route: `${base}/${slug}`}. Base precedence: marker `route` (its `/:id` suffix stripped) >
 * ever.yml `site.routeBase` > `/<dirname>`. Slug: front-matter `id` else filename sans extension. The
 * schema file, the `.ever.yml` marker, and underscore-prefixed staging dirs (e.g. `_incoming`) are
 * excluded. The two passes are disjoint, so a plain `content/index.md` still maps to `/` in the same run.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { planRoutes, scanCollections } from "../src/ops/plan.js";
import { makeTmpDir, rmTmpDir } from "./fakes.js";

/** Seed a routed `jobs/` collection (marker + 2 records + schema + `_incoming/` staging). */
async function seedJobsCollection(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, "jobs", "_incoming"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "jobs", ".ever.yml"),
    ["use: collection", "route: /jobs/:id", "item schema: ./job.schema.yaml"].join("\n"),
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "jobs", "backend-engineer.md"),
    "---\ntitle: Backend Engineer\nlocation: Berlin, DE\n---\n# Backend Engineer\n",
    "utf8",
  );
  await fs.writeFile(
    path.join(dir, "jobs", "design-lead.md"),
    "---\ntitle: Design Lead\nlocation: Remote (EU)\n---\n# Design Lead\n",
    "utf8",
  );
  await fs.writeFile(path.join(dir, "jobs", "job.schema.yaml"), "title: string\nlocation: string\n", "utf8");
  // a staging PDF under the underscore dir — never a record, never recursed into.
  await fs.writeFile(path.join(dir, "jobs", "_incoming", "x.pdf"), "%PDF-1.4 fake", "utf8");
}

describe("ops/plan — routed-collection scan (§13.1, FR-008)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("the jobs-site shape: index /jobs + a detail per record; schema/.ever.yml/_incoming excluded", async () => {
    await seedJobsCollection(dir);
    await fs.writeFile(path.join(dir, "ever.yml"), "site:\n  routeBase: /jobs\n", "utf8");

    const routes = await planRoutes(dir);
    const paths = routes.map((r) => r.route);

    // ONE index route for the collection itself.
    expect(paths).toContain("/jobs");
    // ONE detail route per record, slugged by filename (no front-matter `id` here).
    expect(paths).toContain("/jobs/backend-engineer");
    expect(paths).toContain("/jobs/design-lead");

    // The schema file, the marker, and the `_incoming/` staging PDF NEVER contribute a route.
    expect(paths).not.toContain("/jobs/job.schema");
    expect(paths.some((p) => p.includes("schema"))).toBe(false);
    expect(paths.some((p) => p.includes(".ever"))).toBe(false);
    expect(paths.some((p) => p.includes("_incoming") || p.includes("/x"))).toBe(false);

    // The detail route's source names the REAL committed record file under its collection dir.
    const detail = routes.find((r) => r.route === "/jobs/backend-engineer")!;
    expect(detail.source).toBe("jobs/backend-engineer.md");
    expect(detail.dir).toBe("jobs");
  });

  it("runs ALONGSIDE the content-root scan — a plain content/index.md still maps to / in the same run", async () => {
    await seedJobsCollection(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# home", "utf8");
    await fs.writeFile(path.join(dir, "ever.yml"), "site:\n  routeBase: /jobs\n", "utf8");

    const routes = await planRoutes(dir);
    const paths = routes.map((r) => r.route);

    // BOTH passes contributed to the same sorted plan (additive — neither replaces the other).
    expect(paths).toContain("/"); // content/index.md → "/" (the content-root pass)
    expect(paths).toContain("/jobs"); // jobs/.ever.yml → "/jobs" (the collection pass)
    expect(paths).toContain("/jobs/backend-engineer");
    // The content "/" route is still grounded in the content root, not the collection.
    expect(routes.find((r) => r.route === "/")!.dir).toBe("content");
  });

  it("a sibling folder with NO marker yields no routes (only use: collection routes)", async () => {
    await seedJobsCollection(dir);
    // A plain directory of markdown with no `.ever.yml` marker is NOT a routed collection.
    await fs.mkdir(path.join(dir, "notes"), { recursive: true });
    await fs.writeFile(path.join(dir, "notes", "scratch.md"), "# scratch", "utf8");

    const routes = await scanCollections(dir, {});
    const paths = routes.map((r) => r.route);
    expect(paths.some((p) => p.startsWith("/notes"))).toBe(false);
    // The marked jobs/ collection still routes.
    expect(paths).toContain("/jobs");
  });

  it("base precedence: marker route > ever.yml site.routeBase > /<dirname>", async () => {
    // 1 · marker `route` wins over site.routeBase.
    const markerDir = await makeTmpDir();
    try {
      await fs.mkdir(path.join(markerDir, "jobs"), { recursive: true });
      await fs.writeFile(path.join(markerDir, "jobs", ".ever.yml"), "use: collection\nroute: /careers/:id\n", "utf8");
      await fs.writeFile(path.join(markerDir, "jobs", "a.md"), "# a", "utf8");
      const routes = await scanCollections(markerDir, { site: { routeBase: "/jobs" } });
      const paths = routes.map((r) => r.route);
      expect(paths).toContain("/careers"); // marker route stripped of `/:id`
      expect(paths).toContain("/careers/a");
      expect(paths.some((p) => p.startsWith("/jobs"))).toBe(false); // site.routeBase did NOT win
    } finally {
      await rmTmpDir(markerDir);
    }

    // 2 · no marker route ⇒ site.routeBase wins over /<dirname>.
    const siteDir = await makeTmpDir();
    try {
      await fs.mkdir(path.join(siteDir, "openings"), { recursive: true });
      await fs.writeFile(path.join(siteDir, "openings", ".ever.yml"), "use: collection\n", "utf8");
      await fs.writeFile(path.join(siteDir, "openings", "a.md"), "# a", "utf8");
      const routes = await scanCollections(siteDir, { site: { routeBase: "/roles" } });
      const paths = routes.map((r) => r.route);
      expect(paths).toContain("/roles"); // site.routeBase, NOT /openings
      expect(paths).toContain("/roles/a");
      expect(paths.some((p) => p.startsWith("/openings"))).toBe(false);
    } finally {
      await rmTmpDir(siteDir);
    }

    // 3 · neither marker route nor site.routeBase ⇒ /<dirname>.
    const dirnameDir = await makeTmpDir();
    try {
      await fs.mkdir(path.join(dirnameDir, "teams"), { recursive: true });
      await fs.writeFile(path.join(dirnameDir, "teams", ".ever.yml"), "use: collection\n", "utf8");
      await fs.writeFile(path.join(dirnameDir, "teams", "a.md"), "# a", "utf8");
      const routes = await scanCollections(dirnameDir, {});
      const paths = routes.map((r) => r.route);
      expect(paths).toContain("/teams"); // /<dirname> fallback
      expect(paths).toContain("/teams/a");
    } finally {
      await rmTmpDir(dirnameDir);
    }
  });

  it("slug precedence: front-matter id wins over the filename", async () => {
    await fs.mkdir(path.join(dir, "jobs"), { recursive: true });
    await fs.writeFile(path.join(dir, "jobs", ".ever.yml"), "use: collection\nroute: /jobs/:id\n", "utf8");
    // a record whose front-matter `id` differs from its filename.
    await fs.writeFile(
      path.join(dir, "jobs", "be-eng.md"),
      "---\nid: backend-engineer\ntitle: Backend Engineer\n---\n# Backend Engineer\n",
      "utf8",
    );
    // a record with no `id` → filename slug.
    await fs.writeFile(path.join(dir, "jobs", "design-lead.md"), "---\ntitle: Design Lead\n---\n# Design Lead\n", "utf8");

    const routes = await scanCollections(dir, {});
    const paths = routes.map((r) => r.route);
    expect(paths).toContain("/jobs/backend-engineer"); // front-matter id, not the `be-eng` filename
    expect(paths).not.toContain("/jobs/be-eng");
    expect(paths).toContain("/jobs/design-lead"); // filename fallback
  });
});
