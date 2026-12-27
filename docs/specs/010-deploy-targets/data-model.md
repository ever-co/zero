# Phase 1 — Data Model: Deploy targets (Nitro presets)

Entities, fields, relationships, and validation rules for the **DeployTarget** capability.
TS-ish interfaces; the authoritative contract is `./contracts/deploy-target.ts`. Every entity
traces to a design anchor (§15.3, §37/Table 19, §72.6, §8.1, §N.2, §31 Listing 14, §32 Table 15,
Appendix L). Nothing is invented; gaps are `[NEEDS CLARIFICATION]`.

---

## Provider socket (core-owned, vendor-free)

### `DeployTargetRef` (token)

The typed provider token, **cardinality "exactly one wins" per environment**, selected by
`ever.yml` (or by the model). (§32 Table 15; §72.6 — every deploy plugin provides this same token.)

```ts
// DESIGN INTENT: @ever-zero/core — providers/deploy-target.ts
export const DeployTargetRef: ProviderRef<DeployTarget>;
```

> **As-shipped (drift corrected; design intent above preserved):** the token is currently minted in
> `@ever-zero/plugin` and the structural `DeployTarget` placeholder it points at also lives there, with a
> `TODO(M0)` to migrate to `@ever-zero/core` (spec FR-016, FR-019, NFR-009):
>
> ```ts
> // packages/plugin/src/tokens.ts (as shipped)
> import type { DeployTarget } from './capabilities.js';
> export const DeployTargetRef: ProviderRef<DeployTarget> = defineToken<DeployTarget>('ever.deploy');
> // packages/plugin/src/capabilities.ts (as shipped — loose placeholder until core owns the rich shape)
> export interface DeployTarget { deploy?(artifact: unknown, opts?: unknown): Promise<void> | void; }
> ```
>
> The token id is `ever.deploy`. The rich `DeployTarget` interface below is the **target** shape; it
> is mirrored per plugin today (`deploy-node/src/deploy-target.ts`, `deploy-vercel/src/contract.ts`
> as `DeployTargetContract`, `deploy-cloudflare/src/contract.ts` as `DeployTarget`) and adapted onto
> the loose token via `toSocket(...)` in each plugin's `index.ts`.

### `DeployTarget` (provider interface)

The single swappable capability that packages a built site for one host and maps that host onto
the site's render tiers and cache. (FR-001, §15.3, §N.2.)

```ts
interface DeployTarget {
  /** Stable token name surfaced to the operator, e.g. "node" | "vercel" | "cloudflare". */
  readonly name: string;

  /** Host primitives this target maps Ever Zero's tiers onto (§37 Table 19). */
  readonly tiers: TierMapping;

  /** The unstorage cache driver this target prefers per deploy (orthogonal — §72.6, §10). */
  readonly cacheDriver: CacheDriverChoice;

  /** Least-privilege resources this target needs (network hosts, secrets, fs) — Principle 9. */
  readonly needs: HostResourceNeeds;

  /** Optional ingest of a host's native analytics → the one in-repo summary (FR-011, §8.1). */
  readonly trafficIngest?: TrafficIngestAdapter;

  /**
   * Package the already-built artifact for this host and ship it.
   * Reads only committed data + committed traffic; MUST NOT touch a production DB (FR-013).
   * Invoked by the `deploy` lifecycle hook (sequential) — §31 Listing 14, §N.2.
   */
  deploy(ctx: DeployContext): Promise<DeployResult>;
}
```

**Relationships:** `DeployTarget` is provided by exactly one `deploy-*` plugin per environment
(FR-002/FR-003). It **consumes** a `BuildArtifact` (produced by the build step / runtime
prebaker) and **selects** a `CacheDriverChoice` resolved by the orthogonal `CacheProvider`
(§72.6). It **reads** the `TrafficSummary` (it never owns the prebake decision — §8.1) and may
**feed** normalised host analytics back into it via `TrafficIngestAdapter`.

---

## Tier mapping

### `TierMapping`

The correspondence between Ever Zero's render tiers and a host's primitives (§37 Table 19; §15.3;
§N.2). One per target.

```ts
interface TierMapping {
  /** Tier-0 (prebaked hot set) → the host's static fast path. */
  tier0:
    | { kind: "vercel-static-output" }          // §15.3 b
    | { kind: "cf-static-assets" }              // §15.3 c
    | { kind: "node-static-dir" };              // §15.3 d

  /** Tier-1 (+ semantic cache) → the host's revalidating / KV / persistent store. */
  tier1:
    | { kind: "vercel-isr"; usesDataCache: true }   // §15.3 b — ISR / data cache
    | { kind: "cf-workers-kv"; holdsSemanticCache: true } // §15.3 c — KV holds Tier-1 + semantic
    | { kind: "redis" }                              // §15.3 d
    | { kind: "disk" };                              // §15.3 d

  /** Where the request pipeline runs on this host (§N.2). */
  pipeline: "fluid-compute" | "cf-worker" | "long-running-process";
}
```

