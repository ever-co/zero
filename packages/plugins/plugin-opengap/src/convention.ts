/**
 * @ever-zero/plugin-opengap — the in-plugin OpenGap convention + recognizer (FR-001, FR-013, CON-001).
 *
 * `convention()` returns the in-plugin `OpenGapConvention` value
 * object (Divergence 2: NOT a core `Convention` member — 036's union is closed); `recognize()`
 * produces the honest `RecognitionReport` over the repo AS-IS. Both read-only.
 */

import { CONCEPT_MAP } from "./concept-map.js";
import { recognizeAgents } from "./concepts/agents.js";
import { recognizeHooks } from "./concepts/hooks.js";
import { recognizeInstructions } from "./concepts/instructions.js";
import { recognizeKnowledge } from "./concepts/knowledge.js";
import { recognizeMemory } from "./concepts/memory.js";
import { recognizeSkills } from "./concepts/skills.js";
import { recognizeTools } from "./concepts/tools.js";
import { recognizeWorkflows } from "./concepts/workflows.js";
import { readManifest } from "./agent-yaml.js";
import { isOpenGapRepo } from "./detect.js";
import { BUILTIN_FRAMEWORK } from "./compliance.js";
import { UNSUPPORTED_SUBJECTS } from "./support.js";
import { under } from "./fs.js";
import type {
  ConceptStatus,
  OpenGapConvention,
  OpenGapManifest,
  PartialItem,
  RecognitionReport,
} from "./contract.js";

/**
 * The in-plugin `OpenGapConvention` value object (Divergence 2: NOT a core `Convention` member —
 * 036's union is closed). It carries the standard's required fingerprint pair, is always plugin-gated
 * (opt-in), and holds the constant per-concept mapping table. Read-only; moves nothing.
 */
export function convention(): OpenGapConvention {
  return {
    id: "opengap",
    fingerprint: { requires: ["agent.yaml", "SOUL.md"] },
    pluginGated: true,
    concepts: CONCEPT_MAP,
  };
}

/** Derive the `compliance` ConceptStatus when the manifest declares a compliance block. */
function complianceStatus(root: string, manifest: OpenGapManifest): ConceptStatus | undefined {
  if (!manifest.compliance) return undefined;
  return { concept: "compliance", paths: [under(root, "agent.yaml")], strategy: "map" };
}

/**
 * Derive the honest `partial` + `unsupported` lists from the manifest FACTS: non-built-in compliance
 * frameworks are `partial` (SEC is the only built-in); out-of-scope top-level manifest keys
 * (`channels`/`schedules`) are `unsupported`. Never silently dropped, never faked.
 */
function honestGaps(manifest: OpenGapManifest): {
  partial: PartialItem[];
  unsupported: string[];
} {
  const partial: PartialItem[] = [];
  const unsupported: string[] = [];

  for (const fw of manifest.compliance?.frameworks ?? []) {
    if (fw.toLowerCase() !== BUILTIN_FRAMEWORK) {
      partial.push({
        subject: `compliance:${fw}`,
        reason: `framework not a built-in (SEC only)`,
        remedy: "add as a 047 framework package",
      });
    }
  }

  const raw = manifest as unknown as Record<string, unknown>;
  for (const subject of UNSUPPORTED_SUBJECTS) {
    if (raw[subject] !== undefined) unsupported.push(subject);
  }

  return { partial, unsupported };
}

/**
 * The honest recognition report over the repo AS-IS (read-only). When the fingerprint is absent the
 * report is empty (undefined manifest, no recognized concepts) — a non-OpenGap repo. Otherwise every
 * present concept is recognized at its as-is path, the compliance tier is noted, and the honest
 * partial/unsupported gaps are surfaced (never faked).
 */
export async function recognize(root: string): Promise<RecognitionReport> {
  if (!(await isOpenGapRepo(root))) {
    return { convention: "opengap", manifest: undefined, recognized: [], partial: [], unsupported: [] };
  }
  const manifest = await readManifest(root);
  const recognizers = [
    recognizeInstructions,
    recognizeSkills,
    recognizeMemory,
    recognizeKnowledge,
    recognizeTools,
    recognizeAgents,
    recognizeHooks,
    recognizeWorkflows,
  ];
  const recognized: ConceptStatus[] = [];
  for (const fn of recognizers) {
    const status = await fn(root);
    if (status) recognized.push(status);
  }
  let partial: PartialItem[] = [];
  let unsupported: string[] = [];
  if (manifest) {
    const compliance = complianceStatus(root, manifest);
    if (compliance) recognized.push(compliance);
    const gaps = honestGaps(manifest);
    partial = gaps.partial;
    unsupported = gaps.unsupported;
  }
  return { convention: "opengap", manifest, recognized, partial, unsupported };
}
