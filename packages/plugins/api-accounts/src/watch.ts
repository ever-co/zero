/** 065 FR-006. Lifecycle of a single, host-approved event registration. */
import { createHash } from "node:crypto";
import { accountBinding, identifier, type Account } from "./account.js";

export interface Watch {
  readonly owner: Account;
  readonly source: string;
  readonly topic: string;
  readonly url: string;
  readonly ttlMs: number;
  /** A new intent needs a new key. Retain the same key across process restarts. */
  readonly requestKey: string;
}

export type WatchRequest = Watch & (
  | { readonly action: "start" }
  | { readonly action: "inspect" | "stop"; readonly subscription: string }
);

export interface WatchStatus {
  readonly subscription: string;
  readonly state: "pending" | "active" | "needs_auth" | "stopped" | "expired" | "failed";
  readonly cleanup?: "pending" | "complete" | "exhausted";
}

export interface WatchProvider {
  /** Scope all actions to this exact account. A start must deduplicate on key. */
  run(request: WatchRequest, key: string, signal: AbortSignal): Promise<WatchStatus>;
}

export interface WatchOptions extends Watch {
  readonly provider: WatchProvider;
  /** Check ownership of the specific saved ID on inspect and stop. Rechecked after the provider returns. */
  authorize(request: WatchRequest): Promise<boolean>;
}

export function bindSubscription(options: WatchOptions) {
  const { source, topic, url, ttlMs, requestKey, authorize, provider } = options;
  const owner = accountBinding(options.owner);
  const endpoint = new URL(url);
  if (![source, topic, requestKey].every(identifier) || endpoint.protocol !== "https:" ||
      url !== endpoint.origin + endpoint.pathname || !Number.isSafeInteger(ttlMs) || ttlMs < 120_000 ||
      ttlMs > 31_536_000_000) throw new TypeError("Invalid registration");
  const watch = { owner, source, topic, url, ttlMs, requestKey };
  const key = createHash("sha256").update(JSON.stringify(["api.watch.v1", watch])).digest("hex");
  async function invoke(request: WatchRequest, signal: AbortSignal): Promise<WatchStatus> {
    try {
      Object.freeze(request);
      if (request.action !== "start" && !identifier(request.subscription)) throw new Error();
      signal.throwIfAborted();
      if (await authorize(request) !== true) throw new Error();
      signal.throwIfAborted();
      const { subscription, state, cleanup } = await provider.run(request, key, signal);
      signal.throwIfAborted();
      if (!identifier(subscription) || (request.action !== "start" && request.subscription !== subscription) ||
          !["pending", "active", "needs_auth", "stopped", "expired", "failed"].includes(state) ||
          (cleanup !== undefined && !["pending", "complete", "exhausted"].includes(cleanup)) ||
          await authorize(request) !== true) throw new Error();
      signal.throwIfAborted();
      return Object.freeze({ subscription, state, ...(cleanup ? { cleanup } : {}) });
    } catch { throw new Error("Subscription unavailable"); }
  }
  return {
    start: (signal: AbortSignal) => invoke({ ...watch, action: "start" }, signal),
    inspect: (subscription: string, signal: AbortSignal) => invoke({ ...watch, action: "inspect", subscription }, signal),
    stop: (subscription: string, signal: AbortSignal) => invoke({ ...watch, action: "stop", subscription }, signal),
  };
}
