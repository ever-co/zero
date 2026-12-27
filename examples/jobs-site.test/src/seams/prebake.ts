/**
 * Prebake seam — the §8.1 demand-aware prebake engine, as an INJECTABLE FAKE that mirrors the real
 * 012-traffic-prerender contract. CON-001: NOT a parallel prebake path — swapped for the real engine
 * behind a flag (T030) once it lands. Hot /jobs/:id pages bake to Tier-0, driven by the in-repo,
 * committed, diffable demand summary under examples/jobs-site/.ever/demand/ — NOT a vendor dashboard
 * (FR-012, §8.1).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { DemandSummary } from "../contracts.js";

export interface PrebakeSeam {
  /** Read the committed demand summary from the data repo's .ever/demand/ (the in-repo signal). */
  readDemand(repoPath: string): DemandSummary;
  /** Select which routes bake to Tier-0 from the demand head (the prebake set). */
  selectPrebakeTargets(repoPath: string, head?: number): string[];
  /** Record observed traffic so the demand summary can be rolled up (committed back to .ever/demand/). */
  recordTraffic(hits: Record<string, number>): void;
}

interface DemandFile {
  hotRoutes?: { route: string; rank: number; hits?: number }[];
}

export function createPrebakeFake(): PrebakeSeam {
  // In-memory traffic counters; a real engine rolls these up into the committed summary (§8.1).
  const observed = new Map<string, number>();

  function readDemand(repoPath: string): DemandSummary {
    const file = join(repoPath, ".ever", "demand", "summary.json");
    const parsed = JSON.parse(readFileSync(file, "utf8")) as DemandFile;
    const fromFile = (parsed.hotRoutes ?? []).map((h) => ({
      route: h.route,
      rank: h.rank,
    }));
    // Merge any recorded traffic (observed this run) into the diffable head.
    const merged = new Map<string, number>();
    for (const h of parsed.hotRoutes ?? []) merged.set(h.route, h.hits ?? 0);
    for (const [route, hits] of observed)
      merged.set(route, (merged.get(route) ?? 0) + hits);
    const ranked = [...merged.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([route], i) => ({ route, rank: i + 1 }));
    return {
      location: ".ever/demand/",
      hotRoutes: ranked.length > 0 ? ranked : fromFile,
    };
  }

  function selectPrebakeTargets(repoPath: string, head = 2): string[] {
    return readDemand(repoPath)
      .hotRoutes.slice(0, head)
      .map((h) => h.route);
  }

  function recordTraffic(hits: Record<string, number>): void {
    for (const [route, n] of Object.entries(hits))
      observed.set(route, (observed.get(route) ?? 0) + n);
  }

  return { readDemand, selectPrebakeTargets, recordTraffic };
}
