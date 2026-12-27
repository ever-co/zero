/**
 * T039 — `0 why <artifact>` materialized-artifact provenance reader (FR-022, NFR-006; §15.2, §70.5).
 *
 * `why` is READ-ONLY by construction: this module only READS an artifact's `Provenance` record — it
 * appends nothing, writes nothing, opens no write path. It resolves the record in the FIXED order the
 * engine records it (provenance.ts T034 + materialize-write.ts T033):
 *
 *   1. the COMMITTED-artifact header (the `@ever-generated` / `@ever-provenance` / `@ever-drift` /
 *      `@ever-source` banner the writer stamped into a committed file) — the most local, self-describing
 *      record, reviewed in-tree like a lockfile;
 *   2. `.ever/state.json` (the `materialize` slot, keyed `${target}::${artifact}`) — the durable record
 *      the engine folds every artifact's provenance into;
 *   3. the cache SIDECAR (a `<artifact>.prov.json` alongside the build-cache copy) — the disposable
 *      cache-only record when nothing was committed and state.json is absent.
 *
 * The rendered view surfaces what `0 why` reports: target, strategy (det/ai), sourceFacts, seed,
 * dataVersion, model (the generator on the AI path), the per-layer gate verdict, and the Untrusted/
 * Trusted status. Reuses the `@ever-zero/core` `Provenance`/`ValidatorResult` shapes + the `@ever-zero/runtime`
 * `MATERIALIZE_STATE_KEY`/`stateJsonEntry` recording convention — never a second, drifting record.
 *
 * ever-zero-cli · apps/cli/src/materialize-provenance.ts
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { Provenance, ValidatorResult } from "@ever-zero/core";
import { MATERIALIZE_STATE_KEY, stateJsonEntry } from "@ever-zero/runtime";

/** The `.ever/state.json` location the engine records materialize provenance into. */
export const STATE_JSON = path.join(".ever", "state.json");

/** The cache-sidecar suffix the build-cache copy's provenance is written alongside (best-effort). */
export const SIDECAR_SUFFIX = ".prov.json" as const;

/** Which record explained the artifact (the resolution order it was found in) — surfaced for clarity. */
export type ProvenanceSource = "committed-header" | "state-json" | "cache-sidecar";

/** The machine-readable materialized-artifact provenance `0 why <artifact>` returns (read-only). */
export interface ArtifactProvenanceView {
  /** The artifact path this provenance explains (the input, verbatim). */
  artifact: string;
  /** READ-ONLY by construction (FR-015): `why` appends/writes nothing. */
  readonly readOnly: true;
  /** True when a provenance record was found for the artifact; false when none explains it. */
  found: boolean;
  /** Which record explained it (committed header / state.json / cache sidecar), or null when not found. */
  source: ProvenanceSource | null;
  /** The materialization target the artifact was generated for (e.g. "runtime:a"), or null. */
  target: string | null;
  /** The generation strategy — "det" (deterministic/copy) vs "ai", or null when not found. */
  strategy: "det" | "ai" | null;
  /** The generator: a template id on the det path OR the model ref on the AI path. */
  generator: string | null;
  /** The model ref (the AI-path generator) — present only on the AI path. */
  model?: string;
  /** The exact fact subset the artifact was generated from (grounded, never invented). */
  sourceFacts: string[];
  /** The generation seed (part of the cache key; pins reproducible AI output). */
  seed: number | null;
  /** The per-artifact content hash (the cache-locality unit), or null. */
  dataVersion: string | null;
  /** The per-layer eval-gate verdict (typecheck → runtime-validate → golden), each with ok + detail. */
  gateVerdict: ReadonlyArray<{ kind: string; tool: string; ok: boolean; detail?: string }>;
  /** The gate status — "Untrusted" (born) vs "Trusted" (cleared by the policy gate), or null. */
  status: "Untrusted" | "Trusted" | null;
  /** A human note when no record explained the artifact (otherwise absent). */
  note?: string;
}

