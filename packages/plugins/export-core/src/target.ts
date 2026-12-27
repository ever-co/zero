/**
 * @ever-zero/export-core — the export-target identifier + name-token matcher + the `ever.export` ref.
 *
 * Role: the SINGLE source of truth for recognizing an export target. `isExportTargetId` validates a
 * canonical target string; `matchTargetToken` maps a package name-token (`@ever-zero/export-X` /
 * `ever-export-X` / `export-X` / `X`) to the `0 export <target>` argument with a TYPED unrecognized
 * result (no silent substitution — Principle 5). It also MINTS the accumulating `ExportAdapterRef`
 * (`ever.export`) — an export-toolkit COMPANION ref, NOT a core seam (no vendor edge crosses
 * @ever-zero/core, NFR-005); export adapters register against 037's `MaterializationProviderRef` as
 * targets, while this ref lets the resolved provider DISCOVER the installed adapters by id.
 *
 * FR/CON: FR-001 (the fixed scope list), FR-011 (a name maps to one `0 export` arg), CON-001/NFR-005
 *   (no vendor edge crosses @ever-zero/core — the token is minted in the family, not core), Principle 5
 *   (an unrecognized target is honest, never coerced).
 */

import { defineToken, type ProviderRef } from "@ever-zero/plugin";
import {
  EXPORT_TARGETS,
  type ExportAdapterRegistry,
  type ExportTargetId,
} from "./contracts.js";

/** The set form of the fixed scope list — the membership check `isExportTargetId` uses. */
const TARGET_SET: ReadonlySet<string> = new Set<string>(EXPORT_TARGETS);

/** True iff `value` is one of the canonical, in-scope export target ids (case-sensitive, FR-001). */
export function isExportTargetId(value: unknown): value is ExportTargetId {
  return typeof value === "string" && TARGET_SET.has(value);
}

/** A recognized token result — the canonical `0 export <target>` argument. */
export interface TargetMatchOk {
  readonly ok: true;
  readonly target: ExportTargetId;
}

/** A TYPED unrecognized result — the raw token + the stripped candidate (no substitution, P5). */
export interface TargetMatchUnrecognized {
  readonly ok: false;
  readonly token: string;
  /** The id-shaped remainder after stripping a recognized prefix (for an honest diagnostic). */
  readonly candidate: string;
}

/** The matcher result — recognized or a typed unrecognized record. */
export type TargetMatch = TargetMatchOk | TargetMatchUnrecognized;

// TODO(NEEDS-CLARIFICATION, CL-6): target-identifier CANONICALIZATION + aliases. The canonical ids are
// the eight in EXPORT_TARGETS; a package name-token maps to the `0 export <target>` argument via the
// `@ever-zero/export-X` / `ever-export-X` / `export-X` / `X` waterfall below (matching the existing provider
// name-token matching without colliding with a runtime/provider token). Open: whether additional
// aliases (e.g. abbreviations) are ratified — until then matchTargetToken returns a TYPED unrecognized
// result for anything outside this set, never a silent substitution (Principle 5).

/** The recognized package-name prefixes, longest-first so the most specific wins. */
const PREFIXES: readonly string[] = ["@ever-zero/export-", "ever-export-", "export-"];

/** Strip a recognized package-name prefix from a token, yielding the bare id-shaped candidate. */
function stripPrefix(token: string): string {
  for (const prefix of PREFIXES) {
    if (token.startsWith(prefix)) {
      return token.slice(prefix.length);
    }
  }
  return token;
}

/**
 * Map a package name-token to the `0 export <target>` argument. Accepts `@ever-zero/export-X`,
 * `ever-export-X`, `export-X`, and the bare `X`. An unrecognized/out-of-scope token returns a TYPED
 * unrecognized result — NEVER a silent substitution (FR-011, Principle 5).
 */
export function matchTargetToken(token: string): TargetMatch {
  const candidate = stripPrefix(token.trim());
  if (isExportTargetId(candidate)) {
    return { ok: true, target: candidate };
  }
  return { ok: false, token, candidate };
}

/**
 * The accumulating export-adapter registry ref (`ever.export`) — minted HERE, in the export family
 * (NOT @ever-zero/core). UNLIKE a `…ProviderRef` where exactly one provider wins, the export registry is
 * an accumulating set of opt-in targets: many `@ever-zero/export-*` adapters may be installed at once,
 * each a distinct target id (Principle 8/9). The resolved 037 provider + a future `0 export`/`0
 * adapters` read this to DISCOVER installed adapters by id.
 */
export const ExportAdapterRef: ProviderRef<ExportAdapterRegistry> =
  defineToken<ExportAdapterRegistry>("ever.export");

/**
 * MERGE many single-adapter `ExportAdapterRegistry` values into one composite (FR-001, the accumulating
 * set, Principle 8/9). `list()` concatenates every source's entries IN ORDER; `get(id)` returns the
 * FIRST source that answers (deterministic order; honest about the accumulating set, Principle 5). This
 * is the SAME merge the kernel's `resolveExportAdapters` performs structurally — exported here so a 046
 * test (or a host driving the registry directly) composes the accumulating registry identically. Pure;
 * owns no engine (NFR-004).
 */
export function mergeExportRegistries(
  registries: readonly ExportAdapterRegistry[],
): ExportAdapterRegistry {
  return {
    list() {
      return registries.flatMap((reg) => reg.list());
    },
    get(target: ExportTargetId) {
      for (const reg of registries) {
        const found = reg.get(target);
        if (found !== undefined) return found;
      }
      return undefined;
    },
  };
}
