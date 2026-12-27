/**
 * @ever-zero/proto-mcp — deterministic path/capability conflict detection on `ProtocolPoint` (FR-017).
 *
 * Protocols ACCUMULATE (many coexist), but two contributions claiming the same `path` (or the same
 * exclusive capability on it) MUST be surfaced deterministically at registration — NEVER silently
 * merged or resolved by last-write-wins (FR-017, Edge Case). In the full system this lives in
 * `proto-shared`; carried here so the MCP contribution can self-check its own path claim.
 *
 * Spec: FR-017; §8/§9.
 */

import type { Capability } from "./data-definition.js";

/** The minimal contribution view conflict detection needs (a structural subset of the contract). */
export interface ContributionClaim {
  readonly name: string; // plugin name, e.g. '@ever-zero/proto-mcp'
  readonly path: string;
  readonly capabilities: readonly Capability[];
}

/** Raised at registration when two contributions claim the same path/capability (FR-017). */
export interface ConflictReport {
  readonly path: string;
  readonly claimants: readonly string[];
  readonly capability?: Capability;
  /** The distinct capabilities the conflicting claimants declared on this path (sorted, de-duped). */
  readonly capabilities?: readonly Capability[];
  readonly message: string;
}

/**
 * Collect the distinct capabilities declared across a group of claims, in canonical order
 * (`read` before `act`), de-duplicated. Deterministic regardless of claim order.
 */
function distinctCapabilities(group: readonly ContributionClaim[]): Capability[] {
  const seen = new Set<Capability>();
  for (const claim of group) {
    for (const cap of claim.capabilities) seen.add(cap);
  }
  // Canonical order so the report is byte-stable.
  return (["read", "act"] as const).filter((c) => seen.has(c));
}

/**
 * Detect duplicate `path` claims across accumulated contributions. Returns one ConflictReport per
 * conflicting path (empty array = no conflict). Deterministic: claimants are sorted by name so the
 * report is stable regardless of registration order. Each report also carries the distinct
 * `capabilities` the colliding claimants declared (additive diagnostic — the existing `path`,
 * `claimants`, and `message` fields are unchanged).
 */
export function detectConflicts(claims: readonly ContributionClaim[]): ConflictReport[] {
  const byPath = new Map<string, ContributionClaim[]>();
  for (const claim of claims) {
    const existing = byPath.get(claim.path);
    if (existing) existing.push(claim);
    else byPath.set(claim.path, [claim]);
  }

  const reports: ConflictReport[] = [];
  for (const [path, group] of byPath) {
    if (group.length < 2) continue;
    const claimants = group.map((g) => g.name).sort();
    reports.push({
      path,
      claimants,
      capabilities: distinctCapabilities(group),
      message: `protocol path '${path}' is claimed by ${claimants.length} plugins: ${claimants.join(", ")}. Paths must be unique on ProtocolPoint (FR-017).`,
    });
  }
  // Stable order across runs.
  return reports.sort((a, b) => a.path.localeCompare(b.path));
}

/** Throw on the first detected conflict — the registration-time gate (never silent merge). */
export function assertNoConflicts(claims: readonly ContributionClaim[]): void {
  const reports = detectConflicts(claims);
  const first = reports[0];
  if (first) {
    throw new Error(first.message);
  }
}
