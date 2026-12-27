/**
 * Egress-firewall mapping — the profile's network allowlist → the AgentOS kernel's OUTBOUND
 * allowlist (054-server-sandbox-providers FR-009; §58.2 egress firewall; Appendix F).
 * @ever-zero/plugin-sandbox-agentos · src/network-policy.ts
 *
 * The AgentOS in-process VM kernel is DENY-BY-DEFAULT for network: its virtual network stack
 * permits ONLY the hosts explicitly allowlisted for a session; everything else is blocked, and a
 * blocked attempt surfaces as a TERMINATION (reported, never trusted — NFR-009). This module is
 * the pure, creds-free mapping from the seam's `egressAllow: readonly Host[]` (the profile network
 * allowlist) to that per-session outbound allowlist — the exact `toNetworkPolicy` shape the
 * sandbox-vercel precedent uses, expressed kernel-side: an EMPTY allowlist stays EMPTY
 * (deny-all — fail-closed, never widened to allow-all). Unit-testable without any SDK or network.
 */

import type { Host } from "@ever-zero/core";

/**
 * Build the AgentOS per-session OUTBOUND allowlist that locks the kernel's egress to EXACTLY the
 * profile's allowlisted hosts (FR-009). FAIL-CLOSED: an empty/absent allowlist yields `[]` — the
 * kernel session may reach NO host (deny-all is the kernel's default posture; this mapping never
 * fabricates an "allow-all"). A non-empty allowlist is de-duped + trimmed; egress is permitted
 * ONLY to those hosts (contract sandbox-agentos I4).
 *
 * @param egressAllow the profile network allowlist (branded {@link Host}s from the gate)
 */
export function toAgentosAllowlist(egressAllow: readonly Host[]): readonly Host[] {
  // De-dupe + drop empties without changing host order semantics (the allowlist is a set of
  // hosts). The gate's `Host` brand is preserved through the normalization (a trimmed member of
  // the branded allowlist is the same host — the vercel toNetworkPolicy precedent).
  return Object.freeze(
    Array.from(new Set(egressAllow.map((h) => String(h).trim()).filter((h) => h.length > 0))),
  ) as readonly Host[];
}

/** Whether an AgentOS outbound allowlist permits egress to `host` (deny-by-default: `[]` ⇒ no). */
export function permitsAgentosEgress(allowlist: readonly Host[], host: Host | string): boolean {
  const normalized = String(host).trim();
  if (normalized.length === 0) return false;
  return allowlist.some((h) => String(h) === normalized);
}