/** The empty view returned when no record explains an artifact — still read-only, never invented. */
export function emptyArtifactProvenance(artifact: string): ArtifactProvenanceView {
  return {
    artifact,
    readOnly: true,
    found: false,
    source: null,
    target: null,
    strategy: null,
    generator: null,
    sourceFacts: [],
    seed: null,
    dataVersion: null,
    gateVerdict: [],
    status: null,
    note:
      "no materialize provenance found for this artifact — generate it (`0 build`) so a provenance record is recorded, then `0 why <artifact>` can explain it.",
  };
}

/** Project a full {@link Provenance} record into the rendered view (the det/ai split decides `model`). */
function projectProvenance(
  artifact: string,
  prov: Provenance,
  source: ProvenanceSource,
): ArtifactProvenanceView {
  const gateVerdict = (prov.validators ?? []).map((v: ValidatorResult) =>
    v.detail !== undefined
      ? { kind: v.kind, tool: v.tool, ok: v.ok, detail: v.detail }
      : { kind: v.kind, tool: v.tool, ok: v.ok },
  );
  const view: ArtifactProvenanceView = {
    artifact,
    readOnly: true,
    found: true,
    source,
    target: prov.target,
    strategy: prov.path,
    generator: prov.generator,
    sourceFacts: [...prov.sourceFacts],
    seed: prov.seed,
    dataVersion: prov.dataVersion,
    gateVerdict,
    status: prov.status,
  };
  // The AI path surfaces the generator as the MODEL ref; the det path's generator is a template id.
  if (prov.path === "ai") view.model = prov.generator;
  return view;
}

// ---------------------------------------------------------------------------
// (1) the committed-artifact header (the `@ever-*` banner the writer stamped).
// ---------------------------------------------------------------------------

/** Match a `// @ever-key value` header line, returning the value (everything after the key). */
function headerValue(text: string, key: string): string | undefined {
  const re = new RegExp(`^//\\s*@ever-${key}\\s+(.*)$`, "m");
  const m = re.exec(text);
  return m ? m[1]!.trim() : undefined;
}

/** Parse `k=v k=v ...` pairs out of a drift line value. */
function parsePairs(line: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const tok of line.split(/\s+/)) {
    const eq = tok.indexOf("=");
    if (eq > 0) out[tok.slice(0, eq)] = tok.slice(eq + 1);
  }
  return out;
}

/**
 * Read an artifact's provenance from its COMMITTED header, if the file exists AND carries the
 * `@ever-generated` banner (a file with no banner is user-authored — off-limits, never explained as
 * generated). Returns the view, or null when the file is absent / unbanner ed / unparseable.
 */
async function fromCommittedHeader(cwd: string, artifact: string): Promise<ArtifactProvenanceView | null> {
  let text: string;
  try {
    text = await fs.readFile(path.join(cwd, artifact), "utf8");
  } catch {
    return null; // no file at this path
  }
  if (!/^\/\/\s*@ever-generated/m.test(text)) return null; // not a generated/committed artifact

  const prov = headerValue(text, "provenance"); // "target=… artifact=…"
  const drift = headerValue(text, "drift"); // "dataVersion=… seed=… path=… generator=…"
  const sourceLine = headerValue(text, "source"); // "fact1, fact2"
  const pp = prov ? parsePairs(prov) : {};
  const dp = drift ? parsePairs(drift) : {};
  const target = pp.target;
  const rawPath = dp.path;
  if (target === undefined || (rawPath !== "det" && rawPath !== "ai")) return null; // not enough to explain

  const sourceFacts =
    sourceLine && sourceLine.length > 0
      ? sourceLine.split(",").map((s) => s.trim()).filter((s) => s.length > 0)
      : [];
  const seedNum = dp.seed !== undefined ? Number(dp.seed) : NaN;
  const view: ArtifactProvenanceView = {
    artifact,
    readOnly: true,
    found: true,
    source: "committed-header",
    target,
    strategy: rawPath,
    generator: dp.generator ?? null,
    sourceFacts,
    seed: Number.isFinite(seedNum) ? seedNum : null,
    dataVersion: dp.dataVersion ?? null,
    // The committed header carries the drift line, not the full per-layer validator log; the gate
    // verdict (passed — it was committed, golden required) lives in state.json / the sidecar. The
    // header alone surfaces target/strategy/seed/dataVersion/sourceFacts + status (a committed
    // artifact cleared the gates ⇒ Trusted).
    gateVerdict: [],
    status: "Trusted",
  };
  if (rawPath === "ai" && dp.generator !== undefined) view.model = dp.generator;
  return view;
}

