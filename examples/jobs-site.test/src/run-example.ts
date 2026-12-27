/**
 * runExample(repoPath) — the top-level acceptance harness for the self-updating jobs site (§41F).
 *
 * It loads the `examples/jobs-site/` DATA REPO (facts, no code), runs the §13.1 folder-role inference,
 * drives the importer seam to produce one versioned record per source document, and returns a `site`
 * object whose surface is exactly what `quickstart.md` calls. It WIRES the four composing-feature
 * seams (importer §24.3, runtime §24.5, prebake §8.1, self-improvement §14) — it does NOT re-implement
 * them (CON-001). The example introduces no bespoke render/cache/extraction path.
 *
 * v2 note: this is the self-updating jobs site — drop a file in → the card appears with no rebuild and
 * no deploy; leave it running → it improves into a reviewable, revertible commit. MCP projection is a
 * first-class audience.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";

import { parse as parseYaml } from "yaml";

import type {
  Audience,
  DocumentKind,
  ExtractedJobRecord,
  ExtractionRun,
  FolderContents,
  FolderMarker,
  FolderRoleInference,
  JobFields,
  JobRecord,
  MarkdownJobRecord,
  Projection,
} from "./contracts.js";
import { jobsInferencePolicy } from "./inference.js";
import { resolveIdCollisions, slugFromTitle } from "./extract-record.js";
import { createImporterFake, type Importer } from "./seams/importer.js";
import { createRuntimeFake, type RuntimeSeam } from "./seams/runtime.js";
import { createPrebakeFake, type PrebakeSeam } from "./seams/prebake.js";
import {
  createSelfImprovementFake,
  type SelfImprovementResult,
  type SelfImprovementSeam,
} from "./seams/self-improvement.js";

// ---------------------------------------------------------------------------
// The shape `quickstart.md` drives.
// ---------------------------------------------------------------------------

export interface GetResult {
  contentType: string;
  planId: string;
  body: string;
  cards: JobFields[];
  /** detail-route convenience: the single job's fields surfaced at the top level. */
  salary?: JobFields["salary"];
  structuredData?: "JobPosting";
  canonicalShared: boolean;
  cacheHit: boolean;
  cacheKey: string;
}

export interface GetOptions {
  audience?: Audience;
  visitorClass?: string;
}

export interface Site {
  routes: string[];
  collection: {
    records: JobRecord[];
    recordFrom(sourceDocument: string): ExtractedJobRecord;
  };
  appCodeLineCount: number;
  lastExtraction: ExtractionRun;
  dataVersion: string;
  inference: { forFolder(folder: string): FolderRoleInference };
  get(route: string, opts?: GetOptions): Promise<GetResult>;
  onPush(
    scope: import("./contracts.js").DataPushScope,
  ): Promise<import("./contracts.js").InvalidationResult>;
  editRecord(id: string, patch: Partial<JobFields>): Promise<void>;
  removeRecord(id: string): Promise<void>;
  addDocument(pdfPath: string): Promise<ExtractedJobRecord>;
  simulateTraffic(hits: Record<string, number>): Promise<void>;
  runSelfImprovement(opts?: { evalsPassed?: boolean }): Promise<SelfImprovementResult>;
  read(relPath: string): unknown;
  project(
    route: string,
    opts: { intent: string; seed: number; dataVersion: string },
  ): Promise<Projection>;
}

// ---------------------------------------------------------------------------
// Repo loading helpers (read FACTS; never execute anything in the data repo).
// ---------------------------------------------------------------------------

function kindOf(filename: string): DocumentKind {
  const ext = extname(filename).toLowerCase();
  if (ext === ".md") return "markdown-frontmatter";
  if (ext === ".pdf") return "pdf";
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp"].includes(ext)) return "image";
  if (ext === ".txt") return "prose";
  return "other";
}

