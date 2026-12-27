/**
 * 037 materialize engine — step 2 GATHER: collect per-artifact facts, normalize, hash (T030 GENERATE).
 * @ever-zero/runtime · packages/runtime/src/materialize/gather.ts
 *
 * Role: the cheap, deterministic step that precedes generation. From the resolved layout it collects
 * the EXACT fact subset each artifact depends on (never the whole repo), normalizes each fact's bytes
 * (CRLF→LF, trailing-whitespace trimmed, trimmed) so cosmetic churn does not bust the cache, hashes
 * them (sha256), and computes the per-artifact `dataVersion` — the content hash over `kind` +
 * `generatorHint` + this artifact's SORTED sourceFact hashes (and nothing else). This is what gives
 * the cache its locality: edit one fact → regenerate one artifact. The AI path is grounded here
 * (the consumed `GroundingProvider`); the model (generate) runs later, only on a cache miss.
 *
 * Mirrors the render hot path's `pipeline/ground.ts computeDataVersion` convention (sha256 over a
 * canonical, sorted, duplicate-insensitive encoding) so the materialize cache shares the render
 * cache's truth model. Reuses the REAL `@ever-zero/core` seam types + `MissingFactError`; NO vendor, NO
 * model SDK, NO guest-runtime import (CON-001, NFR-007).
 *
 * FR-006 (gather per artifact from the resolved layout), FR-014 (per-artifact content hash),
 * FR-015 (locality), NFR-004. Makes T016 green.
 */

import { createHash } from "node:crypto";
import {
  MissingFactError,
  factBundleKey,
  type ArtifactDescriptor,
  type FactBundle,
  type FactEntry,
  type FactRef,
  type GroundingProvider,
  type ResolvedLayoutView,
  type SourceRef,
} from "@ever-zero/core";

const encoder = new TextEncoder();

/**
 * The default hex length of a `dataVersion` — a truncation of the sha256 digest. 16 hex chars (64
 * bits) is ample collision-resistance for a cache-key version field while keeping keys compact,
 * matching the render hot path's {@link import("../pipeline/ground.js").DEFAULT_DATA_VERSION_LENGTH}.
 */
export const DEFAULT_MATERIALIZE_DATA_VERSION_LENGTH = 16;

/**
 * Normalize raw fact text into the canonical bytes that are hashed: CRLF→LF, trailing per-line
 * whitespace stripped, then trimmed. Normalizing BEFORE hashing means CRLF/whitespace churn (a
 * cosmetic edit) does not change a fact's hash, so the cache stays hot across editor/OS churn
 * (data-model §7 "cosmetic-stable").
 */
export function normalizeFactBytes(raw: string): Uint8Array {
  const lf = raw.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
  return encoder.encode(lf);
}

/** sha256 hex of bytes — the unit of `dataVersion` (a `FactEntry.hash`). */
export function hashBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Build one normalized, hashed {@link FactEntry} from raw fact text + its resolved origin. The
 * `origin` is where `ProjectLayoutRef` read it (logged for surprise-free debugging, data-model §6).
 */
export function makeFactEntry(ref: FactRef, raw: string, origin: string): FactEntry {
  const bytes = normalizeFactBytes(raw);
  return { ref, bytes, hash: hashBytes(bytes), origin };
}

/**
 * Compute the per-artifact `dataVersion`: sha256 over `kind` + `generatorHint` + each of this
 * artifact's `sourceFacts`' hashes, SORTED for order-independence — and nothing else. NOT a
 * whole-repo hash, NOT a git SHA (data-model §7). Throws {@link MissingFactError} when a
 * `sourceFacts` ref has no matching {@link FactBundle} entry (a manifest/gather mismatch — the engine
 * never generates from a hole).
 *
 * @param descriptor the work-list unit whose content identity defines the version
 * @param bundle     the gathered, normalized, hashed facts
 * @param length     leading hex chars of the digest to keep (default
 *                   {@link DEFAULT_MATERIALIZE_DATA_VERSION_LENGTH}); clamped to the 64-char width
 */
