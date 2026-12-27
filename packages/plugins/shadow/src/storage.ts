/**
 * @ever-zero/shadow · storage.ts — the unstorage-backed runtime store (014-shadow-mode; T032).
 *
 * Persists the learning corpus, the parity TIME-SERIES, the route catalog, and the last-good shadow
 * renders through an INJECTED unstorage `Storage` (memory in tests; FS/Redis/CF-KV in production —
 * plan "Storage"). Two HARD rules:
 *   1. NEVER the data repo (NFR-002) — this surface exposes no `.ever/` writer at all; everything is
 *      a runtime artifact. (Only the cut-over controller writes CONFIRMED FACTS to `.ever/`, via the
 *      runtime git seam — T045, deferred.)
 *   2. Per-tenant scoping (FR-015) — every key is prefixed `shadow:<tenantId>:…`, so two tenants
 *      sharing one driver can NEVER join each other's corpus/parity/routes.
 *
 * unstorage is a legitimate plugin dependency (Appendix L.4); core stays free of it (Principle 8).
 */

import { createStorage, type Storage } from "unstorage";
import memoryDriver from "unstorage/drivers/memory";
import type {
  RequestResponsePair,
  ParityScore,
  LearnedRoute,
  LearningCorpus,
  ShadowRender,
  UpstreamCall,
} from "@ever-zero/core/shadow";

/** Options for {@link createShadowStorage}. The `driver` is injectable so the same code runs on
 *  memory/FS/Redis/CF-KV; in tests a memory driver is passed (or defaulted). */
export interface ShadowStorageOptions {
  /** The tenant this handle is scoped to (its key prefix). REQUIRED — isolation boundary (FR-015). */
  readonly tenantId: string;
  /** An injected unstorage instance. Defaults to an in-process memory store (creds-free). */
  readonly driver?: Storage;
}

/**
 * The runtime store the shadow loop persists through. Deliberately has NO data-repo writer (NFR-002):
 * `writeDataRepo`/`commitToRepo` do not exist on this surface (asserted by T020).
 */
export interface ShadowStorage {
  /** Persist one PII-stripped pair (+ its associated upstream calls) into the tenant's corpus. */
  putPair(pair: RequestResponsePair, upstreamCalls?: UpstreamCall[]): Promise<void>;
  /** Read back the full corpus for a tenant (pairs + upstream calls + count). */
  getCorpus(tenantId: string): Promise<LearningCorpus>;
  /** Append one parity score to the per-route TIME-SERIES (never overwrites — FR-010/FR-018). */
  appendParity(score: ParityScore): Promise<void>;
  /** Read the per-route parity series (chronological). */
  getParitySeries(tenantId: string, routePattern: string): Promise<ParityScore[]>;
  /** Upsert a learned route into the catalog. */
  putRoute(route: LearnedRoute): Promise<void>;
  /** List the learned-route catalog for a tenant. */
  getRoutes(tenantId: string): Promise<LearnedRoute[]>;
  /** Cache the last-good shadow render for a route (the R4 origin-down fallback source). */
  putRender(render: ShadowRender): Promise<void>;
  /** Read the last-good render for a route, if any. */
  getRender(tenantId: string, routePattern: string): Promise<ShadowRender | undefined>;
}

/** The per-tenant key namespace. Every key starts with this so tenants never collide (FR-015). */
function ns(tenantId: string): string {
  // Encode the tenant so a `:` inside an id can never let one tenant's prefix masquerade as another.
  return `shadow:${encodeURIComponent(tenantId)}`;
}

/** A stable, filesystem/redis-safe key fragment from an arbitrary route pattern. */
function keyForRoute(routePattern: string): string {
  return encodeURIComponent(routePattern);
}

export function createShadowStorage(opts: ShadowStorageOptions): ShadowStorage {
  if (typeof opts.tenantId !== "string" || opts.tenantId.length === 0) {
    throw new TypeError("@ever-zero/shadow: createShadowStorage requires a non-empty tenantId (FR-015).");
  }
  const store: Storage = opts.driver ?? createStorage({ driver: memoryDriver() });

  async function listValues<T>(tenantId: string, kind: string): Promise<T[]> {
    const base = `${ns(tenantId)}:${kind}:`;
    const keys = await store.getKeys(base);
    const out: T[] = [];
    for (const k of keys) {
      const v = (await store.getItem(k)) as T | null;
      if (v !== null) out.push(v);
    }
    return out;
  }

  return {
    async putPair(pair, upstreamCalls = []) {
      // A pair MUST be tenant-scoped to THIS handle's tenant — never write across tenants (FR-015).
      if (pair.tenantId !== opts.tenantId) {
        throw new Error(
          `@ever-zero/shadow: refusing to persist a pair for tenant "${pair.tenantId}" via a "${opts.tenantId}" store (FR-015 tenant isolation).`,
        );
      }
      await store.setItem(`${ns(pair.tenantId)}:pair:${encodeURIComponent(pair.id)}`, pair);
      for (const call of upstreamCalls) {
        await store.setItem(`${ns(call.tenantId)}:upstream:${encodeURIComponent(call.id)}`, call);
      }
    },

    async getCorpus(tenantId) {
      const pairs = await listValues<RequestResponsePair>(tenantId, "pair");
      const upstreamCalls = await listValues<UpstreamCall>(tenantId, "upstream");
      return { tenantId, originId: "", pairCount: pairs.length, pairs, upstreamCalls };
    },

    async appendParity(score) {
      const key = `${ns(score.tenantId)}:parity:${keyForRoute(score.routePattern)}`;
      const series = ((await store.getItem(key)) as ParityScore[] | null) ?? [];
      series.push(score);
      await store.setItem(key, series);
    },

    async getParitySeries(tenantId, routePattern) {
      const key = `${ns(tenantId)}:parity:${keyForRoute(routePattern)}`;
      return ((await store.getItem(key)) as ParityScore[] | null) ?? [];
    },

    async putRoute(route) {
      await store.setItem(`${ns(route.tenantId)}:route:${keyForRoute(route.routePattern)}`, route);
    },

    async getRoutes(tenantId) {
      return listValues<LearnedRoute>(tenantId, "route");
    },

    async putRender(render) {
      await store.setItem(`${ns(render.tenantId)}:render:${keyForRoute(render.routePattern)}`, render);
    },

    async getRender(tenantId, routePattern) {
      const key = `${ns(tenantId)}:render:${keyForRoute(routePattern)}`;
      return ((await store.getItem(key)) as ShadowRender | null) ?? undefined;
    },
  };
}
