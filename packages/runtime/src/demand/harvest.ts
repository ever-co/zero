/**
 * harvest() — capture unmet demand on the request path (028, §8.1, FR-002).
 *
 * The serve-time entry point: append one `DemandEvent` to the spool, fire-and-forget. It returns
 * `void` SYNCHRONOUSLY — no awaited per-request work (like `observe`, §73.1) — so the request path
 * stays cache-first (Principle 4, NFR-006). All clustering/grounding/synthesis is the OFFLINE pass
 * (@ever-zero/plugin-self-building), never here.
 *
 * Grounding: §8.1 (harvest is a serve-time side-effect; synthesis is offline), FR-002, Principle 4.
 */

import {
  agentAbsentResource,
  lowFaithfulness,
  normalizeIntent,
  routeMiss,
  searchNoResult,
} from "./signals.js";
import { DemandSpool, type DemandSpoolSink } from "./spool.js";
import type { DemandEvent } from "./contracts.js";

/**
 * The demand harvester — a thin serve-time append wrapper over a spool. Construct ONE per runtime
 * and call the signal helpers from the routing / search / protocol / eval seams.
 */
export class DemandHarvester {
  constructor(private readonly spool: DemandSpoolSink = new DemandSpool()) {}

  /** Append one already-built event (fire-and-forget). Never throws on the request path. */
  harvest(event: DemandEvent): void {
    try {
      this.spool.append(event);
    } catch {
      // A failing spool MUST NOT break a render — harvesting is a side-effect (NFR-006).
    }
  }

  /** route-miss: a 404 / no matching manifest route at routing (§8.1). */
  harvestRouteMiss(path: string): void {
    this.harvest(routeMiss(path));
  }

  /** search-no-result: an internal search with no good result (§8.1). */
  harvestSearchNoResult(query: string): void {
    this.harvest(searchNoResult(query));
  }

  /** agent-absent-resource: an agent/MCP request for an absent resource (§8.1). */
  harvestAgentAbsentResource(resource: string): void {
    this.harvest(agentAbsentResource(resource));
  }

  /** low-faithfulness: a route exists but the data can't satisfy it (§8.1, §9.1). */
  harvestLowFaithfulness(routeOrIntent: string, score: number): void {
    this.harvest(lowFaithfulness(routeOrIntent, score));
  }

  /**
   * resolved-hit: a request that WAS satisfied, carrying the §8.1 traffic-side meta (request count /
   * tier hit-miss / generation cost). Recorded alongside the unmet signals so the offline pass sees
   * both demand and supply. Like the unmet harvests, this is fire-and-forget and never throws.
   *
   * @param intentOrRoute the route or intent that was served (normalized to the carried intent)
   * @param meta optional log-safe traffic meta (tier / cost / count) — NEVER raw PII
   * @param at ISO timestamp (defaults to now)
   */
  harvestResolvedHit(
    intentOrRoute: string,
    meta?: Readonly<Record<string, unknown>>,
    at: string = new Date().toISOString(),
  ): void {
    const event: DemandEvent = { kind: "resolved-hit", intent: normalizeIntent(intentOrRoute), at };
    if (meta !== undefined) event.meta = meta;
    this.harvest(event);
  }

  /** The underlying spool — the offline rollup drains it (never on the request path). */
  get sink(): DemandSpoolSink {
    return this.spool;
  }
}

/** Convenience: a module-level default harvester so a stage can `harvest(event)` without wiring. */
let defaultHarvester = new DemandHarvester();

/** Append one demand event to the default spool (fire-and-forget, synchronous return). */
export function harvest(event: DemandEvent): void {
  defaultHarvester.harvest(event);
}

/** The default harvester (for callers that want its signal helpers without re-constructing one). */
export function defaultDemandHarvester(): DemandHarvester {
  return defaultHarvester;
}

/** The default harvester's spool — for the offline rollup / tests to drain. */
export function defaultDemandSpool(): DemandSpoolSink {
  return defaultHarvester.sink;
}

/**
 * Replace the module-level default harvester — for tests/wiring that need an isolated or
 * file-backed default spool. Returns the harvester now in effect. By default callers never touch
 * this; the prior in-memory default is used until overridden.
 *
 * @param harvester the harvester to install as the module default
 */
export function setDefaultDemandHarvester(harvester: DemandHarvester): DemandHarvester {
  defaultHarvester = harvester;
  return defaultHarvester;
}
