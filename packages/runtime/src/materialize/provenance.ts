/**
 * 037 materialize engine — provenance RECORDING + the dev/test invariant guards (T034).
 * @ever-zero/runtime · packages/runtime/src/materialize/provenance.ts
 *
 * Role: the audit + safety leg of the DRIVE half — two pieces.
 *
 *  1. {@link recordProvenance} / {@link stateJsonEntry} — record each artifact's `Provenance` to the
 *     `.ever/state.json` state object (keyed `${target}::${artifact}`) and, when provided, to the cache
 *     SIDECAR. This is the record `0 why <artifact>` reads back (FR-022). The BUILD of the in-memory
 *     `Provenance` at generation time lives in the sibling `make-provenance.ts` (`buildProvenance`);
 *     this module is the RECORDING surface (a deliberately distinct concern).
 *
 *  2. {@link assertInvariants} — the dev/test guards the driver runs BEFORE returning the
 *     `Untrusted<MaterializedArtifact[]>`: I1 entered only for a NON-native target; I2 no artifact
 *     under `.ever/`; I3 a user-authored slot is never overwritten; I6 every emitted artifact is
 *     `Trusted` (the brand stripped only by the policy gate); I7 no raw secret VALUE inlined (secrets
 *     by name); export-no-ai an export target emits only deterministic/copy (FR-024/FR-026, invariants
 *     I1–I7). A violation throws {@link InvariantViolation} so a bug surfaces loudly in dev/test.
 *
 * Reuses the `@ever-zero/core` `Provenance`/`MaterializedArtifact` shapes; NO vendor (CON-001). Makes T021,
 * T022 green.
 */

import type { MaterializedArtifact, Provenance } from "@ever-zero/core";

const decoder = new TextDecoder();

/** The `.ever/state.json` slot under which materialize provenance records live. */
export const MATERIALIZE_STATE_KEY = "materialize" as const;

/** The cache SIDECAR port — a put of the provenance record alongside the cache entry (FR-022). */
export interface ProvenanceSidecar {
  put(key: string, record: Provenance): void | Promise<void>;
}

/** Options for {@link recordProvenance} — write to a state object and/or a cache sidecar. */
export interface RecordProvenanceOptions {
  /** The `.ever/state.json`-shaped object to fold the record into (under {@link MATERIALIZE_STATE_KEY}). */
  readonly state?: Record<string, unknown>;
  /** The cache sidecar (records the provenance alongside the cache entry). */
  readonly sidecar?: ProvenanceSidecar;
}

/** The `(key, record)` pair `0 why` reads back from `.ever/state.json` — key is `${target}::${artifact}`. */
export function stateJsonEntry(provenance: Provenance): [string, Provenance] {
  return [`${provenance.target}::${provenance.artifact}`, provenance];
}

/**
 * Record a `Provenance` record: fold it into the `.ever/state.json` state object (under
 * {@link MATERIALIZE_STATE_KEY}, keyed `${target}::${artifact}`) and, when a sidecar is provided, put
 * it alongside the cache entry. Pure plumbing — the record is exactly what the generator stamped + the
 * gate verdicts the driver merged. This is the `0 why <artifact>` input (FR-022).
 */
export async function recordProvenance(
  provenance: Provenance,
  options: RecordProvenanceOptions,
): Promise<void> {
  const [key, record] = stateJsonEntry(provenance);
  if (options.state) {
    const slot = (options.state[MATERIALIZE_STATE_KEY] as Record<string, unknown> | undefined) ?? {};
    slot[key] = record;
    options.state[MATERIALIZE_STATE_KEY] = slot;
  }
  if (options.sidecar) {
    await options.sidecar.put(key, record);
  }
}

// ---------------------------------------------------------------------------
// The dev/test invariant guards (I1/I2/I3/I6/I7 + export-no-ai). (T021)
// ---------------------------------------------------------------------------

