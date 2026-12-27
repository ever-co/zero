/**
 * @ever-zero/runtime · improve/loop — Observer.observe(): read the repo's committed signals → LoopSignals.
 *
 * The loop's FIRST stage (FR-014, §52 Table 26). PURE READS of data ALREADY committed in the repo —
 * no model, no network, no mutation. It folds three signal sources into the contract's
 * {@link LoopSignals}:
 *   - `.ever/traffic/` — the versioned {@link TrafficArtifact} rollup (`latest.json` or the newest
 *     `summary@<date>.json`, 012 FR-002/003/004). Per-route `requestCount` is normalised to a SHARE
 *     in [0,1] (each route's fraction of total demand) — the share-per-route the contract names.
 *   - `.ever/evals/` — golden/faithfulness {@link EvalScore}s. Accepts the three on-disk shapes the
 *     eval surfaces emit: `{ scores: EvalScore[] }`, a bare `EvalScore[]`, or a single `EvalScore`.
 *   - `.ever/traces/` — generation {@link GenerationTrace}s (or the leaner {@link GenerationTraceRef}
 *     rows) — the provenance the loop reasons over (intent, grounding, the data/model/kit triple,
 *     tier, cache, and any engagement/error/latency signal serving recorded).
 *
 * A MISSING signal dir is a vacuous read (an empty array), never an error: a fresh repo observes
 * nothing and the loop honestly proposes nothing. The read is DETERMINISTIC (files sorted) so the
 * same on-disk state yields byte-identical signals — golden-snapshot friendly.
 */

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { TrafficArtifact, Intent, RenderTier } from '../../types.js';
import type { EvalScore, GenerationTraceRef, LoopSignals, Observer } from './contracts.js';

/** Read + parse a JSON file, or null if it is absent / unreadable / unparseable (a tolerant read). */
async function readJson<T>(abs: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(abs, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** List the `*.json` files under a `.ever/<dir>/` signal root in deterministic (sorted) order. */
async function listJson(root: string): Promise<string[]> {
  try {
    return (await fs.readdir(root))
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => path.join(root, f));
  } catch {
    return [];
  }
}

/**
 * Pick the AUTHORITATIVE traffic artifact file under `.ever/traffic/`: `latest.json` when present
 * (the rollup's canonical pointer, 012), else the lexically-last `summary@<date>.json` (dates sort
 * chronologically), else any remaining `*.json`. Returns null when the dir is absent/empty.
 */
async function authoritativeTrafficFile(trafficDir: string): Promise<string | null> {
  const files = await listJson(trafficDir);
  if (files.length === 0) return null;
  const latest = files.find((f) => path.basename(f) === 'latest.json');
  if (latest) return latest;
  const summaries = files.filter((f) => path.basename(f).startsWith('summary@'));
  if (summaries.length > 0) return summaries[summaries.length - 1]!;
  return files[files.length - 1]!;
}

/** Normalise a `RenderTier` enum value (0..3) to the contract's `0 | 1 | 2 | 3` (clamped). */
function tierToContract(tier: RenderTier | number): 0 | 1 | 2 | 3 {
  const n = Number(tier);
  return (n >= 0 && n <= 3 ? n : 0) as 0 | 1 | 2 | 3;
}

/** Read the traffic rollup → per-route SHARE in [0,1] (requestCount / total). Empty when absent. */
async function observeTraffic(trafficDir: string): Promise<Array<{ route: string; share: number }>> {
  const file = await authoritativeTrafficFile(trafficDir);
  if (file === null) return [];
  const artifact = await readJson<TrafficArtifact>(file);
  const routes = artifact?.routes ?? [];
  const total = routes.reduce((sum, r) => sum + (Number(r.requestCount) || 0), 0);
  // Each route's fraction of total demand. With zero total demand every share is 0 (no division).
  return routes
    .filter((r) => typeof r.route === 'string')
    .map((r) => ({
      route: r.route,
      share: total > 0 ? (Number(r.requestCount) || 0) / total : 0,
    }));
}

/** Coerce one parsed eval document into the EvalScore rows it carries (the three accepted shapes). */
function evalRowsFrom(doc: unknown): EvalScore[] {
  const rows: unknown[] = Array.isArray((doc as { scores?: unknown })?.scores)
    ? (doc as { scores: unknown[] }).scores
    : Array.isArray(doc)
      ? (doc as unknown[])
      : doc !== null && typeof doc === 'object'
        ? [doc]
        : [];
  const out: EvalScore[] = [];
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue;
    const r = row as { scenario?: unknown; name?: unknown; score?: unknown; baseline?: unknown };
    const scenario = typeof r.scenario === 'string' ? r.scenario : typeof r.name === 'string' ? r.name : undefined;
    if (scenario === undefined || typeof r.score !== 'number') continue;
    out.push({
      scenario,
      score: r.score,
      ...(typeof r.baseline === 'number' ? { baseline: r.baseline } : {}),
    });
  }
  return out;
}

/** Read every `.ever/evals/*.json` → the flattened, deterministically-ordered EvalScore list. */
async function observeEvals(evalsDir: string): Promise<EvalScore[]> {
  const scores: EvalScore[] = [];
  for (const file of await listJson(evalsDir)) {
    scores.push(...evalRowsFrom(await readJson<unknown>(file)));
  }
  return scores;
}

