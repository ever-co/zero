/**
 * Contract: the DeployTarget provider socket (core-owned, vendor-free).
 *
 * This is the typed interface that lives in `@ever-zero/core` and that every
 * `packages/plugins/deploy-*` plugin implements. The core carries NO vendor
 * dependency; host-specific code lives only in the plugins (§65.3 Listing 15,
 * NFR-007). Selected by a `DeployTargetRef` token in `ever.yml` with cardinality
 * "exactly one wins" per environment (§32 Table 15, §72.6). Deploy is a packaging
 * concern over the fixed Nitro/h3 substrate — nothing architectural (§15.3, §N.2).
 *
 * Trace: FR-001..FR-015, NFR-001..NFR-008; §15.3, §37/Table 19, §72.6, §8.1, §N.2,
 * §31 Listing 14, Appendix L.1/L.4/L.5, Refs 11/22/23.
 */

import type { ProviderRef } from "@ever-zero/plugin"; // typed-token machinery (001-plugin-kernel)

/**
 * The provider token. One DeployTarget wins per environment (§32, §72.6).
 *
 * AS-SHIPPED ALIGNMENT (this file is the M0/M3 TARGET contract; the code reaches it via an adapter):
 *  - The token is currently minted in `@ever-zero/plugin` (`packages/plugin/src/tokens.ts`):
 *      `export const DeployTargetRef = defineToken<DeployTarget>('ever.deploy')` — stable id
 *      `ever.deploy`, frozen, phantom-typed (a mistyped token is a COMPILE error).
 *  - The interface that token points at is, for now, the LOOSE structural placeholder in
 *      `@ever-zero/plugin` (`packages/plugin/src/capabilities.ts`):
 *      `interface DeployTarget { deploy?(artifact: unknown, opts?: unknown): Promise<void> | void }`.
 *  - The RICH `DeployTarget` interface below is mirrored per plugin
 *      (`deploy-node/src/deploy-target.ts`, `deploy-vercel/src/contract.ts` as `DeployTargetContract`,
 *      `deploy-cloudflare/src/contract.ts` as `DeployTarget`) and adapted onto the loose token via a
 *      `toSocket(...)` adapter in each plugin's `index.ts`. TODO(M0): migrate this rich contract into
 *      `@ever-zero/core`, retype `DeployTargetRef` to it, and drop the adapters + mirrors (spec FR-019).
 */
export declare const DeployTargetRef: ProviderRef<DeployTarget>;

/** Ever Zero render tier → host primitive mapping (§37 Table 19, §15.3, §N.2). */
export interface TierMapping {
  tier0:
    | { kind: "vercel-static-output" } // §15.3 b
    | { kind: "cf-static-assets" } // §15.3 c
    | { kind: "node-static-dir" }; // §15.3 d
  tier1:
    | { kind: "vercel-isr"; usesDataCache: true } // §15.3 b
    | { kind: "cf-workers-kv"; holdsSemanticCache: true } // §15.3 c
    | { kind: "redis" } // §15.3 d
    | { kind: "disk" }; // §15.3 d
  /** Where the request pipeline runs on this host (§N.2). */
  pipeline: "fluid-compute" | "cf-worker" | "long-running-process";
}

/** unstorage drivers, chosen per deploy; the cache itself is orthogonal (§72.6, §10, L.4). */
export type CacheDriverChoice = "memory" | "fs" | "redis" | "cf-kv";

/** Bun/Deno reachable as PRESETS, never separate packages (FR-007, §72.6). */
export type DeployPreset = "node-server" | "bun" | "deno-server" | "deno-deploy";

/** Least-privilege resources the target needs; secrets are NAMES only (Principle 9, FR-014). */
export interface HostResourceNeeds {
  network?: string[];
  secrets?: string[]; // e.g. ["VERCEL_TOKEN"], ["CF_API_TOKEN", "CF_ZONE_ANALYTICS_TOKEN"]
  filesystem?: string[];
}

