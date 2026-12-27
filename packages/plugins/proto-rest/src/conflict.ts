/**
 * @ever-zero/proto-rest — deterministic path/capability conflict surfacing on ProtocolPoint (FR-017).
 *
 * Two contributions claiming the same `path` (e.g. a second plugin also mounting '/api') MUST be
 * surfaced deterministically at registration — NEVER silently merged or resolved last-write-wins
 * (§8/§9; spec Edge Case). The kernel owns accumulation; this helper gives the REST plugin (and
 * any sibling that imports it) a shared, deterministic detector so the conflict is a clear error.
 */

import type { Capability, ProtocolContribution } from "./data-definition.js";

/** Raised when two contributions claim the same path/capability (FR-017). */
export interface ConflictReport {
  readonly path: string;
  /** Plugin names, sorted for determinism, e.g. ['@ever-zero/proto-rest', '@ever-zero/other']. */
  readonly claimants: readonly string[];
  readonly capability?: Capability;
  /** Deterministic, human-readable; raised at registration, never a silent merge. */
  readonly message: string;
}

/** A contribution paired with the name of the plugin that registered it (for attribution). */
export interface NamedContribution {
  readonly plugin: string;
  readonly contribution: Pick<ProtocolContribution, "path" | "capabilities">;
}

/** Tunables for {@link resolveContributions} (all default to the historical path-only behavior). */
export interface ResolveOptions {
  /**
   * When `true`, additionally narrow a same-path conflict to the FIRST capability the colliding
   * contributions share, surfacing it on `report.capability` for a more precise message. Defaults
   * to `false` — the report stays path-only exactly as before.
   */
  readonly reportCapability?: boolean;
}

/** Thrown by {@link resolveContributions} so a conflict is a hard, attributable failure. */
export class ProtocolConflictError extends Error {
  override readonly name = "ProtocolConflictError";
  constructor(readonly report: ConflictReport) {
    super(report.message);
  }
}

/** The first capability claimed by every member of `claimants`, sorted — or undefined if none. */
function sharedCapability(claimants: readonly NamedContribution[]): Capability | undefined {
  const [first, ...rest] = claimants;
  // `sharedCapability` is only ever called from the conflict branch where `claimants.length > 1`,
  // so `first` is always defined; this guard is defense-in-depth that no real call path triggers.
  /* v8 ignore next */
  if (first === undefined) return undefined;
  const shared = first.contribution.capabilities.filter((cap) =>
    rest.every((c) => c.contribution.capabilities.includes(cap)),
  );
  return shared.length > 0 ? [...shared].sort()[0] : undefined;
}

/**
 * Detect duplicate `path` claims across accumulated contributions, deterministically.
 *
 * Returns the live set when there is no conflict, or throws a `ProtocolConflictError` naming both
 * claimants when two contributions claim the same path (FR-017). Claimants are sorted so the error
 * is byte-stable regardless of registration order.
 *
 * @param contributions the accumulated, named contributions.
 * @param opts optional tunables (e.g. {@link ResolveOptions.reportCapability}); default behavior is
 *   unchanged.
 */
export function resolveContributions(
  contributions: readonly NamedContribution[],
  opts: ResolveOptions = {},
): { live: readonly NamedContribution[] } {
  const byPath = new Map<string, NamedContribution[]>();
  for (const nc of contributions) {
    const list = byPath.get(nc.contribution.path) ?? [];
    list.push(nc);
    byPath.set(nc.contribution.path, list);
  }

  // Iterate paths in sorted order so, when multiple paths collide, the FIRST error thrown is
  // deterministic regardless of registration order (NFR-005).
  for (const path of [...byPath.keys()].sort()) {
    const claimants = byPath.get(path)!;
    if (claimants.length > 1) {
      const names = claimants.map((c) => c.plugin).sort();
      const capability = opts.reportCapability ? sharedCapability(claimants) : undefined;
      const message =
        `ProtocolPoint conflict: ${names.length} plugins claim path '${path}'` +
        (capability !== undefined ? ` (capability '${capability}')` : "") +
        ` (${names.join(", ")}). Contributions are never silently merged (FR-017).`;
      throw new ProtocolConflictError(
        capability !== undefined
          ? { path, claimants: names, capability, message }
          : { path, claimants: names, message },
      );
    }
  }

  return { live: contributions };
}
