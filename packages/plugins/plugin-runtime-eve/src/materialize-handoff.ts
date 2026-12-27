/**
 * @ever-zero/plugin-runtime-eve · materialize-handoff.ts — the 037 hand-off + use-existing-agent (043).
 *
 * Role: declare `EVE_REQUIRED_ARTIFACTS` to the 037 `MaterializationProvider` and report the typed
 *   status. It GENERATES NOTHING and COMMITS NOTHING: when materialization is OFF it returns a typed
 *   {@link RuntimeArtifactStatus} `pending` (the missing Eve `agent/` paths, target = the generic
 *   `runtime:eve`) and fabricates nothing; when ON, the 037 engine owns produce/eval-gate/cache and
 *   this reports `satisfied`. A user's EXISTING `agent/` artifact (resolved via 036 `ProjectLayout`)
 *   is used AS-IS — only the GAP (paths the user has not already provided) is requested. The data repo
 *   stays code-free and nothing lands in `.ever/` (P1).
 *
 * FR/CON: FR-004/FR-005 (declare the manifest; hand off to 037; report pending when off; use an
 *   existing `agent/` as-is), CON-002 (declare-only; never generate here), Constitution P1 (facts not
 *   code; `.ever/` stays code-free), CL-5 (materialize into a configurable working dir, not `.ever/`).
 *
 * THIS UNIT (U3 — materialize hand-off + capabilities): `eveArtifactStatus` lands the typed hand-off
 *   over the 037 seam + the use-existing-agent gap (T021). It reads presence/shape only — it never
 *   reads fact bytes, never writes, never invokes a model.
 */

import type {
  MaterializationProvider,
  ResolvedLayoutView,
  RuntimeArtifactStatus,
  TargetContext,
} from "@ever-zero/core";
import { declareEveManifest, EVE_TARGET_ID } from "./manifest.js";

/** Options for {@link eveArtifactStatus}: the 037 context, the optional engine, and the 036 layout. */
export interface EveHandoffOptions {
  /** The 037 manifest-time context (presence/shape only — never fact bytes). */
  readonly ctx: TargetContext;
  /** The active 037 materialization engine, or `undefined` when materialization is OFF. */
  readonly provider?: MaterializationProvider;
  /** The 036 resolved-layout view used to detect a user's EXISTING `agent/` artifact (use-as-is). */
  readonly layout?: ResolvedLayoutView;
  /**
   * Eve `agent/` paths a user has ALREADY provided on disk (resolved via 036 `ProjectLayout`); each is
   * used AS-IS and EXCLUDED from the reported gap (never re-requested). Default: nothing pre-exists.
   */
  readonly existing?: readonly string[];
}

/**
 * Report the typed Eve artifact status WITHOUT generating anything (FR-004/FR-005; P1):
 *   - materialization ON (a 037 `provider` present): declare the manifest to the engine (which owns
 *     produce/eval-gate/cache) and report `satisfied` — the hand-off is cleared, nothing generated here;
 *   - materialization OFF: compute the GAP = the manifest's declared paths MINUS the user's `existing`
 *     `agent/` artifacts (used as-is). If the gap is empty → `satisfied` (nothing to materialize);
 *     otherwise → typed `pending` carrying the generic `runtime:eve` target + the EXACT missing paths.
 *
 * Deterministic + creds-free: identical input ⇒ identical status. Reads presence/shape only — never
 * fact bytes, never the filesystem, never a model. Fabricates NOTHING (P1).
 */
export function eveArtifactStatus(options: EveHandoffOptions): RuntimeArtifactStatus {
  // TODO(CL-5, docs/specs/043-plugin-runtime-eve/research.md, materialized-artifact location vs
  //   discovery root): the materialized `agent/` tree lands in the gitignored `runtime.eve.codegen.outDir`
  //   (NEVER under `.ever/`), while an EXISTING user `agent/` artifact is discovered via the 036 layout
  //   and used as-is — only the gap is requested. Revisit if 036 ever distinguishes a separate generated
  //   root from the discovery root; the gap computation below reads presence/shape only (no bytes).
  const { ctx, provider, existing } = options;

  // Materialization ON: hand the manifest to the 037 engine (it owns produce/eval-gate/cache). The
  // engine resolves the same manifest the runtime declares (the target delegates to declareManifest).
  if (provider !== undefined) {
    provider.requiredArtifacts(EVE_TARGET_ID, ctx);
    return { state: "satisfied" };
  }

  // Materialization OFF: report the GAP as typed pending, honoring an existing user `agent/` as-is.
  const declared = declareEveManifest(ctx).artifacts.map((a) => a.path);
  const present = new Set(existing ?? []);
  const missing = declared.filter((path) => !present.has(path));

  // The user already provided every artifact (a complete hand-authored `agent/`): nothing to do.
  if (missing.length === 0) {
    return { state: "satisfied" };
  }

  return {
    state: "pending",
    target: { name: EVE_TARGET_ID },
    missing,
  };
}