| Target | tier0 | tier1 | pipeline | Source |
|---|---|---|---|---|
| vercel | `vercel-static-output` | `vercel-isr` (+ data cache) | `fluid-compute` | §15.3 b, §37, §72.6 |
| cloudflare | `cf-static-assets` | `cf-workers-kv` (+ semantic) | `cf-worker` | §15.3 c, §37, §72.6 |
| node | `node-static-dir` | `redis` \| `disk` | `long-running-process` | §15.3 d, §37, §72.6 |

**Validation:** every Tier-1 store MUST preserve projection determinism — it may change *how* a
response is stored/served but MUST NOT make output content probabilistic (NFR-002, Principle 3).

---

## Build artifact & context

### `BuildArtifact`

The deployable snapshot of the data repo — the prebaked Tier-0 head plus the runtime — produced
by the build step and consumed by the deploy step; **reproducible from the committed repo
alone** (§N.2, FR-013).

```ts
interface BuildArtifact {
  /** The Tier-0 hot set generated by the prebaker from committed traffic (§8.1, §N.2). */
  readonly tier0Routes: ReadonlyArray<PrebakedRoute>;
  /** The web-standard runtime bundle (Nitro build output), runtime-agnostic. */
  readonly runtimeBundle: RuntimeBundleRef;
  /** Provenance: the committed data-version + traffic-version this artifact was built from. */
  readonly dataVersion: string;
  readonly trafficVersion: string;
  /** INVARIANT: built from committed data + committed traffic only — no live DB (FR-013). */
  readonly builtFromRepoOnly: true;
}
```

### `DeployContext` / `DeployResult`

```ts
interface DeployContext {
  readonly artifact: BuildArtifact;
  readonly env: string;                  // the environment this deploy targets (one target wins)
  readonly cache: CacheProviderHandle;   // orthogonal CacheProvider — target selects a driver
  readonly secrets: SecretsResolver;     // secrets-by-name only (Principle 9) — never ever.yml
  readonly grants: HostResourceNeeds;    // what the kernel actually granted (least privilege)
  readonly source: "cli" | "console";    // 0 deploy vs /deploy — same code path (FR-012)
}

interface DeployResult {
  readonly url: string;                  // the running host URL (stable, crawlable — NFR-006)
  readonly target: string;               // resolved DeployTargetRef name
  readonly tierMapping: TierMapping;     // what mapped where, for the operator/console
}
```

> **As-shipped `DeployContext` (authoritative shape is `contracts/deploy-target.ts`).** The shipped
> contract carries three additional fields beyond the abbreviated sketch above; they were always part
> of the contract and are recorded here so the data-model matches the code (additive clarification):
> - `readonly preset: DeployPreset;` — the selected Nitro preset (node-server | bun | deno-* ).
> - `readonly cache: { driver: CacheDriverChoice };` — the per-deploy driver choice (the abbreviated
>   `cache: CacheProviderHandle` above is the conceptual handle; the shipped field is the driver
>   selection resolved via the orthogonal CacheProvider).
> - `readonly secrets: { resolve(name: string): Promise<string> };` — by-name secret resolution
>   (a.k.a. `SecretsResolver`); never reads from `ever.yml`.
> - `readonly traffic: TrafficSummary;` — read-only to the target (the runtime owns the prebake).
> `DeployResult` is exactly as shown (`url`/`target`/`tierMapping`); the shipped targets freeze it.

---

## Presets, cache driver, resource needs

### `DeployPreset` (Bun/Deno runtime selector)

A runtime packaging variant reachable **without a dedicated target package** — selects how the
build is bundled for that runtime (FR-007; §72.6 "Nitro presets (not separate pkgs)").

```ts
type DeployPreset =
  | "node-server"   // default standalone (deploy-node)
  | "bun"           // Nitro bun preset — NO deploy-bun package
  | "deno-server"   // Nitro deno-server preset — NO deploy-deno package
  | "deno-deploy";  // Nitro deno-deploy preset
```

**Validation:** the `bun` preset MUST NOT be combined with the `vercel` target — "use Vercel's
own path" (Appendix L.5, NFR-008). Selecting it on Vercel is a hard error.
`[NEEDS CLARIFICATION: whether the preset is keyed under deploy-node or a top-level ever.yml
`runtime:` field — see research D3.]`