/** Thrown when a materialize invariant is violated — surfaces loudly in dev/test (FR-024). */
export class InvariantViolation extends Error {
  readonly invariant: string;
  constructor(invariant: string, detail: string) {
    super(`materialize invariant ${invariant} violated: ${detail}`);
    this.name = "InvariantViolation";
    this.invariant = invariant;
  }
}

/** Options the invariant guards check against (the selection + the off-limits/secret/export sets). */
export interface AssertInvariantsOptions {
  readonly target: string;
  /** I1 — true iff the selection was native (the engine must NOT have been entered). */
  readonly isNativeSelection: boolean;
  /** I3 — the slots that are user-authored (no banner) and may never be emitted/overwritten. */
  readonly userAuthoredPaths?: ReadonlySet<string>;
  /** I7 — secret NAMES (allowed) — present only for documentation of the by-name rule. */
  readonly secretNames?: readonly string[];
  /** I7 — secret VALUES that must NEVER appear inlined in any artifact's bytes. */
  readonly secretValues?: readonly string[];
  /** export-no-ai — the artifact paths emitted for an EXPORT target (these may never be AI-path). */
  readonly exportArtifactPaths?: ReadonlySet<string>;
}

/** True when a path is under the `.ever/` fact namespace. */
function underEver(path: string): boolean {
  const norm = path.replace(/\\/g, "/");
  return norm === ".ever" || norm.startsWith(".ever/") || norm.includes("/.ever/");
}

/**
 * Assert the materialize invariants over the about-to-be-returned artifact set. Throws
 * {@link InvariantViolation} on the FIRST violation. Run by the driver in dev/test BEFORE returning the
 * `Untrusted<…>` so a regression cannot ship a `.ever/`-resident, still-`Untrusted`, secret-bearing, or
 * AI-from-an-export artifact (FR-024, FR-026, invariants I1/I2/I3/I6/I7).
 */
export function assertInvariants(
  artifacts: readonly MaterializedArtifact[],
  options: AssertInvariantsOptions,
): void {
  // I1 — the engine is entered ONLY for a non-native target.
  if (options.isNativeSelection) {
    throw new InvariantViolation("I1", "the engine was entered for a NATIVE selection (it must short-circuit above the engine)");
  }

  const userAuthored = options.userAuthoredPaths ?? new Set<string>();
  const exportPaths = options.exportArtifactPaths ?? new Set<string>();
  const secretValues = options.secretValues ?? [];

  for (const a of artifacts) {
    // I2 — no artifact path is under .ever/.
    if (underEver(a.path)) {
      throw new InvariantViolation("I2", `artifact "${a.path}" is under .ever/ (the fact namespace; generated code is a build artifact)`);
    }
    // I3 — a user-authored slot is never overwritten/emitted.
    if (userAuthored.has(a.path)) {
      throw new InvariantViolation("I3", `artifact "${a.path}" is a user-authored slot (off-limits; bring-your-own-code is never overwritten)`);
    }
    // I6 — every emitted artifact is Trusted (the brand was stripped only by the policy gate).
    if (a.provenance.status !== "Trusted") {
      throw new InvariantViolation("I6", `artifact "${a.path}" is still ${a.provenance.status} (only the policy gate clears the brand)`);
    }
    // export-no-ai — an export target emits only deterministic/copy (FR-026).
    if (exportPaths.has(a.path) && a.provenance.path === "ai") {
      throw new InvariantViolation("export-no-ai", `export artifact "${a.path}" was produced by the AI path (export emits only deterministic/copy)`);
    }
    // I7 — no raw secret VALUE inlined into an artifact (secrets are referenced BY NAME).
    if (secretValues.length > 0) {
      const text = decoder.decode(a.bytes);
      for (const value of secretValues) {
        if (value.length > 0 && text.includes(value)) {
          throw new InvariantViolation("I7", `artifact "${a.path}" inlines a raw secret value (secrets must be referenced BY NAME, Principle 9)`);
        }
      }
    }
  }
}
