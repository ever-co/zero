/**
 * watcher — the REAL local file watcher behind `0 watch` (FR-021).
 *
 * `0 watch` is a long-lived verb: it subscribes to the data repo's change events (content roots +
 * `.ever/`) and RE-RENDERS the affected routes when a file changes. This is a node-built-ins-only
 * `fs.watch` loop (no chokidar/Vite vendor) that debounces a burst of change events into ONE
 * regeneration pass through the resolved `AgentProvider` — the SAME `generate()` seam `0 dev` drives
 * (the deterministic OFFLINE provider when creds-free, Principle 8) — and records a render trace per
 * route so `0 why` can explain the regenerated pages (§15.2).
 *
 * The CLI surfaces the change stream; the runtime owns regeneration. Creds-free + deterministic: the
 * watcher itself does no model work — it invalidates and re-runs the render path on change.
 */

import * as nodeFs from "node:fs";
import * as path from "node:path";
import type { AgentProvider } from "@ever-zero/core";
import { renderAllRoutes, type RenderedRoute } from "./dev-server.js";
import { DiskTraceSink } from "./provenance.js";

/**
 * The data-repo roots `0 watch` subscribes to: the content roots a route renders from (mirrors
 * `dev-server`/`ops/plan` CONTENT_DIRS) PLUS `.ever/` (taught facts/skills/instructions a render also
 * grounds on). A change under any of these invalidates the affected routes (FR-021).
 */
export const WATCH_DIRS = ["content", "pages", "data", ".ever"] as const;

/** Options for {@link startWatch}. */
export interface WatchOptions {
  /** The data repo root to watch + render from. */
  readonly cwd: string;
  /** The resolved AgentProvider (offline provider when creds-free) — regeneration needs a model seam. */
  readonly agent: AgentProvider;
  /** Debounce window (ms) coalescing a burst of change events into one regeneration. Defaults to 50. */
  readonly debounceMs?: number;
  /**
   * Called after EACH regeneration pass with the freshly rendered routes + the new epoch — so a caller
   * (or a test) observes that a change really triggered a re-render. Optional.
   */
  readonly onRegenerate?: (routes: readonly RenderedRoute[], epoch: number) => void;
}

/** The handle a running watcher hands back so a caller (or test) can probe + stop it. */
export interface WatchHandle {
  /** The data-repo roots actually being watched (only roots that exist on disk are watched). */
  readonly watching: readonly string[];
  /** The routes from the MOST RECENT regeneration pass (the initial render, then each re-render). */
  readonly routes: readonly RenderedRoute[];
  /** How many regeneration passes have run (1 after the initial render; +1 per change burst). */
  epoch(): number;
  /** How many raw file-change events have been observed (before debouncing). */
  changes(): number;
  /** Force a regeneration pass now (the same path a debounced change triggers); returns the new epoch. */
  regenerate(): Promise<number>;
  /** Stop watching (idempotent). Closes every fs.watch handle + cancels a pending debounce. */
  close(): Promise<void>;
}

/**
 * Start the REAL watch loop. Renders every route once up front (so the watcher has a baseline + an
 * initial trace), then watches {@link WATCH_DIRS} under `cwd`; a change debounces into one regeneration
 * pass that re-renders every route and bumps the epoch. A missing root is simply not watched (no
 * error). Returns a {@link WatchHandle}; the verb keeps the process alive until interrupted.
 */
export async function startWatch(opts: WatchOptions): Promise<WatchHandle> {
  const debounceMs = opts.debounceMs ?? 50;
  const traceSink = new DiskTraceSink(opts.cwd);

  let routes = await renderAllRoutes(opts.cwd, opts.agent, { traceSink });
  let epoch = 1; // the initial render counts as pass #1.
  let changeCount = 0;

  const regenerate = async (): Promise<number> => {
    routes = await renderAllRoutes(opts.cwd, opts.agent, { traceSink });
    epoch += 1;
    opts.onRegenerate?.(routes, epoch);
    return epoch;
  };

  const watchers: nodeFs.FSWatcher[] = [];
  const watching: string[] = [];
  let debounce: NodeJS.Timeout | null = null;
  let regenChain: Promise<unknown> = Promise.resolve();

  const onChange = (): void => {
    changeCount += 1;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      // Serialize regenerations so a burst never overlaps two render passes (FR-007 edits serialize).
      regenChain = regenChain.then(() => regenerate()).catch(() => undefined);
    }, debounceMs);
  };

  for (const dir of WATCH_DIRS) {
    const abs = path.join(opts.cwd, dir);
    // Watch what is present (FR-021). Check existence EXPLICITLY rather than
    // relying on `fs.watch` to throw on a missing path: with `recursive: true`
    // that throw is platform-dependent (synchronous on Windows/macOS, but NOT
    // on Linux, where a missing root would otherwise be watched silently).
    if (!nodeFs.existsSync(abs)) continue;
    try {
      const w = nodeFs.watch(abs, { recursive: true }, () => onChange());
      watchers.push(w);
      watching.push(dir);
    } catch {
      /* defensive: a root that disappears between the check and the watch is skipped. */
    }
  }

  let closed = false;
  return {
    watching,
    get routes(): readonly RenderedRoute[] {
      return routes;
    },
    epoch: () => epoch,
    changes: () => changeCount,
    async regenerate(): Promise<number> {
      // Chain onto any in-flight debounced regeneration so an explicit call never races a pending one.
      const result = regenChain.then(() => regenerate());
      regenChain = result.catch(() => undefined);
      return result;
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      if (debounce) clearTimeout(debounce);
      for (const w of watchers) {
        try {
          w.close();
        } catch {
          /* already closed */
        }
      }
      // Let any in-flight regeneration settle so a close never leaves a dangling render promise.
      await regenChain.catch(() => undefined);
    },
  };
}
