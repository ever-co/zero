/**
 * migration orchestrator (feature 015; `appCodeLines: 0` accounting + the
 * Detect→Extract→Import→Map decisions). These close mutants that SURVIVED the existing migrate suite:
 *
 *  - M1: `contentPathToRoute` index-stripping. A `content/<x>/index.md` (or a root `index.md`) maps to
 *        the PARENT route (`/<x>` resp. `/`), NEVER a literal `/index`. A mutant that dropped the
 *        `segs.pop()` for a trailing `index` segment survived.
 *  - M2: `migrateSlug` 48-char cap. A long name is truncated to ≤48 chars (a filesystem-safe slug). A
 *        mutant that widened the cap to 64 survived.
 *  - M3: `extractFields` `props.<field>` access branch (a NON-destructured props arg). Fields read via
 *        `props.title` MUST be extracted (markup-free). A mutant that dropped this third arm survived.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  driveMigration,
  extractFields,
  migrateSlug,
  type CmsSource,
} from "../../src/migration-orchestrator.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

describe("migrateSlug 48-char cap (M2)", () => {
  it("truncates a long name to ≤48 chars (filesystem-safe)", () => {
    const long = "a".repeat(80);
    const slug = migrateSlug(long);
    expect(slug.length).toBe(48); // capped, not the full 80
    expect(slug).toBe("a".repeat(48));
  });

  it("a name of exactly 48 chars is preserved unchanged (the boundary)", () => {
    const exact = "b".repeat(48);
    expect(migrateSlug(exact)).toBe(exact);
  });

  it("a 49-char name is cut to 48 (one past the boundary)", () => {
    expect(migrateSlug("c".repeat(49)).length).toBe(48);
  });
});

describe("extractFields reads props.<field> accesses (M3)", () => {
  it("extracts fields from a NON-destructured props arg (props.title / props.items)", () => {
    // No Props interface, no destructured arg — the ONLY signal is `props.<field>` access.
    const body =
      `export function Card(props) { return <h1>{props.title}</h1> + <ul>{props.items}</ul>; }`;
    const fields = extractFields(body);
    expect(fields).toContain("title");
    expect(fields).toContain("items");
    // markup tokens never leak in as fields.
    expect(fields).not.toContain("h1");
    expect(fields).not.toContain("ul");
  });

  it("unions props.<field> accesses with a destructured arg (both signals contribute)", () => {
    const body = `export const X = ({ heading }) => <div>{heading}{props.extra}</div>;`;
    const fields = extractFields(body);
    expect(fields).toContain("heading"); // destructured arm
    expect(fields).toContain("extra"); // props.<field> arm
  });
});

describe("contentPathToRoute strips a trailing index segment (M1)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("an imported 'index' entry maps to the ROOT route '/', never '/index'", async () => {
    // A LIVE CMS source whose entry slugs to `index` → content/index.md → route should collapse to '/'.
    const source: CmsSource = {
      kind: "fixtures",
      async entries() {
        return [
          { id: "home", slug: "index", fields: { title: "Home", body: "Welcome." } },
          { id: "p1", slug: "about", fields: { title: "About", body: "About us." } },
        ];
      },
    };
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
      sources: [source],
      imports: ["fixtures"],
    });

    // content/index.md was written ...
    await expect(fs.access(path.join(dir, "content", "index.md"))).resolves.toBeUndefined();
    // ... but its ROUTE is the root '/', NOT '/index' (the index-stripping invariant).
    expect(run.summary.routesMigrated).toContain("/");
    expect(run.summary.routesMigrated).not.toContain("/index");
    // a normal entry keeps its own route.
    expect(run.summary.routesMigrated).toContain("/about");
    // and the facts-only invariant still holds.
    expect(run.summary.appCodeLines).toBe(0);
  }, 30_000);
});
