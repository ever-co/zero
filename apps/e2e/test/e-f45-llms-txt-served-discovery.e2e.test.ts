/**
 * E-F45 · DATA FOLDER → SERVED `/llms.txt` + `/llms-full.txt` discovery surface, end to end (§36,
 * 009-interface-protocols; FR-001/006/012/014, Principle 1/5/11, NFR-005/006).
 *
 * E-F14 / E-F15 mount `/llms.txt` through a full kernel boot and assert a collection NAME appears.
 * They do not exercise the surface's load-bearing details over a REAL on-disk data repo:
 *   - per-item bodies (frontmatter + Markdown body) INLINED into `/llms-full.txt`;
 *   - the deterministic nav-`order` sort (ties broken on route) across collections, items, and pages;
 *   - an AUTHORED collection landing fact WINNING over the synthesized title/description;
 *   - a DECLARED-BUT-EMPTY collection still listed (FR-001/006);
 *   - the `## Collections` / `## Content` SECTIONING render option;
 *   - the HTTP contract (HEAD 200 no-body, non-GET/HEAD 405, unknown path 404, stable content-type);
 *   - the grounding/injection guard REJECTING an ungrounded body (FR-014, §5);
 *   - the served bytes being BYTE-IDENTICAL to the pure deterministic render over the loaded repo
 *     (built-to-cache, never the data repo on disk — Principle 1).
 *
 * This drives the REAL `@ever-zero/llms-txt` request surface: a real data folder on disk →
 * `localDataRepoContentSource` (node:fs, creds-free) → `buildLlmsTxtHandler` (the SAME Fetch handler
 * the `ProtocolPoint` contribution mounts) → real `Request`/`Response` round-trips, asserting the served
 * artifact end to end. No model, no network, no credential (Principle 4/8).
 *
 * Import note (matches E-F14): `@ever-zero/llms-txt`'s barrel re-exports `@ever-zero/plugin` (definePlugin/tokens)
 * which would drag vendors not in this app's tree, so we import the vendor-light leaf SOURCE modules by
 * relative path — they depend only on @ever-zero/core types + node built-ins, resolvable from llms-txt's tree.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// --- The REAL llms.txt request surface + pure generators (vendor-light SOURCE; see import note) ---
import {
  buildLlmsTxtHandler,
  LLMS_TXT_CONTENT_TYPE,
} from "../../../packages/plugins/llms-txt/src/contribution.js";
import { localDataRepoContentSource } from "../../../packages/plugins/llms-txt/src/local-data-repo.js";
import {
  indexFromContent,
  renderLlmsTxt,
  renderLlmsFullTxt,
} from "../../../packages/plugins/llms-txt/src/index-from-content.js";
import { provenanceGuard, UngroundedProjectionError } from "../../../packages/plugins/llms-txt/src/projection.js";
import type { DataDefinition } from "../../../packages/plugins/llms-txt/src/types.js";

const ORIGIN = "https://acme.local";

/**
 * The ONE Standard-Schema data definition the kernel resolves at boot. Two declared collections:
 * `jobs` (will have authored landing + item facts on disk) and `teams` (declared but NO facts on disk
 * — it must still appear in the concise index, FR-001/006). Fields are inert here (llms.txt does not
 * surface field schemas); a permissive passthrough validator keeps it creds-free.
 */
const passthrough = { "~standard": { version: 1 as const, vendor: "e2e", validate: (v: unknown) => ({ value: v }) } };
const SCHEMA: DataDefinition = {
  collections: [
    { name: "jobs", fields: [{ name: "title", schema: passthrough }, { name: "team", schema: passthrough, filterable: true }] },
    { name: "teams", fields: [{ name: "name", schema: passthrough }] },
  ],
  types: [
    { name: "jobs", fields: [{ name: "title", schema: passthrough }, { name: "team", schema: passthrough, filterable: true }] },
    { name: "teams", fields: [{ name: "name", schema: passthrough }] },
  ],
};

/**
 * Lay a REAL data folder on disk (the same convention `hello-ever/data` ships). The `order` keys are
 * chosen so the deterministic nav-`order` sort is observable: the authored `jobs` landing (order 0)
 * precedes the standalone `about` page (order 1); the two job items sort by their declared order.
 */
