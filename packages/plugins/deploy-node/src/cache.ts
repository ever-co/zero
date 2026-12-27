/**
 * @ever-zero/deploy-node — wires the orthogonal CacheProvider driver for the standalone runtime.
 *
 * The cache is NOT owned by the DeployTarget (§72.6, §10): the two-layer exact+semantic cache
 * stays portable across every host. This module only resolves WHICH unstorage driver the Node
 * target prefers — disk (fs) by default, Redis when configured (§15.3 d, NFR-003).
 *
 * We name unstorage drivers by string only and do NOT import unstorage here: driver
 * instantiation belongs to the runtime's CacheProvider, not the deploy target. This keeps
 * `deploy-node` free of the cache implementation (NFR-001/NFR-003).
 *
 * Trace: §72.6, §10, §15.3 d, NFR-003.
 */

import type { CacheDriverChoice } from "./deploy-target.js";

/** The unstorage driver name + its host need, for a given cache choice on the Node target. */
export interface ResolvedCacheDriver {
  /** unstorage driver module name (resolved by the CacheProvider, not here). */
  readonly unstorageDriver: "fs" | "redis";
  /** The chosen CacheDriverChoice this maps from. */
  readonly choice: CacheDriverChoice;
  /** Network host needed by this driver, if any (least-privilege `needs` — Principle 9). */
  readonly network?: string[];
}

/** Cache choices the Node standalone runtime can serve (no edge KV). */
const NODE_CACHE_CHOICES: ReadonlySet<CacheDriverChoice> = new Set<CacheDriverChoice>([
  "memory",
  "fs",
  "redis",
]);

/**
 * Resolve the unstorage driver the Node target uses for a requested cache choice.
 * Falls back to the on-disk `fs` driver for `memory`/`fs` (the standalone default); `redis`
 * maps to the redis driver. `cf-kv` is rejected — it is a Workers-only primitive (§15.3 c/d).
 */
export function resolveNodeCacheDriver(choice: CacheDriverChoice): ResolvedCacheDriver {
  if (!NODE_CACHE_CHOICES.has(choice)) {
    throw new Error(
      `Cache driver "${choice}" is not available on the node target (it is a Workers/edge ` +
        `primitive). Use one of: memory, fs, redis.`,
    );
  }
  if (choice === "redis") {
    // Host need is declared so the kernel can grant network access by name (least-privilege).
    return { unstorageDriver: "redis", choice, network: ["redis"] };
  }
  // memory + fs both back onto the on-disk store for a long-running process.
  return { unstorageDriver: "fs", choice };
}