### `CacheDriverChoice`

```ts
type CacheDriverChoice = "memory" | "fs" | "redis" | "cf-kv";  // unstorage drivers (§72.6, L.4)
```

**Relationship:** chosen **per deploy**; resolved through the orthogonal `CacheProvider`, not
owned by the DeployTarget. The two-layer exact+semantic cache stays portable across all targets
(NFR-003).

### `HostResourceNeeds` (least-privilege `needs`)

```ts
interface HostResourceNeeds {
  network?: string[];   // allowed host(s), e.g. ["api.vercel.com"] | ["api.cloudflare.com"]
  secrets?: string[];   // NAMES only, e.g. ["VERCEL_TOKEN"] | ["CF_API_TOKEN","CF_ZONE_ANALYTICS_TOKEN"]
  filesystem?: string[];// build-output paths the target may write
}
```

**Validation (FR-014, NFR-005, Principle 9):** the kernel grants **only** declared `needs`; a
target MUST NOT broaden its scope at deploy time. Every secret is referenced **by name** and
resolved through the secrets provider — **never** read from `ever.yml`.

---

## Traffic (read-only to the target)

### `TrafficSummary`

The in-repo, committed record of demand under `.ever/` that drives the prebake decision; travels
with the repo and is portable across targets (§8.1). **The DeployTarget reads it; it never owns
the prebake decision** (FR-010).

```ts
interface TrafficSummary {
  readonly version: string;
  readonly routes: ReadonlyArray<{ route: string; demand: number; recency: number;
                                   tierHits: number; genCost: number }>;
  readonly source: "in-repo-log";   // the DEFAULT source on every target (§8.1)
}
```

### `TrafficIngestAdapter` (optional)

How a target normalises a host's native analytics into the **same in-repo summary shape**
(FR-011, §8.1, §15.3 c). The runtime owns the merge + the prebake decision.

```ts
interface TrafficIngestAdapter {
  /** e.g. Vercel analytics, or Cloudflare zone analytics at deploy. */
  readonly hostSource: "vercel-analytics" | "cf-zone-analytics";
  /** Pull host analytics and normalise into the in-repo summary shape. */
  ingest(ctx: DeployContext): Promise<Partial<TrafficSummary["routes"][number]>[]>;
  /** CF zone analytics is UNAVAILABLE on *.workers.dev; requires a custom domain + token. */
  readonly requiresCustomDomain?: boolean;   // true for cf-zone-analytics (§15.3 c)
}
```

**Validation / edge case:** when the host source is absent (e.g. `*.workers.dev`, no token), the
target MUST fall back to the in-repo log and keep prebake working (§8.1, §15.3 c, spec edge
case). `[NEEDS CLARIFICATION: exact normalisation contract — what the target exposes vs. what the
runtime owns — see research clarification #3.]`

---

## Selection (declarative, in `ever.yml`)

### `DeployTargetSelection`

The declarative selection block in `ever.yml` (never `ever.config.ts`) — Principle 1.

```yaml
# ever.yml (illustrative — schema in contracts/deploy-target.config.schema.json)
deploy:
  target: vercel            # DeployTargetRef token — exactly one wins per environment (§32, §72.6)
  runtime: node-server      # optional preset (bun | deno-server | deno-deploy) — FR-007
  cache: { driver: fs }     # orthogonal CacheProvider driver per deploy — CacheDriverChoice ∈ {memory,fs,redis,cf-kv} (§72.6)
  secrets: [VERCEL_TOKEN]   # NAMES only — resolved via secrets provider (Principle 9)
```

**Validation rules (summary):**
- Exactly one `target` resolves per environment; an unknown token surfaces a **clear error**,
  not silent failure (§32, spec edge case). `[NEEDS CLARIFICATION: per-environment expression —
  research clarification #1.]`
- An **unconfigured** target reports "no target configured" and **names** the first-party
  targets (node, vercel, cloudflare) — acceptance scenario #1.
- `runtime: bun` + `target: vercel` → rejected (Appendix L.5, NFR-008).
- `target: cloudflare` with a NAPI-only dependency and no WASM fallback → rejected; the WASM
  fallback path is required (spec edge case, NFR-008).
- Secrets are names only; a literal secret value in `ever.yml` → rejected (Principle 9, FR-014).
- Switching `target` MUST NOT require any change to data, protocol, or kit, and MUST NOT forfeit
  traffic-aware prebake or the self-improvement loop (FR-010, spec "Switching targets").
