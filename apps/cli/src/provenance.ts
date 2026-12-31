/**
 * provenance — read a render's {@link GenerationTrace} and resolve its `SourceRef[]` lineage into the
 * machine-readable provenance `0 why <url>` reports (FR-015, NFR-006; §15.2, §70.5).
 *
 * `why` is READ-ONLY by construction: this module only READS the on-disk trace sink and the data repo
 * — it appends nothing, writes nothing, and opens no write path. The runtime writes a trace for EVERY
 * response (hit or miss, §15.2); the persistent sink ({@link DiskTraceSink}) is the durable swap-in for
 * the runtime's in-memory `InMemoryTraceSink` so a later, separate `0 why` process can read it back.
 *
 * The trace's `groundingSnapshot.sources` are `GroundingRef[]` (the SourceRefs the response drew on);
 * we bucket them into facts / skills / data-sources by their `uri`+`kind` and surface the
 * data/model/kit version triple — grounded provenance, never invented (Principle 5).
 */

import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { resolveRef } from "isomorphic-git";
import type { GenerationTrace, GroundingRef } from "@ever-zero/runtime";
import { RenderTier } from "@ever-zero/runtime";

/** The on-disk trace log location (JSONL, append-only; written by the runtime's persist tail). */
export const TRACE_LOG = path.join(".ever", "traces", "render-traces.jsonl");

/**
 * One on-disk trace row: a {@link GenerationTrace} keyed by the `route` (the URL path) it rendered.
 * The runtime records the route alongside the trace so `0 why <url>` can find the trace for a URL —
 * the bare `GenerationTrace` carries the intent but not the literal request path it served.
 */
export interface TraceRow {
  /** The rendered URL path this trace explains (e.g. `/pricing`, `/products/42`). */
  readonly route: string;
  /** The replayable generation trace (§15.2). */
  readonly trace: GenerationTrace;
  /** Repository coordinates at render time. Absent for older logs and unversioned projects. */
  readonly source?: { readonly revision: string; readonly filepath: string };
}

/** The content version recorded by the local route renderer. */
export function dataVersionOf(body: string): string {
  return "sha256:" + createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16);
}

/** Pin the revision before generating a response. Inspection checks the actual bytes separately. */
export async function renderSource(cwd: string, dir: string, source: string): Promise<TraceRow["source"]> {
  if (!source) return undefined;
  try {
    const revision = await resolveRef({ fs: nodeFs, dir: cwd, ref: "HEAD" });
    const filepath = path.join(dir || "", source).split(path.sep).join("/");
    return { revision, filepath };
  } catch {
    return undefined;
  }
}

/**
 * A durable, append-only trace sink the runtime writes through and `0 why` reads back. The default
 * runtime `InMemoryTraceSink` is process-local (good for replay within one serve); this persists each
 * trace as one JSON line under `.ever/traces/` so a SEPARATE `0 why` invocation can resolve provenance.
 * Writing a trace MUST NOT fail the response (§15.2): {@link write} swallows IO errors.
 */
export class DiskTraceSink {
  constructor(private readonly cwd: string) {}

  /** Append one `{ route, trace }` row as a JSON line. Best-effort: an IO error never throws. */
  async write(row: TraceRow): Promise<void> {
    const file = path.join(this.cwd, TRACE_LOG);
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.appendFile(file, JSON.stringify(row) + "\n", "utf8");
    } catch {
      /* a trace write MUST NOT fail the response (§15.2). */
    }
  }
}

/** Normalize a URL/route for matching: strip the origin + query/hash, collapse a trailing slash. */
export function normalizeRoute(url: string): string {
  let route = url.trim();
  // Drop scheme+host if a full URL was given (`https://example.com/pricing` → `/pricing`).
  const schemeMatch = /^[a-z][a-z0-9+.-]*:\/\/[^/]+(\/.*)?$/i.exec(route);
  if (schemeMatch) route = schemeMatch[1] ?? "/";
  // Drop query + fragment.
  route = route.split(/[?#]/)[0] ?? route;
  if (route.length === 0) route = "/";
  if (!route.startsWith("/")) route = "/" + route;
  // Collapse a single trailing slash (but keep the root "/").
  if (route.length > 1 && route.endsWith("/")) route = route.slice(0, -1);
  return route;
}

/** Read every persisted trace row (most recent last). Tolerates a missing log → no rows. */
export async function readTraceLog(cwd: string): Promise<TraceRow[]> {
  const file = path.join(cwd, TRACE_LOG);
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    return []; // no trace log yet → nothing to explain.
  }
  const rows: TraceRow[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<TraceRow>;
      const sources = parsed?.trace?.groundingSnapshot?.sources;
      if (typeof parsed?.route === "string" && parsed.trace && Array.isArray(sources) &&
          sources.every((s) => typeof s?.uri === "string" && typeof s.kind === "string")) {
        rows.push({ route: parsed.route, trace: parsed.trace, ...(parsed.source ? { source: parsed.source } : {}) });
      }
    } catch {
      /* a corrupt line is skipped — a read MUST NOT fail because one row is malformed. */
    }
  }
  return rows;
}

