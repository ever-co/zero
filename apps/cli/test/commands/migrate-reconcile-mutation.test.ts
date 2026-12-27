/**
 * migrate-reconcile-mutation.test.ts — FR-013 schema↔CMS reconciliation + the mutation-endpoint
 * surfacing (Edge Case / Out-of-Scope), driven END-TO-END through the REAL `driveMigration` seam (boot
 * the whole Detect→Extract→Import→Map pass over an on-disk Next fixture, creds-free) — not a fresh unit
 * of a module in isolation.
 *
 * Two gaps closed:
 *   - FR-013 (AC-9): the imported CMS content model is reconciled against the extracted component
 *     schemas — EXACT field-name match, no fuzzy auto-mapping — and the gaps (CMS fields no surface
 *     consumes; schema fields no entry supplies) are surfaced in `summary.reconciliation` AND written to
 *     a reviewable `.ever/reconciliation.md`.
 *   - the `mutation-endpoint` ExtractedTool origin (previously a DEAD union member): a write/side-
 *     effecting endpoint (POST/PUT/PATCH/DELETE) in `app/**` route handlers + `pages/api` is surfaced as
 *     an `ExtractedTool{ origin: 'mutation-endpoint', reusesOldCode: false }` marked needs-owner-confirm.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { driveMigration } from "../../src/migration-orchestrator.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

/**
 * A component whose props include a field (`department`) that NO CMS entry supplies — an unmet schema
 * dependency the reconciliation must surface. It also consumes `title` (which the CMS DOES supply).
 */
async function writeComponent(dir: string): Promise<void> {
  const file = path.join(dir, "components", "JobsBoard.tsx");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    [
      `interface JobsBoardProps { title: string; department: string }`,
      `export default function JobsBoard({ title, department }: JobsBoardProps) {`,
      `  return <section><h1>{title}</h1><p>{department}</p></section>;`,
      `}`,
    ].join("\n"),
    "utf8",
  );
}

/**
 * A local CMS export whose entries carry `title` (matches the schema) + `body` (an UNMATCHED CMS field
 * no surface consumes). The reconciliation must report `body` as unmatched and `department` as unmet.
 */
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

/** A Next app-router route handler that MUTATES (POST) — a checkout endpoint (never a renderable route). */
async function writeAppRouteHandler(dir: string): Promise<void> {
  const file = path.join(dir, "app", "api", "checkout", "route.ts");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    [
      `export async function POST(req: Request) {`,
      `  const key = process.env.STRIPE_SECRET_KEY;`,
      `  return new Response("ok");`,
      `}`,
      `export async function GET() { return new Response("read"); }`,
    ].join("\n"),
    "utf8",
  );
}

/** A pages/api login handler guarded on `req.method === "POST"` (a mutation endpoint, pages convention). */
async function writePagesApiHandler(dir: string): Promise<void> {
  const file = path.join(dir, "pages", "api", "login.ts");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    [
      `export default function handler(req, res) {`,
      `  if (req.method === "POST") { return res.status(200).end(); }`,
      `  return res.status(405).end();`,
      `}`,
    ].join("\n"),
    "utf8",
  );
}

/** A GET-only reader under pages/api — must be IGNORED (not a mutation endpoint). */
async function writeReaderHandler(dir: string): Promise<void> {
  const file = path.join(dir, "pages", "api", "health.ts");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    [
      `export default function handler(req, res) {`,
      `  if (req.method === "GET") { return res.status(200).json({ ok: true }); }`,
      `  return res.status(405).end();`,
      `}`,
    ].join("\n"),
    "utf8",
  );
}

describe("driveMigration — FR-013 reconciliation + mutation-endpoint surfacing (creds-free e2e)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir); // in-place: out === cwd, so the produced facts land in `dir`
    await writeComponent(dir);
    await writeCmsExport(dir);
    await writeAppRouteHandler(dir);
    await writePagesApiHandler(dir);
    await writeReaderHandler(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("reconciles the CMS content model against the component schemas — reports the gaps (FR-013, AC-9)", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });

    const rec = run.summary.reconciliation;
    expect(rec).toBeTruthy();
    // `title` is present in BOTH the CMS entries and the schema → matched (exact name).
    expect(rec!.matched.map((m) => m.cmsField)).toContain("title");
    // `body` is a CMS field NO surface consumes → unmatched.
    expect(rec!.unmatchedCmsFields).toContain("body");
    // `department` is a schema field NO CMS entry supplies → unmet.
    expect(rec!.unmetSchemaFields).toContain("department");
    // NO fuzzy auto-mapping: a gap is reported, never silently bridged.
    expect(rec!.matched.map((m) => m.cmsField)).not.toContain("body");
  });

  it("writes a reviewable .ever/reconciliation.md FACT (never code) with the gap report", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    const recFile = run.files.find((f) => f.endsWith(".ever/reconciliation.md"));
    expect(recFile).toBeTruthy();
    const body = await fs.readFile(path.join(dir, recFile!), "utf8");
    expect(body).toContain("Schema ↔ CMS reconciliation");
    expect(body).toContain("`body`"); // an unmatched CMS field is listed
    expect(body).toContain("`department`"); // an unmet schema field is listed
    // the migration wrote ZERO application code — the invariant still holds with the new facts.
    expect(run.summary.appCodeLines).toBe(0);
  });

  it("surfaces write/mutation endpoints as ExtractedTool{origin:'mutation-endpoint'} (Edge Case)", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });

    const mutations = run.tools.filter((t) => t.origin === "mutation-endpoint");
    // BOTH the app-router POST checkout AND the pages/api POST login are surfaced.
    const routes = mutations.map((t) => t.service).sort();
    expect(routes).toContain("/api/checkout");
    expect(routes).toContain("/api/login");
    // a GET-only reader is NEVER surfaced as a mutation endpoint.
    expect(routes).not.toContain("/api/health");
    // the surfaced tool never re-uses the old handler code (FR-006/FR-015).
    for (const t of mutations) expect(t.reusesOldCode).toBe(false);
    // env refs are carried BY NAME only (Principle 9) — the checkout endpoint's STRIPE_SECRET_KEY.
    const checkout = mutations.find((t) => t.service === "/api/checkout");
    expect(checkout!.envRefs).toContain("STRIPE_SECRET_KEY");
  });

  it("marks a mutation endpoint as needs-owner-confirmation in the reviewable .ever/tools.md", async () => {
    const run = await driveMigration({
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next",
    });
    const toolsFile = run.files.find((f) => f.endsWith(".ever/tools.md"));
    expect(toolsFile).toBeTruthy();
    const body = await fs.readFile(path.join(dir, toolsFile!), "utf8");
    expect(body).toContain("mutation-endpoint");
    expect(body).toContain("needs owner confirmation");
  });

  it("is deterministic — a second run yields the identical reconciliation + mutation tools", async () => {
    const opts = {
      cwd: dir,
      agent: makeOfflineEchoAgent(),
      git: new LocalGitProvider(dir),
      detectedApp: "next" as const,
    };
    const a = await driveMigration(opts);
    const b = await driveMigration(opts);
    expect(b.summary.reconciliation).toEqual(a.summary.reconciliation);
    expect(b.tools.filter((t) => t.origin === "mutation-endpoint")).toEqual(
      a.tools.filter((t) => t.origin === "mutation-endpoint"),
    );
  });
});
