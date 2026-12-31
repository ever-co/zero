/**
 * @ever-zero/core — the DeployTarget provider socket (the RICH, vendor-free, core-owned contract).
 *
 * This is the typed capability `DeployTargetRef` selects: the single swappable provider that
 * packages a built artifact for ONE host and maps Ever Zero's render tiers + cache onto that host's
 * primitives. Exactly one target wins per environment, selected by a `DeployTargetRef` token in
 * `ever.yml` ("exactly one wins", §32 Table 15, §72.6). The core carries NO vendor dependency —
 * every host-specific edge (Nitro presets, Wrangler/Vercel tooling, KV/ISR) lives only in the
 * `packages/plugins/deploy-*` plugins (§65.3 Listing 15, NFR-007).
 *
 * M0/M3 NOTE: the design doc places this interface (plus `TierMapping`, `DeployContext`,
 * `DeployResult`) in `@ever-zero/core` (§65.3 Listing 15). It previously lived only as a LOOSE
 * structural placeholder in `@ever-zero/plugin` (`deploy?(artifact, opts)`) with the rich shape
 * mirrored per plugin (`deploy-{node,vercel,cloudflare}`). This module is that rich contract
 * landing in core: `@ever-zero/plugin` now re-exports `DeployTarget` from here and `DeployTargetRef`
 * is `ProviderRef<DeployTarget>` (the rich socket), so each plugin provides its rich target
 * directly with no loose-placeholder adapter.
 *
 * The contract is the SUPERSET every first-party target already satisfies: `DeployResult.url` and
 * `DeployResult.provisioning` are both optional, so a target that returns a known URL directly
 * (node) and one that reports a typed `provisioning` state (vercel/cloudflare) are both assignable.
 *
 * Trace: FR-001..FR-015, NFR-001..NFR-008; §15.3, §37/Table 19, §72.6, §8.1, §N.2,
 * §31 Listing 14, Appendix L.1/L.4/L.5, Refs 11/22/23.
 * Authoritative shape: docs/specs/010-deploy-targets/contracts/deploy-target.ts.
 */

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

/** One prebaked Tier-0 route — the hot set generated from committed traffic (§8.1, §N.2). */
export interface PrebakedRoute {
  readonly route: string;
  readonly html: string;
}

/** The deployable snapshot — built from committed data + traffic only (FR-013, §N.2). */
export interface BuildArtifact {
  readonly tier0Routes: ReadonlyArray<PrebakedRoute>;
  readonly runtimeBundleRef: string; // web-standard Nitro build output, runtime-agnostic
  readonly dataVersion: string;
  readonly trafficVersion: string;
  readonly builtFromRepoOnly: true; // INVARIANT: no production DB at build (Principle 4)
  /** Already rendered agent responses keyed by path, including filtered REST queries (P7). */
  readonly surfaces?: Readonly<Record<string, {
    readonly body: string;
    readonly contentType: string;
    /** A discovery document that never filters its body by the request query. */
    readonly ignoreSearch?: true;
  }>>;
  /** Each human route may select an alternate surface by its entry in the same snapshot. */
  readonly routeAudiences?: Readonly<Record<string, { readonly json?: string; readonly markdown?: string }>>;
}

/** One row of the in-repo committed demand summary (§8.1, FR-010). */
export interface TrafficRow {
  route: string;
  demand: number;
  recency: number;
  tierHits: number;
  genCost: number;
}

/** In-repo committed demand summary — the DEFAULT signal on every target (§8.1, FR-010). */
export interface TrafficSummary {
  readonly version: string;
  readonly routes: ReadonlyArray<TrafficRow>;
  readonly source: "in-repo-log";
}

/** Optional host-analytics enrichment, normalised into the SAME in-repo summary (FR-011, §8.1). */
export interface TrafficIngestAdapter {
  readonly hostSource: "vercel-analytics" | "cf-zone-analytics";
  /** CF zone analytics requires a custom domain + token; UNAVAILABLE on *.workers.dev (§15.3 c). */
  readonly requiresCustomDomain?: boolean;
  ingest(ctx: DeployContext): Promise<Array<Partial<TrafficRow>>>;
}

/** By-name secret resolution — never read from `ever.yml` (Principle 9, FR-014). */
export interface SecretsResolver {
  resolve(name: string): Promise<string>;
}

/**
 * The fully-resolved context the kernel threads into the resolved target's `deploy()` (§31
 * Listing 14). It carries the built artifact, the chosen preset + cache driver, the by-name
 * secrets resolver, the least-privilege grant, and the committed traffic summary. `0 deploy` and
 * the `/deploy` console action share this code path (FR-012) — `source` records which surface ran.
 */
export interface DeployContext {
  readonly artifact: BuildArtifact;
  readonly env: string; // exactly one target wins per environment
  readonly preset: DeployPreset;
  readonly cache: { driver: CacheDriverChoice }; // resolved via the orthogonal CacheProvider
  readonly secrets: SecretsResolver; // by-name only, never ever.yml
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

/**
 * The provisioning state of a deploy's host URL.
 *
 * The crawlable host URL is only KNOWN once the artifact is actually published (the env-gated
 * upload step returns it, or the host assigns a default subdomain). Targets MUST NOT fabricate a
 * guessed host URL before that — a wrong URL is worse than an honestly-absent one (NFR-006,
 * Principle 11). So a target reports `provisioned` with the real URL once it is known, or `pending`
 * (NotProvisioned) with a typed reason until then. The discriminant lets callers branch without
 * string-sniffing the URL.
 */
export type DeployProvisioning =
  | { readonly status: "provisioned"; readonly url: string }
  | { readonly status: "pending"; readonly reason: NotProvisionedReason };

/** Why a deploy's host URL is not yet known (the publish/upload that yields it has not run). */
export type NotProvisionedReason =
  | "publish-not-run" // the (env-gated) publish has not executed in this run
  | "publish-failed" // a publish ran but did not return an addressable URL
  | "upload-not-run" // the (env-gated) upload step has not executed in this run
  | "upload-failed"; // an upload ran but did not return an addressable URL

/**
 * The outcome a target returns from `deploy()`.
 *
 * `url` is the stable, crawlable host URL (NFR-006). It is present only when the host URL is KNOWN;
 * a target that has emitted the artifact tree but not yet published reports `provisioning: pending`
 * and omits `url` rather than fabricating one. `provisioning` is the typed host-URL state — present
 * on targets that distinguish emitted-vs-published (vercel/cloudflare); optional so a target that
 * always returns a known URL directly (node) need not synthesise it. (Both fields optional ⇒ this
 * is the additive SUPERSET every first-party target already satisfies.)
 */
export interface DeployResult {
  /** The stable, crawlable host URL (NFR-006) — present only when the URL is actually KNOWN. */
  readonly url?: string;
  /** Typed host-URL provisioning state: the real URL when known, else a pending reason. */
  readonly provisioning?: DeployProvisioning;
  readonly target: string; // resolved DeployTargetRef name
  readonly tierMapping: TierMapping; // what mapped where
}

/**
 * The provider every `deploy-*` plugin implements (FR-001), selected by `DeployTargetRef`.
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