/** The deployable snapshot — built from committed data + traffic only (FR-013, §N.2). */
export interface BuildArtifact {
  readonly tier0Routes: ReadonlyArray<{ route: string; html: string }>;
  readonly runtimeBundleRef: string; // web-standard Nitro build output, runtime-agnostic
  readonly dataVersion: string;
  readonly trafficVersion: string;
  readonly builtFromRepoOnly: true; // INVARIANT: no production DB at build (Principle 4)
}

/** In-repo committed demand summary — the DEFAULT signal on every target (§8.1, FR-010). */
export interface TrafficSummary {
  readonly version: string;
  readonly routes: ReadonlyArray<{
    route: string;
    demand: number;
    recency: number;
    tierHits: number;
    genCost: number;
  }>;
  readonly source: "in-repo-log";
}

/** Optional host-analytics enrichment, normalised into the SAME in-repo summary (FR-011, §8.1). */
export interface TrafficIngestAdapter {
  readonly hostSource: "vercel-analytics" | "cf-zone-analytics";
  /** CF zone analytics requires a custom domain + token; UNAVAILABLE on *.workers.dev (§15.3 c). */
  readonly requiresCustomDomain?: boolean;
  ingest(ctx: DeployContext): Promise<Array<Partial<TrafficSummary["routes"][number]>>>;
}

export interface DeployContext {
  readonly artifact: BuildArtifact;
  readonly env: string; // exactly one target wins per environment
  readonly preset: DeployPreset;
  readonly cache: { driver: CacheDriverChoice }; // resolved via the orthogonal CacheProvider
  readonly secrets: { resolve(name: string): Promise<string> }; // by-name only, never ever.yml
  readonly grants: HostResourceNeeds; // what the kernel actually granted
  readonly traffic: TrafficSummary; // read-only to the target (runtime owns the prebake decision)
  readonly source: "cli" | "console"; // 0 deploy and /deploy share this code path (FR-012)
  /**
   * The git ref to build/deploy, when one was chosen (Ever One parity R151, spec 012 §4) — a branch,
   * `refs/heads/…`, `refs/tags/…`, `refs/pull/<n>/head|merge`, `refs/merge-requests/<n>/head` or a
   * sha. A preview deploy with a ref gets its OWN host on a target that supports it (Ever One:
   * `<project>-<ref>.sites.example`); absent = the environment's own alias. Additive + optional, so every
   * existing target is unaffected.
   */
  readonly ref?: string;
}

export interface DeployResult {
  readonly url: string; // stable, crawlable host URL (NFR-006)
  readonly target: string; // resolved DeployTargetRef name
  readonly tierMapping: TierMapping; // what mapped where
}

/**
 * The provider every deploy-* plugin implements (FR-001).
 * `deploy()` runs in the `deploy` lifecycle hook (kind: sequential — §31 Listing 14).
 */
export interface DeployTarget {
  readonly name: string; // "node" | "vercel" | "cloudflare" | ...
  readonly tiers: TierMapping;
  readonly cacheDriver: CacheDriverChoice;
  readonly needs: HostResourceNeeds;
  readonly trafficIngest?: TrafficIngestAdapter;

  /**
   * Package the built artifact for this host and ship it.
   * MUST NOT reach a production DB (FR-013). MUST preserve projection determinism (NFR-002):
   * the same (intent, data-version, seed) yields the same projected response on every target.
   */
  deploy(ctx: DeployContext): Promise<DeployResult>;
}

/**
 * Deploy-time guards every implementation MUST honor (NFR-008, Appendix L.5):
 *  - reject the Nitro `bun` preset on the vercel target ("use Vercel's own path").
 *  - on a Workers/edge target, a NAPI-only dependency MUST use its WASM fallback,
 *    never fail the deploy.
 */
export interface DeployGuards {
  assertPresetAllowed(target: string, preset: DeployPreset): void; // throws on bun@vercel
  assertNativeBinaryServable(target: string, dep: string): void; // throws unless WASM fallback exists
}
