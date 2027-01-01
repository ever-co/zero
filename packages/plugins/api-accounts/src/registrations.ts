/** 065 FR-009. Delivery admission for a verified provider subscription. */
import { createHash } from "node:crypto";
import { accountBinding, identifier } from "./account.js";
import type { Subscription } from "./events.js";
import type { WatchStatus } from "./watch.js";

/** A private namespace with atomic conditional writes and unique versions. */
export interface RegistrationRecords {
  get(key: string): Promise<{ readonly value: string; readonly version: string } | undefined>;
  cas(key: string, version: string | null, value: string):
    Promise<{ readonly ok: true; readonly version: string } | { readonly ok: false }>;
}

export interface Registration extends Subscription {
  readonly consumer: string;
  /** Rotate on installation, filter, policy or callback change. */
  readonly binding: string;
  readonly expiresAt: number;
}

export type RegistrationAction = "activate" | "inspect" | "pause" | "resume" | "stop";
export type RegistrationState = "active" | "paused" | "stopped" | "expired" | "absent" | "conflict" | "denied" | "unavailable";
export interface RegistrationResult {
  readonly state: RegistrationState;
  /** Only a paused registration exposes a version, for conditional resumption. */
  readonly version?: string;
}

export interface RegistrationOptions extends Registration {
  readonly records: RegistrationRecords;
  readonly now: () => number;
  readonly authorize: (registration: Registration, action: RegistrationAction) => Promise<boolean>;
}

function hash(parts: string[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** Supply saved routing data, never fields copied from a callback or model. */
export function bindRegistration(options: RegistrationOptions) {
  const { records, now, authorize, source, subscription, topic, consumer, binding, expiresAt } = options;
  const owner = accountBinding(options.owner);
  if (![source, subscription, topic, consumer, binding].every(identifier) ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= 0) throw new TypeError("Invalid subscription registration");
  const registration = Object.freeze({ source, subscription, topic, consumer, binding, owner, expiresAt });
  const { application, tenant, principal } = owner.subject;
  const key = "registration/" + hash(["registration-v1", application, source, subscription]);
  const prefix = hash([key, tenant, principal ?? "", owner.mode, owner.name, owner.account, owner.generation,
    topic, consumer, binding, String(expiresAt)]) + ":";

  async function apply(action: RegistrationAction, pausedVersion?: string): Promise<RegistrationResult> {
    try {
      if (await authorize(registration, action) !== true) return { state: "denied" };
      const entry = await records.get(key);
      if (entry && (!entry.version || !entry.value.startsWith(prefix))) return { state: "conflict" };
      const state = entry ? entry.value.slice(prefix.length) : "absent";
      if (state === "stopped") return { state };
      if (entry && state !== "active" && state !== "paused") return { state: "unavailable" };
      const time = now();
      if (!Number.isSafeInteger(time) || time < 0) return { state: "unavailable" };
      if (action !== "stop" && time >= expiresAt) return { state: "expired" };
      if (action === "inspect" || (entry && action === "activate")) {
        if (state === "paused" && entry) return { state, version: entry.version };
        if (state === "active" || state === "absent") return { state };
        return { state: "unavailable" };
      }
      if (action === "resume" && (state !== "paused" || !pausedVersion || entry?.version !== pausedVersion)) {
        return { state: "conflict" };
      }
      if (action === "pause" && !entry) return { state: "absent" };
      const next = action === "stop" ? "stopped" : action === "pause" ? "paused" : "active";
      const result = await records.cas(key, entry?.version ?? null, prefix + next);
      if (!result.ok) return { state: "conflict" };
      return next === "paused" ? { state: next, version: result.version } : { state: next };
    } catch { return { state: "unavailable" }; }
  }

  return {
    async activate(status: WatchStatus): Promise<RegistrationResult> {
      if (status?.subscription !== subscription || status.state !== "active") return { state: "denied" };
      return apply("activate");
    },
    inspect: () => apply("inspect"),
    pause: () => apply("pause"),
    resume: (version: string) => apply("resume", version),
    stop: () => apply("stop"),
    /** Directly usable by createSubscriptionReceiver. */
    async active(candidate: Subscription) {
      try {
        return candidate.source === source && candidate.subscription === subscription && candidate.topic === topic &&
          JSON.stringify(accountBinding(candidate.owner)) === JSON.stringify(owner) &&
          (await apply("inspect")).state === "active";
      } catch { return false; }
    },
  };
}
