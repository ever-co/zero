/**
 * Skills — three-level progressive disclosure at render time (027, §16b.1).
 *
 * The runtime side of Skills: which skill METADATA enters the prompt (level 1 only — name +
 * description), when a request ACTIVATES a skill body (level 2), and the gate that guards a
 * level-3 bundled-script execution. The SKILL.md FORMAT (front-matter validation) and the catalog
 * live in @ever-zero/core / @ever-zero/catalog (027 core change); this module assembles the active skill set
 * for a render and enforces the lazy-load + gate semantics.
 *
 * Grounding: §16b.1 (progressive disclosure; Discovery → Activation → Execution), FR-005/FR-014.
 */

import { clearGate } from './gate.js';
import type {
  PolicyGate,
  SkillBody,
  SkillManifest,
  SkillRef,
} from './contracts.js';

/** The open Agent-Skills front-matter pattern (§16b.1, NFR-008). */
export const SKILL_NAME_PATTERN = /^[a-z0-9-]{1,64}$/;
export const SKILL_DESCRIPTION_MAX = 1024;

/** Why a manifest failed validation — surfaced by {@link validateSkillManifest} for diagnostics. */
export type SkillManifestIssue =
  | 'name-empty'
  | 'name-pattern'
  | 'description-empty'
  | 'description-too-long';

/**
 * Validate an Agent-Skills manifest, returning the SPECIFIC reasons it failed (empty when valid).
 * The boolean {@link isValidSkillManifest} is the predicate form; this surfaces *why* for clearer
 * discovery-time errors (FR-004). Defensive against a malformed manifest whose fields are not even
 * strings (e.g. arriving from untyped catalog/config input).
 */
export function validateSkillManifest(m: SkillManifest): SkillManifestIssue[] {
  const issues: SkillManifestIssue[] = [];
  const name = typeof m?.name === 'string' ? m.name : '';
  const description = typeof m?.description === 'string' ? m.description : '';

  if (name.length === 0) issues.push('name-empty');
  else if (!SKILL_NAME_PATTERN.test(name)) issues.push('name-pattern');

  if (description.length === 0) issues.push('description-empty');
  else if (description.length > SKILL_DESCRIPTION_MAX) issues.push('description-too-long');

  return issues;
}

/** Is a manifest a valid Anthropic Agent-Skills artifact? (rejected at discovery if not, FR-004). */
export function isValidSkillManifest(m: SkillManifest): boolean {
  return validateSkillManifest(m).length === 0;
}

/**
 * The level-1 disclosure — the ONLY thing that enters the prompt by default (§16b.1). A small
 * "name: description" line per skill; the body is NOT loaded until activation. Invalid manifests are
 * filtered out (never surfaced to the model). Duplicate skill names collapse to the first occurrence
 * so a doubly-contributed skill cannot bloat the prompt (the catalog accumulates contributions, §32).
 */
export function disclosureMetadata(skills: readonly SkillRef[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const s of skills) {
    if (!isValidSkillManifest(s.manifest)) continue;
    if (seen.has(s.manifest.name)) continue;
    seen.add(s.manifest.name);
    lines.push(`${s.manifest.name}: ${s.manifest.description}`);
  }
  return lines.join('\n');
}

/**
 * Activate a skill — load its body (disclosure level 2) only when a request matches (§16b.1).
 * Clears the §58 gate before loading; on deny the render degrades (the body is not loaded).
 *
 * Defensive: an invalid manifest never activates (it would never have entered the prompt at level 1),
 * and a `loadBody()` that throws degrades to `undefined` rather than crashing the render (FR-021).
 */
export async function activateSkill(
  skill: SkillRef,
  gate?: PolicyGate,
): Promise<SkillBody | undefined> {
  if (!isValidSkillManifest(skill.manifest)) return undefined; // never activate an invalid skill
  const decision = await clearGate(gate, { kind: 'skill', skill: skill.id, level: 2 });
  if (!decision.allow) return undefined; // degrade — skill not activated (FR-021)
  try {
    return await skill.loadBody();
  } catch {
    return undefined; // a failed body load degrades, never crashes (FR-021)
  }
}

/**
 * Execute a bundled resource (disclosure level 3) — read or run on demand. A SCRIPT execution is
 * held to the SAME §58 gate as generated code (FR-014). Returns the bytes, or undefined on deny, a
 * missing resource, or a failed open.
 */
export async function openBundled(
  skill: SkillRef,
  body: SkillBody,
  path: string,
  gate?: PolicyGate,
): Promise<Uint8Array | undefined> {
  const resource = body.bundled?.find((b) => b.path === path);
  if (!resource) return undefined;
  // A level-3 SCRIPT execution clears the gate (FR-014); references/templates still clear it too.
  const decision = await clearGate(gate, { kind: 'skill', skill: skill.id, level: 3 });
  if (!decision.allow) return undefined; // degrade — bundled resource not opened
  try {
    return await resource.open();
  } catch {
    return undefined; // a failed open degrades, never crashes (FR-021)
  }
}