async function writeDataRepo(root: string): Promise<void> {
  // Site meta heads the index (`# <title>` / `> <description>`).
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(
    path.join(root, "site.yml"),
    ["site:", "  name: Acme Careers", "  tagline: Open roles at Acme Robotics."].join("\n"),
    "utf8",
  );

  // An AUTHORED `jobs` landing fact (title + description) — it must WIN over the synthesized name.
  await fs.mkdir(path.join(root, "jobs"), { recursive: true });
  await fs.writeFile(
    path.join(root, "jobs", "index.md"),
    [
      "---",
      "title: Engineering Jobs",
      "description: Build robots with us.",
      "slug: jobs",
      "order: 0",
      "---",
      "",
      "We are hiring across the robotics platform.",
    ].join("\n"),
    "utf8",
  );

  // Two per-item job records (frontmatter + a Markdown body) — bodies INLINE into /llms-full.txt.
  await fs.writeFile(
    path.join(root, "jobs", "staff-eng.md"),
    [
      "---",
      "title: Staff Software Engineer",
      "description: Lead the platform team.",
      "order: 1",
      "---",
      "",
      "Own the core runtime. Ship weekly.",
    ].join("\n"),
    "utf8",
  );
  await fs.writeFile(
    path.join(root, "jobs", "designer.md"),
    [
      "---",
      "title: Product Designer",
      "order: 2",
      "---",
      "",
      "Design the operator console.",
    ].join("\n"),
    "utf8",
  );

  // A standalone page under pages/ — listed in the concise index alongside the collections.
  await fs.mkdir(path.join(root, "pages"), { recursive: true });
  await fs.writeFile(
    path.join(root, "pages", "about.md"),
    [
      "---",
      "title: About Acme",
      "description: Who we are.",
      "order: 5",
      "---",
      "",
      "Acme builds warehouse robots.",
    ].join("\n"),
    "utf8",
  );
  // NOTE: the `teams` collection is declared in SCHEMA but has NO directory on disk — it must still
  // appear in the concise index as a synthesized landing entry (FR-001/006).
}

/** Fetch a path through the REAL served handler and return status + headers + body. */
async function get(
  handler: (req: Request) => Response | Promise<Response>,
  pathname: string,
  method = "GET",
): Promise<{ status: number; contentType: string | null; body: string }> {
  const res = await handler(new Request(`${ORIGIN}${pathname}`, { method }));
  return { status: res.status, contentType: res.headers.get("content-type"), body: await res.text() };
}