function readFolderContents(jobsDir: string): FolderContents {
  const kinds = new Set<DocumentKind>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry.startsWith(".")) continue; // skip .ever.yml etc.
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.endsWith(".schema.yaml") || entry.endsWith(".yml")) continue;
      kinds.add(kindOf(entry));
    }
  };
  walk(jobsDir);

  let marker: FolderMarker | undefined;
  const markerFile = join(jobsDir, ".ever.yml");
  if (existsSync(markerFile)) {
    const raw = parseYaml(readFileSync(markerFile, "utf8")) as Record<
      string,
      unknown
    >;
    marker = {
      ...(raw["use"] ? { use: raw["use"] as FolderMarker["use"] } : {}),
      ...(raw["route"] ? { route: String(raw["route"]) } : {}),
      ...(raw["item schema"]
        ? { itemSchema: String(raw["item schema"]) }
        : {}),
      ...(raw["describe"] ? { describe: String(raw["describe"]) } : {}),
    };
  }
  return { folder: "./jobs/", kinds: [...kinds], ...(marker ? { marker } : {}) };
}

/** Parse a front-matter Markdown job into a MarkdownJobRecord (zero-config, §13.1). */
function readMarkdownJob(mdPath: string): MarkdownJobRecord {
  const text = readFileSync(mdPath, "utf8");
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const front = fm ? (parseYaml(fm[1]!) as Record<string, unknown>) : {};
  const body = fm ? fm[2]!.trim() : text.trim();
  const fields: JobFields = {
    title: String(front["title"] ?? "Untitled"),
    location: String(front["location"] ?? ""),
    team: String(front["team"] ?? ""),
    seniority: (front["seniority"] as JobFields["seniority"]) ?? "mid",
    salary: (front["salary"] as JobFields["salary"]) ?? null,
    description: body,
    applyUrl: String(front["applyUrl"] ?? ""),
    ...(front["postedAt"]
      ? { postedAt: String(front["postedAt"]) }
      : {}),
  };
  return { id: slugFromTitle(fields.title), source: "markdown", fields };
}

/** Count lines of application/rendering code in the data repo — MUST be 0 (FR-020). */
function countAppCode(repoPath: string): number {
  let count = 0;
  const codeExt = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules") continue;
      if (entry === ".ever") continue; // framework-owned folder (not application code)
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (codeExt.has(extname(entry))) {
        count += readFileSync(full, "utf8").split(/\r?\n/).length;
      }
    }
  };
  walk(repoPath);
  return count;
}

function hashRecords(records: JobRecord[]): string {
  const h = createHash("sha256");
  for (const r of [...records].sort((a, b) => a.id.localeCompare(b.id))) {
    h.update(JSON.stringify({ id: r.id, fields: r.fields }));
  }
  return `sha256:${h.digest("hex").slice(0, 16)}`;
}

function cacheKeyString(k: object): string {
  return Object.entries(k as Record<string, unknown>)
    .map(([key, v]) => `${key}=${v}`)
    .join("&");
}

// ---------------------------------------------------------------------------
// runExample — wire inference + the four seams into the `site` surface.
// ---------------------------------------------------------------------------

