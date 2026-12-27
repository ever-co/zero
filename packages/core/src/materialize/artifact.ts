/**
 * 037 materialization seam — artifact + fact shapes (the work-list units).
 * @ever-zero/core · packages/core/src/materialize/artifact.ts
 *
 * Role: the vendor-free SHAPES the generation/materialization layer is expressed over — the
 * load-bearing `ArtifactDescriptor` work-list unit, the artifact/fact-source enums, the gathered
 * `Fact*` records, the per-run `TargetContext`, and the born-`Untrusted` `MaterializedArtifact`.
 * Vendored from `docs/specs/037-generation-layer/contracts/generation-layer.ts` over the REAL
 * `@ever-zero/core` primitives — generated code is a BUILD artifact, never a fact (Principle 1).
 *
 * FR/CON: FR-001 (the one native seam), FR-002 (the target declares WHAT it needs), FR-022
 *   (provenance per artifact), CON-001/NFR-007 (the seam carries NO guest-runtime / model SDK /
 *   vendor — only interface shapes). Generic, native phrasing: a "materialization target" is an
 *   opaque id (e.g. "runtime:a" / "export:b"); NO product names appear here.
 *
 * Interface-only. Imports ONLY the real core `Provenance` shape (sibling) — no vendor.
 */

import type { Provenance } from "./provenance.js";

/** Opaque, generic materialization-target id. No product names — e.g. "runtime:a" | "export:b". */
export type TargetRef = string;

/**
 * How the engine should TRY to produce an artifact. A HINT, not a contract: step 3 may DOWNGRADE
 * an `ai` hint to `deterministic` if it finds a 1:1 map, but may NEVER UPGRADE a `copy` to `ai`
 * — `copy` is a hard zero-translation guarantee (data-model §4 binding rules).
 */
export type GeneratorHint = "deterministic" | "ai" | "copy";

/** The artifact category. Generic, native — no external runtime/framework named (data-model §4.1). */
export type ArtifactKind =
  | "agent-entry" // the runtime's agent entry module (default-export shape)
  | "tool-module" // a typed tool module
  | "channel-module" // an inbound-channel module
  | "connection-module" // an external-connection module
  | "schedule-module" // a scheduled-task module
  | "sandbox-module" // a sandbox-selection module
  | "instructions" // the assembled identity/instructions artifact
  | "skill-copy" // a portable SKILL.md (+ assets) copied VERBATIM
  | "route-handler" // an optional HTTP route/guard handler
  | "framework-prompt"; // a single export-adapter artifact

/** The recognized fact-source catalog — each an existing Ever Zero concept (data-model §6). */
export type FactSource =
  | "config"
  | "instructions"
  | "tool"
  | "skill"
  | "subagent"
  | "schedule"
  | "sandbox"
  | "connection";

/** A precise pointer to ONE fact this artifact depends on. NEVER points at code (Principle 1). */
export interface FactRef {
  readonly source: FactSource;
  readonly key: string; // e.g. "tools/search" | "agent.model" | "sandbox"
}

/**
 * The load-bearing work-list unit. `dataVersion` is `undefined` after step 1 and STAMPED in step 2
 * once `sourceFacts` are read (see `computeDataVersion`) — the per-artifact content hash that gives
 * the cache its locality (edit one fact → regenerate one artifact).
 */
export interface ArtifactDescriptor {
  readonly path: string; // target-relative output path
  readonly kind: ArtifactKind;
  /** A HINT: 'ai' MAY downgrade to 'deterministic'; 'copy' may NEVER upgrade (hard zero-translation). */
  readonly generatorHint: GeneratorHint;
  readonly required: boolean; // true iff the runtime's validator fails without it (may be computed)
  readonly sourceFacts: readonly FactRef[]; // the EXACT fact subset (not the whole repo)
  readonly dataVersion?: string; // stamped in step 2
}

/**
 * A target's required-artifacts list. A sub-agent is modeled as a NESTED manifest, not a flat
 * descriptor, so recursion is explicit (data-model §4).
 */
export interface ArtifactManifest {
  readonly target: TargetRef;
  readonly artifacts: readonly ArtifactDescriptor[];
  readonly nested?: readonly ArtifactManifest[];
}

/**
 * The feature-036 resolved-layout view (which concept resolved where). MINIMAL local placeholder:
 * `ProjectLayoutRef` ships later (036); this is the additive seam boundary so step-1 manifests can
 * be PURE over presence/shape (never fact bytes).
 */
export interface ResolvedLayoutView {
  /** `where('skill','triage')` -> the resolved origin, or undefined if absent. */
  where(source: FactSource, key: string): string | undefined;
}

/** Read-only projection a target may see at manifest time — shape/presence, not content (data-model §3). */
export interface TargetContext {
  readonly layout: ResolvedLayoutView; // from ProjectLayoutRef (feature 036)
  readonly config: { readonly model?: string; readonly sandbox?: string };
  readonly capabilities: ReadonlySet<string>; // e.g. "channels" | "schedules" (presence only)
}

// ---------------------------------------------------------------------------
// Facts (step 2) — gathered, normalized, hashed. `dataVersion` is per-artifact.
// ---------------------------------------------------------------------------

export interface FactEntry {
  readonly ref: FactRef;
  readonly bytes: Uint8Array; // normalized content (LF-only, trimmed)
  readonly hash: string; // sha256 of bytes — the unit of dataVersion
  readonly origin: string; // where ProjectLayoutRef resolved it (logged)
}

export interface FactBundle {
  /** Keyed by `${source}:${key}` (deduplicated). */
  readonly entries: ReadonlyMap<string, FactEntry>;
}

/**
 * A produced artifact, born `Untrusted` (cleared only by the policy gate). `path` is where it is
 * written (the gitignored build cache by default); `provenance` is the audit record `0 why` reads.
 */
export interface MaterializedArtifact {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly provenance: Provenance;
}

/** A candidate artifact handed to the step-4 validator (descriptor + produced bytes). */
export interface BuiltArtifact {
  readonly descriptor: ArtifactDescriptor;
  readonly bytes: Uint8Array;
}

/** Compose the `${source}:${key}` bundle key for a {@link FactRef} (the one canonical join). */
export function factBundleKey(ref: FactRef): string {
  return `${ref.source}:${ref.key}`;
}

/**
 * Structural guard that a value is a plausible {@link ArtifactDescriptor} (has the load-bearing
 * `path`/`kind`/`generatorHint`/`required`/`sourceFacts` work-list fields). Lets the engine and the
 * conformance suite assert "this is a work-list unit" at runtime without importing any vendor.
 */
export function isArtifactDescriptor(value: unknown): value is ArtifactDescriptor {
  if (typeof value !== "object" || value === null) return false;
  const d = value as Partial<ArtifactDescriptor>;
  return (
    typeof d.path === "string" &&
    typeof d.kind === "string" &&
    typeof d.generatorHint === "string" &&
    typeof d.required === "boolean" &&
    Array.isArray(d.sourceFacts)
  );
}