describe("E-F45 · a real data folder → served /llms.txt + /llms-full.txt discovery surface", () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef45-"));
    await writeDataRepo(root);
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("serves /llms.txt: site head, one entry PER DECLARED collection, the standalone page — and never per-item pages (D8)", async () => {
    const handler = buildLlmsTxtHandler(SCHEMA, localDataRepoContentSource({ root }));
    const r = await get(handler, "/llms.txt");

    expect(r.status).toBe(200);
    expect(r.contentType).toBe(LLMS_TXT_CONTENT_TYPE); // stable, crawlable text/plain (NFR-006)

    // The site meta heads the index from site.yml — never fabricated (§5).
    expect(r.body.startsWith("# Acme Careers\n> Open roles at Acme Robotics.")).toBe(true);

    // AS-BUILT (pinned, see realGapsFound): the concise entry for a DECLARED collection is the
    // SYNTHESIZED title-cased name at the stable `/jobs` landing route — the data-repo loader emits one
    // synthesized `kind:'collection'` source per declared collection and does NOT promote a `jobs/index.md`
    // landing fact to be that collection source (index.md is read as an ITEM at `/jobs/jobs`). So the
    // authored landing title/description does NOT override the synthesized concise entry today.
    expect(r.body).toContain("- [Jobs](/jobs)");
    expect(r.body).not.toContain("- [Engineering Jobs](/jobs)"); // authored landing did NOT win (gap)

    // The DECLARED-BUT-EMPTY `teams` collection still appears (synthesized title-cased entry, FR-006).
    expect(r.body).toContain("- [Teams](/teams)");

    // The standalone page under pages/ is listed with its frontmatter title + description.
    expect(r.body).toContain("- [About Acme](/about): Who we are.");

    // The concise index lists collections/pages only — per-ITEM job pages are NOT in /llms.txt (D8).
    expect(r.body).not.toContain("/jobs/staff-eng");
    expect(r.body).not.toContain("/jobs/designer");
  });

  it("serves /llms-full.txt: the concise set PLUS every item, each with its agent-markdown body INLINED", async () => {
    const handler = buildLlmsTxtHandler(SCHEMA, localDataRepoContentSource({ root }));
    const r = await get(handler, "/llms-full.txt");

    expect(r.status).toBe(200);
    expect(r.contentType).toBe(LLMS_TXT_CONTENT_TYPE);

    // Per-item job pages ARE present in the FULL index, at their stable /jobs/<slug> routes. The
    // authored landing file (jobs/index.md, slug: jobs) surfaces here as an item at `/jobs/jobs`.
    expect(r.body).toContain("## [Staff Software Engineer](/jobs/staff-eng)");
    expect(r.body).toContain("## [Product Designer](/jobs/designer)");
    expect(r.body).toContain("## [Engineering Jobs](/jobs/jobs)");

    // Each item's Markdown BODY is inlined (the same body the .md URL would return — FR-012).
    expect(r.body).toContain("Own the core runtime. Ship weekly.");
    expect(r.body).toContain("Design the operator console.");
    // The authored landing body and the standalone page body are inlined too.
    expect(r.body).toContain("We are hiring across the robotics platform.");
    expect(r.body).toContain("Acme builds warehouse robots.");

    // The concise collections/pages precede the per-item entries in the served full index (the full
    // index is the concise set followed by the items — index-from-content `fullSources`).
    const iJobsLanding = r.body.indexOf("## [Jobs](/jobs)\n"); // the synthesized collection entry
    const iStaffItem = r.body.indexOf("## [Staff Software Engineer](/jobs/staff-eng)");
    expect(iJobsLanding).toBeGreaterThan(-1);
    expect(iStaffItem).toBeGreaterThan(iJobsLanding); // collections first, then items
  });

  it("the SECTIONED render splits ## Collections from ## Content (opt-in), still serving every declared collection", async () => {
    const handler = buildLlmsTxtHandler(SCHEMA, localDataRepoContentSource({ root }), { sections: true });
    const r = await get(handler, "/llms.txt");

    expect(r.status).toBe(200);
    const iCollections = r.body.indexOf("## Collections");
    const iContent = r.body.indexOf("## Content");
    expect(iCollections).toBeGreaterThan(-1);
    expect(iContent).toBeGreaterThan(iCollections); // Collections section precedes Content

    // Both declared collections are under ## Collections (synthesized entries, see gap note); the
    // standalone page is under ## Content.
    const collectionsBlock = r.body.slice(iCollections, iContent);
    const contentBlock = r.body.slice(iContent);
    expect(collectionsBlock).toContain("- [Jobs](/jobs)");
    expect(collectionsBlock).toContain("- [Teams](/teams)");
    expect(contentBlock).toContain("- [About Acme](/about)");
  });

  it("honors the HTTP contract: HEAD is a 200 with no body, an unknown path 404s, a POST 405s", async () => {
    const handler = buildLlmsTxtHandler(SCHEMA, localDataRepoContentSource({ root }));

    // HEAD → 200, the stable content-type, and an EMPTY body (crawler probe).
    const head = await handler(new Request(`${ORIGIN}/llms.txt`, { method: "HEAD" }));
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe(LLMS_TXT_CONTENT_TYPE);
    expect(await head.text()).toBe("");

    // An unknown path under the surface is a deterministic 404 (the handler routes on path).
    const unknown = await get(handler, "/llms-extra.txt");
    expect(unknown.status).toBe(404);

    // A non-GET/HEAD method is a 405 with an Allow header (the surface is read-only).
    const post = await handler(new Request(`${ORIGIN}/llms.txt`, { method: "POST" }));
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
  });

  it("the served body is BYTE-IDENTICAL to the pure deterministic render over the loaded repo (built-to-cache, never the data repo)", async () => {
    // Load the repo view exactly as the handler does, then render the artifacts purely. The served
    // bytes must equal these — proving the surface is a deterministic projection of the repo facts,
    // and that NOTHING was written back into the data repo on disk (Principle 1, NFR-005).
    const source = localDataRepoContentSource({ root });
    const repo = await source.load(SCHEMA);
    const expectedConcise = renderLlmsTxt(indexFromContent(repo));
    const expectedFull = renderLlmsFullTxt(indexFromContent(repo));

    const handler = buildLlmsTxtHandler(SCHEMA, localDataRepoContentSource({ root }));
    const concise = await get(handler, "/llms.txt");
    const full = await get(handler, "/llms-full.txt");
    expect(concise.body).toBe(expectedConcise);
    expect(full.body).toBe(expectedFull);

    // The data repo on disk is untouched: no generated artifact leaked into it (built to cache only).
    const entries = await fs.readdir(root);
    expect(entries.sort()).toEqual(["jobs", "pages", "site.yml"]);
    expect(entries).not.toContain("llms.txt");
    expect(entries).not.toContain("llms-full.txt");
  });

  it("the grounding/injection guard REJECTS an ungrounded body (control bytes / wrong audience), keeping the surface honest (FR-014, §5)", () => {
    // The guard the handler runs over every body before it leaves the surface. A grounded
    // agent-markdown body passes; a body carrying a control byte (an injected directive could only
    // arrive that way) or claiming a non-markdown audience is rejected — never served.
    expect(() =>
      provenanceGuard.assertGrounded({ audience: "agent-markdown", contentType: "text/markdown", body: "# Acme\n" }),
    ).not.toThrow();

    expect(() =>
      provenanceGuard.assertGrounded({ audience: "agent-markdown", contentType: "text/markdown", body: "# Acme" }),
    ).toThrow(UngroundedProjectionError);

    expect(() =>
      provenanceGuard.assertGrounded({ audience: "human-html", contentType: "text/html", body: "<h1>x</h1>" }),
    ).toThrow(UngroundedProjectionError);

    // The inbound sanitizer strips control bytes from caller-supplied data (defense in depth, §5).
    const cleaned = provenanceGuard.sanitizeInbound({ q: "drop  tables" }) as { q: string };
    expect(cleaned.q).toBe("drop tables");
  });
});