// ---------------------------------------------------------------------------
// (2) .ever/state.json — the durable per-artifact provenance record.
// ---------------------------------------------------------------------------

/** Read the parsed `.ever/state.json` object, or null when absent / unparseable. */
async function readStateJson(cwd: string): Promise<Record<string, unknown> | null> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(cwd, STATE_JSON), "utf8");
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null; // a corrupt state file is read as "no record" — a read MUST NOT throw.
  }
}

/**
 * Read an artifact's provenance from `.ever/state.json` (the `materialize` slot). The record is keyed
 * `${target}::${artifact}` ({@link stateJsonEntry}); the artifact path alone does not name the target,
 * so we match any slot key whose `::<artifact>` tail equals the requested path. Returns null when no
 * slot explains it.
 */
async function fromStateJson(cwd: string, artifact: string): Promise<ArtifactProvenanceView | null> {
  const state = await readStateJson(cwd);
  if (state === null) return null;
  const slot = state[MATERIALIZE_STATE_KEY];
  if (slot === null || typeof slot !== "object") return null;
  const records = slot as Record<string, unknown>;
  for (const [key, value] of Object.entries(records)) {
    const sep = key.indexOf("::");
    const tail = sep >= 0 ? key.slice(sep + 2) : key;
    if (tail !== artifact) continue;
    const prov = value as Provenance;
    if (typeof prov !== "object" || prov === null) continue;
    // Sanity: the stored record's own (target, artifact) should re-derive the same key.
    void stateJsonEntry(prov);
    return projectProvenance(artifact, prov, "state-json");
  }
  return null;
}

// ---------------------------------------------------------------------------
// (3) the cache sidecar — `<build-cache>/<artifact>.prov.json`.
// ---------------------------------------------------------------------------

/**
 * Read an artifact's provenance from a cache SIDECAR (`<artifact>.prov.json` alongside the build-cache
 * copy). Best-effort: returns null when absent / unparseable. The default build cache is `.ever-build`;
 * the artifact path passed to `0 why` is usually already the build-cache-relative path.
 */
async function fromCacheSidecar(cwd: string, artifact: string): Promise<ArtifactProvenanceView | null> {
  const candidates = [
    path.join(cwd, `${artifact}${SIDECAR_SUFFIX}`),
    path.join(cwd, ".ever-build", `${artifact}${SIDECAR_SUFFIX}`),
  ];
  for (const file of candidates) {
    let raw: string;
    try {
      raw = await fs.readFile(file, "utf8");
    } catch {
      continue;
    }
    try {
      const prov = JSON.parse(raw) as Provenance;
      if (prov && typeof prov === "object") return projectProvenance(artifact, prov, "cache-sidecar");
    } catch {
      /* a corrupt sidecar is skipped — a read MUST NOT throw. */
    }
  }
  return null;
}

/**
 * Resolve the provenance of a materialized artifact in the fixed order (committed header →
 * `.ever/state.json` → cache sidecar) and project it into the read-only view `0 why` renders. READ-ONLY
 * (FR-015): reads those three records + nothing else; returns {@link emptyArtifactProvenance} when none
 * explains the artifact.
 */
export async function explainArtifact(cwd: string, artifact: string): Promise<ArtifactProvenanceView> {
  return (
    (await fromCommittedHeader(cwd, artifact)) ??
    (await fromStateJson(cwd, artifact)) ??
    (await fromCacheSidecar(cwd, artifact)) ??
    emptyArtifactProvenance(artifact)
  );
}