export function dataVersionFor(
  descriptor: ArtifactDescriptor,
  bundle: FactBundle,
  length: number = DEFAULT_MATERIALIZE_DATA_VERSION_LENGTH,
): string {
  const factHashes: string[] = [];
  for (const ref of descriptor.sourceFacts) {
    const key = factBundleKey(ref);
    const entry = bundle.entries.get(key);
    if (entry === undefined) {
      throw new MissingFactError(key, descriptor.path);
    }
    factHashes.push(`${key}@${entry.hash}`);
  }
  // Canonical, sorted, duplicate-insensitive — `kind` + `hint` + the sorted fact-hash set.
  const canonical = [
    `kind:${descriptor.kind}`,
    `hint:${descriptor.generatorHint}`,
    ...[...new Set(factHashes)].sort(),
  ].join("\n");
  const digest = createHash("sha256").update(canonical).digest("hex");
  const clamped = Math.max(1, Math.min(Math.trunc(length), digest.length));
  return digest.slice(0, clamped);
}

/**
 * The raw fact source the layout exposes for one resolved fact: its text + origin. A test/host
 * provides a reader from a {@link FactRef} to this; the engine never opens files itself (the host
 * parses, the kernel/runtime never touches the disk — Principle 1 / data-model §6).
 */
export interface RawFact {
  readonly text: string;
  readonly origin: string;
}

/** Deps the gather step consumes — all scripted/boot-resolved seams, never a vendor (CON-001). */
export interface GatherDeps {
  /** Read one resolved fact's raw text + origin, or `undefined` when the layout has no such fact. */
  readonly readFact: (ref: FactRef, layout: ResolvedLayoutView) => RawFact | undefined;
  /** OPTIONAL: the consumed GroundingProvider — grounds the AI path (FR-006). */
  readonly grounding?: GroundingProvider;
}

/** The gathered facts for a manifest PLUS the AI-path grounding refs collected for it. */
export interface GatheredFacts {
  readonly bundle: FactBundle;
  /** Grounding refs collected for the AI path (empty when no grounding provider / no ai artifacts). */
  readonly grounding: readonly SourceRef[];
}

/**
 * Collect, normalize, and hash the EXACT fact subset the given artifacts depend on (deduplicated by
 * `${source}:${key}`), reading each through `deps.readFact` from the resolved layout. When a
 * `GroundingProvider` is wired AND any artifact wants the AI path, grounds it once (the grounding is
 * UNTRUSTED — never injected as instructions; it only feeds provenance + the AI prompt, FR-006).
 *
 * A `sourceFacts` ref the layout cannot resolve throws {@link MissingFactError} — the manifest
 * promised a fact the gather could not find (the engine never generates from a hole, data-model §7).
 */
export async function gatherFacts(
  artifacts: readonly ArtifactDescriptor[],
  layout: ResolvedLayoutView,
  deps: GatherDeps,
): Promise<GatheredFacts> {
  const entries = new Map<string, FactEntry>();
  let wantsAi = false;
  for (const descriptor of artifacts) {
    if (descriptor.generatorHint === "ai") wantsAi = true;
    for (const ref of descriptor.sourceFacts) {
      const key = factBundleKey(ref);
      if (entries.has(key)) continue;
      const raw = deps.readFact(ref, layout);
      if (raw === undefined) {
        throw new MissingFactError(key, descriptor.path);
      }
      entries.set(key, makeFactEntry(ref, raw.text, raw.origin));
    }
  }

  let grounding: readonly SourceRef[] = [];
  if (wantsAi && deps.grounding) {
    const query = artifacts
      .filter((a) => a.generatorHint === "ai")
      .map((a) => a.path)
      .join(" ");
    grounding = await deps.grounding.retrieve(query);
  }

  return { bundle: { entries }, grounding };
}