/**
 * Find the MOST RECENT trace whose recorded route matches `url` (normalized). Returns `null` when no
 * trace explains the URL (a fresh repo, or a URL never rendered) — `why` reports that distinctly.
 */
export async function findTraceForUrl(cwd: string, url: string): Promise<GenerationTrace | null> {
  return (await findRender(cwd, url))?.trace ?? null;
}

/** An omitted route means the last recorded response, including a non-root page. */
export async function findRender(cwd: string, url?: string): Promise<TraceRow | null> {
  const want = url === undefined ? undefined : normalizeRoute(url);
  const rows = await readTraceLog(cwd);
  // Most recent wins (the log is append-only, so the last matching row is the latest serve).
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (want === undefined || normalizeRoute(row.route) === want) return row;
  }
  return null;
}

/**
 * Classify ONE grounding source by its `kind` into the provenance bucket it belongs to:
 *   - `rag`/`query` rows are DATA SOURCES (a connected source the render drew on);
 *   - a `collection` source under `.ever/skills/` is a SKILL (taught behaviour);
 *   - every other `collection`/`asset` source is a FACT (a content/data-repo file).
 * The `uri` is the provenance pointer (e.g. `jobs/senior-rust.md#frontmatter`) carried verbatim.
 */
export type ProvenanceBucket = "fact" | "skill" | "dataSource";

export function bucketForSource(ref: GroundingRef): ProvenanceBucket {
  if (ref.kind === "rag" || ref.kind === "query") return "dataSource";
  // A skill lives under `.ever/skills/` (the taught-behaviour folder); everything else is a fact file.
  if (/(^|\/)\.ever\/skills\//.test(ref.uri) || /(^|\/)skills\//.test(ref.uri)) return "skill";
  return "fact";
}

/** The machine-readable provenance contract `0 why <url>` returns (read-only; nothing invented). */
export interface Provenance {
  /** The URL this provenance explains (the normalized route). */
  url: string;
  /** READ-ONLY by construction (FR-015): `why` appends/writes nothing. */
  readonly readOnly: true;
  /** True when a trace was found for the URL; false when none explains it (then buckets are empty). */
  found: boolean;
  /** The fact files (content/data-repo sources) the render drew on. */
  facts: string[];
  /** The taught skills (`.ever/skills/…`) the render drew on. */
  skills: string[];
  /** The connected data sources (RAG passages / query rows) the render drew on. */
  dataSources: string[];
  /** The data / model / kit version triple the trace pinned (§13.1). */
  triple: { dataVersion: string | null; modelVersion: string | null; kitVersion: string | null };
  /** The render tier the trace recorded (e.g. "TemplateFill") — surfaced for the explanation. */
  tier: string | null;
  /** The cache-hit layer the trace recorded ("l1" | "l2" | "miss"), or null when unexplained. */
  cacheHit: string | null;
  /** A human note when no trace explained the URL (otherwise absent). */
  note?: string;
}

/** The empty provenance returned when no trace explains a URL — still read-only, never invented. */
export function emptyProvenance(url: string): Provenance {
  return {
    url: normalizeRoute(url),
    readOnly: true,
    found: false,
    facts: [],
    skills: [],
    dataSources: [],
    triple: { dataVersion: null, modelVersion: null, kitVersion: null },
    tier: null,
    cacheHit: null,
    note: "no render trace found for this URL — render it (`0 dev`/`0 build`) so a trace is recorded, then `0 why` can explain it.",
  };
}

/**
 * Project a {@link GenerationTrace} into the machine-readable {@link Provenance}: bucket every grounding
 * `SourceRef` into facts / skills / data-sources and surface the data/model/kit triple + tier + cache
 * layer. Pure + deterministic (no IO) — {@link explainUrl} does the read and feeds this.
 */
export function projectProvenance(url: string, trace: GenerationTrace): Provenance {
  const facts: string[] = [];
  const skills: string[] = [];
  const dataSources: string[] = [];
  for (const ref of trace.groundingSnapshot.sources) {
    const bucket = bucketForSource(ref);
    if (bucket === "skill") skills.push(ref.uri);
    else if (bucket === "dataSource") dataSources.push(ref.uri);
    else facts.push(ref.uri);
  }
  return {
    url: normalizeRoute(url),
    readOnly: true,
    found: true,
    facts,
    skills,
    dataSources,
    triple: {
      dataVersion: trace.dataVersion,
      modelVersion: trace.modelVersion,
      kitVersion: trace.kitVersion,
    },
    tier: RenderTier[trace.tier] ?? String(trace.tier),
    cacheHit: trace.cacheHit,
  };
}

/**
 * Resolve the provenance of a rendered URL from the on-disk trace log: find the most recent matching
 * trace and project its grounding `SourceRef[]` into the reviewable buckets. READ-ONLY (FR-015): reads
 * the trace log + nothing else; returns {@link emptyProvenance} when no trace explains the URL.
 */
export async function explainUrl(cwd: string, url: string): Promise<Provenance> {
  const trace = await findTraceForUrl(cwd, url);
  return trace === null ? emptyProvenance(url) : projectProvenance(url, trace);
}
