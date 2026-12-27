/**
 * T038 — Workers-KV cache wiring.
 *
 * The cloudflare target *selects* the unstorage `cf-kv` driver that holds Tier-1 + the semantic
 * cache; it does **not** own cache semantics — the two-layer exact+semantic cache logic is the
 * orthogonal `CacheProvider` and stays portable across every target (§72.6, §10, NFR-003, Ref 22).
 *
 * The DeployTarget's only job here is to declare the preferred driver and produce the Nitro/
 * unstorage *mount config* for it; the kernel-resolved CacheProvider does the rest.
 */

import type { CacheDriverChoice } from "./contract.js";

/** The driver the cloudflare target prefers per deploy (Workers KV) — data-model CacheDriverChoice. */
export const CLOUDFLARE_CACHE_DRIVER: CacheDriverChoice = "cf-kv";

/**
 * The unstorage `cloudflare-kv-binding` mount the target wires Tier-1 + the semantic cache onto.
 * This is the *driver selection* the Nitro cloudflare preset binds at runtime; the cache logic
 * lives in the orthogonal CacheProvider (NFR-003).
 *
 * NOTE: `unstorage` exposes the driver as `cloudflare-kv-binding` (a Worker KV *binding* name,
 * not credentials), so nothing secret is embedded — the binding is provisioned in wrangler/Nitro
 * config (Principle 9). We keep the shape minimal and correct rather than guess driver internals.
 */
export interface KvMountConfig {
  /** unstorage driver id for Workers KV (binding-based; runs inside the Worker). */
  readonly driver: "cloudflareKVBinding";
  /** The KV namespace binding name exposed to the Worker (e.g. "EVER_CACHE"). */
  readonly binding: string;
  /** Optional key prefix to namespace Ever Zero's cache within the binding. */
  readonly base?: string;
}

/** Default KV binding name Ever Zero's Worker expects for the Tier-1 + semantic cache. */
export const DEFAULT_KV_BINDING = "EVER_CACHE";

/**
 * Build the unstorage cf-kv mount config the cloudflare preset binds Tier-1/semantic cache to.
 * Pure config assembly — no I/O, no secrets, no DB (FR-013).
 *
 * @param binding the KV namespace binding name exposed to the Worker (defaults to
 *   {@link DEFAULT_KV_BINDING}). A wrangler/Nitro binding is a non-empty identifier; a blank value
 *   would bind nothing, so it is rejected loudly rather than producing a silently-broken mount.
 * @param base an optional key prefix to namespace Ever Zero's cache within the binding.
 * @throws {Error} when `binding` is empty/blank.
 */
export function kvMount(binding: string = DEFAULT_KV_BINDING, base?: string): KvMountConfig {
  if (binding.trim().length === 0) {
    throw new Error(
      `@ever-zero/deploy-cloudflare: kvMount requires a non-empty KV binding name (got an empty ` +
        `string); the Worker would bind no KV namespace for the Tier-1 + semantic cache.`,
    );
  }
  return base === undefined
    ? { driver: "cloudflareKVBinding", binding }
    : { driver: "cloudflareKVBinding", binding, base };
}