export async function runExample(repoPath: string): Promise<Site> {
  const jobsDir = join(repoPath, "jobs");
  const incomingDir = join(jobsDir, "_incoming");

  const importer: Importer = createImporterFake();
  const runtime: RuntimeSeam = createRuntimeFake();
  const prebake: PrebakeSeam = createPrebakeFake();
  const selfImprovement: SelfImprovementSeam = createSelfImprovementFake();

  // 1) Folder-role inference (the §13.1 net-new rule).
  const contents = readFolderContents(jobsDir);
  const inference = jobsInferencePolicy.infer(contents);

  // 2) Zero-config Markdown records.
  const mdRecords: JobRecord[] = readdirSync(jobsDir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => readMarkdownJob(join(jobsDir, f)));

  // 3) Schema-first extraction of the _incoming PDFs → one versioned record per document (§24.3).
  const lastExtraction: ExtractionRun = existsSync(incomingDir)
    ? importer.extractFolder(incomingDir)
    : { folder: incomingDir, records: [], diff: { autoWritten: 0, flaggedForReview: 0, review: [] } };

  // Collision-safe id assignment (Principle 11). GOVERNANCE (spec Clarifications #4): the canonical
  // rule is a DETERMINISTIC source-stem suffix + a collision flag — the first occurrence keeps the
  // base slug, later same-title docs get `<base>-<stem>` and are flagged. See resolveIdCollisions.
  const records: JobRecord[] = resolveIdCollisions([
    ...mdRecords,
    ...lastExtraction.records,
  ]);

  let dataVersion = hashRecords(records);

  const recordById = (id: string): JobRecord | undefined =>
    records.find((r) => r.id === id);

  // simple per-(cacheKey) memo to model cache hits for personalization (§56, FR-024).
  const cache = new Set<string>();

  const site: Site = {
    routes: ["/jobs", "/jobs/:id"],
    collection: {
      records,
      recordFrom(sourceDocument: string): ExtractedJobRecord {
        const rec = records.find(
          (r) =>
            r.source === "extracted" &&
            r.provenance.sourceDocument === sourceDocument,
        );
        if (!rec || rec.source !== "extracted") {
          throw new Error(`no extracted record from ${sourceDocument}`);
        }
        return rec;
      },
    },
    appCodeLineCount: countAppCode(repoPath),
    lastExtraction,
    get dataVersion() {
      return dataVersion;
    },
    inference: {
      forFolder(_folder: string): FolderRoleInference {
        return inference;
      },
    },

    async get(route: string, opts: GetOptions = {}): Promise<GetResult> {
      const audience = opts.audience ?? "human-html";
      const visitorClass = opts.visitorClass ?? "anon";
      const req = runtime.resolve(route, audience, visitorClass);
      const isDetail = req.route === "/jobs/:id";
      const detailId = isDetail ? route.split("/").pop()! : undefined;
      const planRecords = isDetail
        ? records.filter((r) => r.id === detailId)
        : records;
      const plan = runtime.plan(req.route, planRecords);
      const projection = runtime.project(plan, audience);
      const key = cacheKeyString(runtime.cacheKeyFor(req, dataVersion));
      const cacheHit = cache.has(key);
      cache.add(key);
      const single = planRecords[0]?.fields;
      const contentType =
        audience === "agent-md"
          ? "text/markdown"
          : audience === "agent-json" || audience === "mcp"
            ? "application/json"
            : "text/html";
      return {
        contentType,
        planId: plan.planId,
        body: projection.body,
        cards: planRecords.map((r) => r.fields),
        ...(single ? { salary: single.salary } : {}),
        ...(projection.structuredData
          ? { structuredData: projection.structuredData }
          : {}),
        canonicalShared: runtime.renderPolicy.canonicalShared(req),
        cacheHit,
        cacheKey: key,
      };
    },

    async onPush(scope) {
      const result = runtime.invalidateOnPush(scope);
      if (result.recomputedJobsDataVersion) dataVersion = hashRecords(records);
      return result;
    },

    async editRecord(id: string, patch: Partial<JobFields>): Promise<void> {
      const rec = recordById(id);
      if (!rec) throw new Error(`no record ${id}`);
      rec.fields = { ...rec.fields, ...patch };
    },

    async removeRecord(id: string): Promise<void> {
      const i = records.findIndex((r) => r.id === id);
      if (i >= 0) records.splice(i, 1);
    },

    async addDocument(pdfPath: string): Promise<ExtractedJobRecord> {
      const rec = importer.extractDocument(pdfPath);
      records.push(rec);
      lastExtraction.records.push(rec);
      return rec;
    },

    async simulateTraffic(hits: Record<string, number>): Promise<void> {
      prebake.recordTraffic(hits);
    },

    async runSelfImprovement(
      opts: { evalsPassed?: boolean } = {},
    ): Promise<SelfImprovementResult> {
      const prebakeTargets = prebake.selectPrebakeTargets(repoPath);
      return selfImprovement.run({
        prebakeTargets,
        evalsPassed: opts.evalsPassed ?? true,
      });
    },

    read(relPath: string): unknown {
      const full = join(repoPath, relPath);
      if (relPath.replace(/\\/g, "/").includes(".ever/demand")) {
        return prebake.readDemand(repoPath);
      }
      if (existsSync(full) && statSync(full).isDirectory()) {
        return readdirSync(full);
      }
      return existsSync(full) ? readFileSync(full, "utf8") : undefined;
    },

    async project(
      route: string,
      projOpts: { intent: string; seed: number; dataVersion: string },
    ): Promise<Projection> {
      // Deterministic: a fixed (intent, dataVersion, seed) yields a reproducible projection (FR-021).
      void projOpts;
      const req = runtime.resolve(route, "human-html", "anon");
      const isDetail = req.route === "/jobs/:id";
      const planRecords = isDetail
        ? records.filter((r) => r.id === route.split("/").pop())
        : records;
      const plan = runtime.plan(req.route, planRecords);
      return runtime.project(plan, "human-html");
    },
  };

  return site;
}
