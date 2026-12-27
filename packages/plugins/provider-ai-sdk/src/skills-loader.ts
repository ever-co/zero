/**
 * @ever-zero/provider-ai-sdk · skills-loader.ts — the three-level progressive-disclosure loader for
 * `SKILL.md` skills the render Agent activates (027-agentic-primitives §16b.1; FR-004, FR-005,
 * FR-006, FR-014, NFR-008).
 *
 * Skills load by Discovery → Activation → Execution:
 *   - level 1 (Discovery):  ONLY `manifest.name` + `manifest.description` enter the render prompt;
 *   - level 2 (Activation): the full SKILL.md Markdown body loads ONLY when a request matches;
 *   - level 3 (Execution):  bundled scripts/references/templates are read or run ON DEMAND — the
 *                           script's SOURCE is NEVER loaded into the model context, and executing a
 *                           bundled script clears the §58 policy gate FIRST (FR-014).
 *
 * The SKILL.md *recipe* (front-matter + body + references) is a committed FACT under `.ever/skills/`
 * (§13.1, §45); any CODE a skill bakes is cached OUTSIDE the repo and never committed (FR-006). This
 * loader exposes the recipe and routes bake/exec through a repo-EXTERNAL path, never writing code
 * back into the data repo (Principle 1).
 *
 * Vendor edge: NONE. This module turns the core's vendor-free `SkillRef` shapes (@ever-zero/core) into
 * the level-1 prompt fragment + the gated activation/execution helpers the loop uses; the model SDK
 * is touched only in tool-loop.ts.
 */

import type {
  SkillRef,
  SkillBody,
  SkillManifest,
  BundledResource,
  PolicyGateHook,
  GateDecision,
} from "./tokens.js";

/** The level-1 metadata that is the ONLY skill surface entering the render prompt by default. */
export interface SkillMetadataLine {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

/**
 * Render the level-1 (Discovery) skill metadata for the prompt — `name` + `description` ONLY, never
 * the body or bundled bytes (§16b.1, FR-005). This is the "just enough for the model to know when
 * each skill should be used" fragment; it keeps the prompt small (the ~84% token reduction §16b.2).
 */
export function skillMetadata(skills: ReadonlyArray<SkillRef>): SkillMetadataLine[] {
  return skills.map((s) => ({
    id: s.id,
    name: s.manifest.name,
    description: s.manifest.description,
  }));
}

/**
 * Frame the level-1 skill metadata as an inert prompt block. ONLY name+description appear — the
 * body and bundled files are absent until activation/execution (FR-005, NFR-002). Returns "" when
 * no skills are enabled so a baseline render adds nothing to the prompt (FR-002, acceptance #1).
 */
export function frameSkillsForPrompt(skills: ReadonlyArray<SkillRef>): string {
  if (skills.length === 0) return "";
  const lines = skillMetadata(skills).map(
    // `id`/`name`/`description` come from a SKILL.md manifest (model-influenced bytes), so any line
    // break or `[ ]` is neutralized — a crafted description can't forge a new `[skill …]` envelope
    // or inject a directive line into the prompt block (defense-in-depth, §16b.1; mirrors safety.ts).
    (m) => `  [skill ${neutralize(m.id)}] ${neutralize(m.name)}: ${neutralize(m.description)}`,
  );
  return [
    "<available-skills>",
    "These SKILLs may help. Only their name+description are shown; request a skill by name to load",
    "its full instructions (this is progressive disclosure — the body is NOT loaded yet).",
    ...lines,
    "</available-skills>",
  ].join("\n");
}

/**
 * Neutralize the characters in a skill-metadata field that could forge a `[skill …]` envelope or a
 * line break (`[`, `]`, `\n`, `\r`, `\\`) when interpolated into the prompt block. A backslash-escape
 * keeps the value human-readable; NO-OP for normal names/descriptions (mirrors safety.ts framing).
 */
function neutralize(value: string): string {
  return value.replace(/[\\[\]\r\n]/g, (c) => (c === "\n" ? "\\n" : c === "\r" ? "\\r" : `\\${c}`));
}

/** A degrade outcome — a gate denial that proceeds without the capability, attributably (FR-021). */
export interface SkillGateDenied {
  readonly ok: false;
  readonly reason: string;
}

/** Activation succeeded — the level-2 body is now available (the loop may feed it in). */
export interface SkillActivated {
  readonly ok: true;
  readonly id: string;
  readonly manifest: SkillManifest;
  readonly body: SkillBody;
}

export type ActivateResult = SkillActivated | SkillGateDenied;

/**
 * Level-2 ACTIVATION: load the full `SKILL.md` body for a matched skill, AFTER clearing the §58
 * gate (`kind: 'skill', level: 2`). A denial DEGRADES — it returns `{ ok: false, reason }` so the
 * render proceeds without the skill rather than crashing or bypassing the gate (FR-014, FR-021).
 */
export async function activateSkill(
  skill: SkillRef,
  gate: PolicyGateHook,
): Promise<ActivateResult> {
  const decision = await gate.check({ kind: "skill", skill: skill.id, level: 2 });
  if (!decision.allow) {
    return { ok: false, reason: gateReason(decision, `skill "${skill.id}" activation denied`) };
  }
  const body = await skill.loadBody();
  return { ok: true, id: skill.id, manifest: skill.manifest, body };
}

/** Execution succeeded — the bundled resource's bytes (NOT its source-in-context) are available. */
export interface BundledOpened {
  readonly ok: true;
  readonly path: string;
  readonly kind: BundledResource["kind"];
  readonly bytes: Uint8Array;
}

export type OpenBundledResult = BundledOpened | SkillGateDenied;

/**
 * Level-3 EXECUTION: read or run a bundled resource ON DEMAND, AFTER clearing the §58 gate
 * (`kind: 'skill', level: 3`). The script's SOURCE is never loaded into the model context — the
 * runner calls `resource.open()` only after the gate clears, holding bundled-script execution to
 * the SAME banned-pattern/allowlist/budget gate as generated code (§58, §16b.1, FR-014). A denial
 * DEGRADES (FR-021).
 */
export async function openBundled(
  skillId: string,
  resource: BundledResource,
  gate: PolicyGateHook,
): Promise<OpenBundledResult> {
  const decision = await gate.check({ kind: "skill", skill: skillId, level: 3 });
  if (!decision.allow) {
    return {
      ok: false,
      reason: gateReason(decision, `skill "${skillId}" bundled "${resource.path}" execution denied`),
    };
  }
  // The gate cleared: only NOW is the resource read/executed (its source never entered context).
  const bytes = await resource.open();
  return { ok: true, path: resource.path, kind: resource.kind, bytes };
}

/** A truthy, attributable reason for a degrade (FR-021, NFR-004). */
function gateReason(decision: GateDecision, fallback: string): string {
  return decision.reason && decision.reason.length > 0 ? decision.reason : fallback;
}