/** Render a full-trace {@link Intent} ("jobs" + {team:robotics}) to a stable resolved-intent string. */
function intentToString(intent: Intent): string {
  const filters = intent.filters ?? {};
  const facets = Object.keys(filters)
    .sort()
    .map((k) => `${k}=${filters[k]}`)
    .join('&');
  const base = intent.collection ?? '';
  return facets.length > 0 ? `${base}?${facets}` : base;
}

/**
 * Map a full {@link GenerationTrace} (the runtime's serve-time trace) OR a leaner pre-resolved
 * {@link GenerationTraceRef} row to the contract's {@link GenerationTraceRef}. A full trace carries a
 * structured `intent` (an {@link Intent}) + a `groundingSnapshot` ({@link GroundingSnapshot}) + a
 * `cacheHit` ({@link CacheHit}); a ref carries the already-flattened string fields. Either resolves
 * to the same flat ref the loop reasons over. Returns null when the row lacks the data/model versions.
 */
function traceRefFrom(doc: unknown): GenerationTraceRef | null {
  if (doc === null || typeof doc !== 'object') return null;
  const t = doc as Record<string, unknown>;

  // resolvedIntent: a ref carries the string; a full trace carries a structured Intent we render.
  const intentText =
    typeof t['resolvedIntent'] === 'string'
      ? (t['resolvedIntent'] as string)
      : isIntent(t['intent'])
        ? intentToString(t['intent'] as Intent)
        : '';

  // groundingSnapshot: a ref carries the string; a full trace carries a GroundingSnapshot (its
  // dataVersion is the snapshot identity).
  const groundingRaw = t['groundingSnapshot'];
  const grounding =
    typeof groundingRaw === 'string'
      ? groundingRaw
      : groundingRaw !== null &&
          typeof groundingRaw === 'object' &&
          typeof (groundingRaw as { dataVersion?: unknown }).dataVersion === 'string'
        ? ((groundingRaw as { dataVersion: string }).dataVersion)
        : '';

  if (typeof t['dataVersion'] !== 'string' || typeof t['modelVersion'] !== 'string') return null;

  // cache: a ref carries 'hit'|'miss'; a full trace carries a CacheHit object whose `hit` flag decides.
  const cacheRaw = t['cache'];
  const cacheHitRaw = t['cacheHit'];
  const cache: 'hit' | 'miss' =
    cacheRaw === 'hit' || cacheRaw === 'miss'
      ? cacheRaw
      : cacheHitRaw !== null && typeof cacheHitRaw === 'object' && (cacheHitRaw as { hit?: unknown }).hit
        ? 'hit'
        : 'miss';

  const ref: GenerationTraceRef = {
    resolvedIntent: intentText,
    groundingSnapshot: grounding,
    dataVersion: t['dataVersion'] as string,
    modelVersion: t['modelVersion'] as string,
    kitVersion: typeof t['kitVersion'] === 'string' ? (t['kitVersion'] as string) : '',
    seed: typeof t['seed'] === 'number' ? (t['seed'] as number) : 0,
    tier: tierToContract((t['tier'] as RenderTier | number) ?? 0),
    cache,
  };
  if (typeof t['engagement'] === 'number') ref.engagement = t['engagement'] as number;
  if (typeof t['errors'] === 'number') ref.errors = t['errors'] as number;
  if (typeof t['latencyMs'] === 'number') ref.latencyMs = t['latencyMs'] as number;
  if (typeof t['userSignal'] === 'number') ref.userSignal = t['userSignal'] as number;
  return ref;
}

/** True when a value looks like a structured {@link Intent} (a full-trace intent, not a string). */
function isIntent(v: unknown): v is Intent {
  return v !== null && typeof v === 'object' && typeof (v as { locale?: unknown }).locale === 'string';
}

/** Read every `.ever/traces/*.json` → the flattened generation-trace refs (deterministic order). */
async function observeTraces(tracesDir: string): Promise<GenerationTraceRef[]> {
  const refs: GenerationTraceRef[] = [];
  for (const file of await listJson(tracesDir)) {
    const doc = await readJson<unknown>(file);
    // A trace file may hold one trace or an array of traces.
    const docs = Array.isArray(doc) ? doc : [doc];
    for (const d of docs) {
      const ref = traceRefFrom(d);
      if (ref !== null) refs.push(ref);
    }
  }
  return refs;
}

/**
 * The filesystem-backed Observer (FR-014). Reads `.ever/traffic/`, `.ever/evals/`, `.ever/traces/`
 * under `repoRoot` into {@link LoopSignals}. Pure reads of committed data — no model, no mutation.
 */
export class FsObserver implements Observer {
  private readonly everDir: string;
  constructor(private readonly repoRoot: string) {
    this.everDir = path.join(repoRoot, '.ever');
  }

  async observe(): Promise<LoopSignals> {
    const [routes, scores, traces] = await Promise.all([
      observeTraffic(path.join(this.everDir, 'traffic')),
      observeEvals(path.join(this.everDir, 'evals')),
      observeTraces(path.join(this.everDir, 'traces')),
    ]);
    return {
      traffic: { path: '.ever/traffic/', routes },
      evals: { path: '.ever/evals/', scores },
      traces,
    };
  }
}

/** Read the loop signals under `repoRoot` (the functional form of {@link FsObserver}). */
export async function observeSignals(repoRoot: string): Promise<LoopSignals> {
  return new FsObserver(repoRoot).observe();
}
