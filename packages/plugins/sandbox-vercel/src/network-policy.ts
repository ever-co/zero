/**
 * Egress-firewall mapping — the profile's network allowlist → a Vercel Sandbox NetworkPolicy (026 FR-005).
 * @ever-zero/plugin-sandbox-vercel · src/network-policy.ts
 *
 * FR-005: "the server-sandbox placement MUST run code in an ephemeral Firecracker microVM (Vercel
 * Sandbox) with an EGRESS FIREWALL locked to the active profile's allowlisted hosts and a hard
 * timeout." This module is the pure, creds-free mapping from the seam's `egressAllow: readonly Host[]`
 * (the profile network allowlist) to `@vercel/sandbox`'s `NetworkPolicy` shape — the firewall the
 * microVM enforces. Default-deny: an EMPTY allowlist maps to `"deny-all"` (no egress at all), never to
 * "allow-all" (fail-closed, Appendix F). It is unit-testable without any credential or network.
 */

import type { NetworkPolicy } from "@vercel/sandbox";
import type { Host } from "@ever-zero/core";

/**
 * Build the Vercel Sandbox {@link NetworkPolicy} that locks the microVM's egress to EXACTLY the
 * profile's allowlisted hosts (FR-005). FAIL-CLOSED: an empty/absent allowlist yields `"deny-all"` —
 * the microVM may reach NO host (the safe default; the gate decides what, if anything, may be reached).
 * A non-empty allowlist yields `{ allow: [...hosts] }` — egress is permitted ONLY to those hosts.
 *
 * @param egressAllow the profile network allowlist (branded {@link Host}s from the gate)
 */
export function toNetworkPolicy(egressAllow: readonly Host[]): NetworkPolicy {
  // De-dupe + drop empties without changing host order semantics (the allowlist is a set of hosts).
  const hosts = Array.from(new Set(egressAllow.map((h) => String(h).trim()).filter((h) => h.length > 0)));
  if (hosts.length === 0) {
    // No allowlisted host ⇒ the microVM gets NO egress. Fail-closed (never "allow-all").
    return "deny-all";
  }
  return { allow: hosts };
}

/** Whether a {@link NetworkPolicy} permits ANY egress (i.e. is not the fail-closed `"deny-all"`). */
export function permitsEgress(policy: NetworkPolicy): boolean {
  if (policy === "deny-all") return false;
  if (policy === "allow-all") return true;
  const allow = policy.allow;
  if (Array.isArray(allow)) return allow.length > 0;
  return allow !== undefined && Object.keys(allow).length > 0;
}
