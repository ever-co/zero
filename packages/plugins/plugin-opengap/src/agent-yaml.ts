/**
 * @ever-zero/plugin-opengap — the `agent.yaml` -> facts/DeclarativeSelection bridge (FR-003, FR-015, P1, P9).
 *
 * Reads `agent.yaml` as DECLARATIVE FACTS (yaml parse + shape-validate) and NEVER transcribes it to a
 * `ever.yml` on disk. `bridgeSelection` produces a DeclarativeSelection FRAGMENT
 * (model.preferred/fallback/constraints + runtime constraints) the HOST passes to the kernel; secrets
 * BY NAME only (P9); the kernel never opens `agent.yaml`. Read-only.
 *
 * TODO([NEEDS CLARIFICATION] T050 — `extends`/`dependencies` cross-repo composition). v1 reports
 * single-inheritance `extends` and mounted `dependencies` as NOT-YET-SUPPORTED (the default), which
 * keeps the manifest's needs `net:[]`/`secrets:[]`: resolving an external parent reaches outside the
 * repo and is a larger trust surface than single-repo recognition. The alternative (recognize under a
 * strict least-privilege fetch policy) is deferred.
 * → spec.md "Clarifications" (item: `extends`/`dependencies`); plan.md "Complexity & Risks"
 *   (Cross-repo composition). ROUTED TO GOVERNANCE.
 *
 * TODO([NEEDS CLARIFICATION] T050 — `ever.yml` vs `agent.yaml` precedence). When both an explicit
 * `ever.yml` value and a recognized `agent.yaml` field cover the same selection concern, precedence
 * must be deterministic and logged. Proposed default: explicit `ever.yml` WINS (the Ever Zero-native
 * override surface), logged. `bridgeSelection` here produces a FRAGMENT only; the HOST merges it under
 * the pinned precedence (the plugin never writes `ever.yml`).
 * → spec.md "Clarifications" (item: `ever.yml` vs `agent.yaml` precedence); plan.md "Complexity &
 *   Risks". ROUTED TO GOVERNANCE.
 *
 * TODO([NEEDS CLARIFICATION] T050 — Supported standard version(s)). `readManifest` reads `version`
 * (and any `spec_version`) as facts but does NOT yet gate on a targeted standard version; the
 * forward/back-compat policy (recognize-with-honest-gaps vs. report-unsupported for a newer version)
 * is pinned with the detection-side version TODO in `detect.ts`.
 * → spec.md "Clarifications" (item: Supported standard version(s)); plan.md "Complexity & Risks".
 *   ROUTED TO GOVERNANCE.
 */

import { parse as parseYaml } from "yaml";

import { isFile, readText, under } from "./fs.js";
import type { DeclarativeSelectionFragment, OpenGapManifest } from "./contract.js";

/** A loosely-typed view of the parsed YAML before shape-narrowing. */
type RawManifest = Record<string, unknown>;

/** Is `value` a plain (non-array) object? */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parse `agent.yaml` as FACTS. Returns `undefined` when absent, unparseable, or missing the
 * standard's required string fields (`name`/`version`/`description`) — never throws, never invents.
 * Read-only.
 */
export async function readManifest(root: string): Promise<OpenGapManifest | undefined> {
  const path = under(root, "agent.yaml");
  if (!(await isFile(path))) return undefined;
  const text = await readText(path);
  if (text === undefined) return undefined;
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch {
    return undefined;
  }
  if (!isObject(raw)) return undefined;
  const m = raw as RawManifest;
  if (
    typeof m.name !== "string" ||
    typeof m.version !== "string" ||
    typeof m.description !== "string"
  ) {
    return undefined; // missing the standard's required fields — not a valid OpenGap manifest.
  }
  // The shape is structurally compatible with OpenGapManifest (extra v0.4 keys are carried as facts
  // and reported by the support record, never invented). Read as facts; never transcribed to disk.
  return m as unknown as OpenGapManifest;
}

/**
 * Produce the host `DeclarativeSelection` FRAGMENT from a recognized manifest: the selection-relevant
 * model + runtime fields. Secrets are referenced BY NAME only (P9); `agent.yaml` declares none today,
 * so `secrets` is always `{}`. The kernel never opens `agent.yaml` — the host merges this fragment.
 */
export function bridgeSelection(manifest: OpenGapManifest): DeclarativeSelectionFragment {
  const fragment: { -readonly [K in keyof DeclarativeSelectionFragment]: DeclarativeSelectionFragment[K] } = {
    secrets: {}, // P9: secrets BY NAME only; never inlined. agent.yaml carries none.
  };
  if (manifest.model) fragment.model = manifest.model;
  if (manifest.runtime) fragment.runtime = manifest.runtime;
  return fragment;
}
