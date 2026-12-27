/**
 * Skills — `SKILL.md` folders with three-level progressive disclosure.
 * @ever-zero/core · packages/core/src/agentic/skills.ts
 *
 * Feature 027-agentic-primitives (§16b.1). A Skill is a folder containing a `SKILL.md` in
 * Anthropic's OPEN Agent-Skills format (portable across Claude.ai, Claude Code, the Agent SDK,
 * and the Developer Platform — NFR-008). Ever Zero adopts the open standard verbatim: NO Ever Zero-only
 * front-matter field is added, so an Ever Zero skill stays a valid Agent-Skills artifact.
 *
 * Interface-only. MUST NOT import any model SDK / agent framework / skills runtime — only
 * the validator-agnostic Standard-Schema description layer where a schema is needed. The
 * progressive-disclosure LOADER that actually reads bytes lives in the runner adapter
 * (007-provider-ai-sdk `skills-loader.ts`); this file declares the shapes it satisfies.
 *
 * Three-level progressive disclosure (Discovery → Activation → Execution), §16b.1:
 *   - level 1 (metadata): only `name` + `description` enter the prompt by default;
 *   - level 2 (body): the full SKILL.md Markdown body loads ONLY when a request matches;
 *   - level 3 (bundled): scripts / references / templates are read or executed ON DEMAND,
 *     NEVER loaded into the model context up front. Executing a bundled script clears the
 *     §58 policy-before-execution gate (FR-014).
 */

/** Disclosure level: metadata → body → bundled (Discovery → Activation → Execution), §16b.1. */
export type DisclosureLevel = 1 | 2 | 3;

/**
 * The `SKILL.md` YAML front-matter — Anthropic's open Agent-Skills format (§16b.1). This is
 * disclosure level 1: the ONLY part that enters the render prompt by default and the only part
 * the Skills catalog ships (§72.8). Validate with {@link isValidSkillName} /
 * {@link isValidSkillDescription} (or `contracts/skill.schema.json`) at DISCOVERY — a violation
 * MUST be rejected, never silently loaded (FR-004, NFR-008, spec edge case).
 */
export interface SkillManifest {
  /** REQUIRED. ≤ 64 chars; lowercase letters, digits, hyphens — i.e. `/^[a-z0-9-]{1,64}$/`. */
  readonly name: string;
  /** REQUIRED. Non-empty; ≤ 1024 chars. The level-1 disclosure that decides activation. */
  readonly description: string;
}

/** Maximum `SkillManifest.name` length (open-standard, §16b.1). */
export const SKILL_NAME_MAX = 64;
/** Maximum `SkillManifest.description` length (open-standard, §16b.1). */
export const SKILL_DESCRIPTION_MAX = 1024;
/** The open-standard `name` pattern (lowercase letters, digits, hyphens; 1–64 chars). */
export const SKILL_NAME_PATTERN = /^[a-z0-9-]{1,64}$/;

/** A bundled file/script/template the body links to — disclosure level 3 (§16b.1). */
export interface BundledResource {
  /** Path RELATIVE to the skill folder. */
  readonly path: string;
  readonly kind: "script" | "reference" | "template";
  /**
   * Read / execute on demand (level 3) — NEVER loaded into the model context up front (§16b.1).
   * Executing a bundled script MUST clear the §58 gate first (FR-014); the runner is responsible
   * for routing through `gate.check({ kind: 'skill', level: 3, ... })` before calling `open()`.
   */
  open(): Promise<Uint8Array>;
}

/** Disclosure level 2 (the Markdown body) + level 3 (bundled files/scripts), loaded lazily. */
export interface SkillBody {
  /** The SKILL.md Markdown body — disclosure level 2, loaded only on a match (§16b.1, FR-005). */
  readonly instructions: string;
  /** Disclosure level 3 — read/executed on demand, never up front. */
  readonly bundled?: readonly BundledResource[];
}

/**
 * What `GenOpts.skills` carries. At disclosure level 1 only `manifest` (name+description) is
 * loaded into the prompt; the body (level 2) and bundled files (level 3) load lazily via
 * {@link loadBody}/{@link BundledResource.open} only on a match / on demand (§16b.1, FR-005).
 */
export interface SkillRef {
  /** Stable id — the folder name under `.ever/skills/`, e.g. "query-postgres". */
  readonly id: string;
  /** Disclosure level 1 — the only thing in the prompt by default. */
  readonly manifest: SkillManifest;
  /** Lazy: load the full SKILL.md body (level 2) only when a request matches (§16b.1, FR-005). */
  loadBody(): Promise<SkillBody>;
}

/**
 * Is this a valid open-standard skill `name` (`/^[a-z0-9-]{1,64}$/`)? Discovery MUST reject a
 * skill whose name fails this, rather than load it (FR-004, NFR-008). Mirrors
 * `contracts/skill.schema.json`'s `name` constraint.
 */
export function isValidSkillName(name: string): boolean {
  return SKILL_NAME_PATTERN.test(name);
}

/**
 * Is this a valid open-standard skill `description` (non-empty, ≤ {@link SKILL_DESCRIPTION_MAX}
 * chars by default)? Discovery MUST reject a skill whose description fails this (FR-004). Mirrors
 * `contracts/skill.schema.json`.
 *
 * @param description the description string to check
 * @param max         the inclusive upper bound (defaults to the open-standard
 *                    {@link SKILL_DESCRIPTION_MAX}); pass a stricter value for a tightened catalog.
 */
export function isValidSkillDescription(
  description: string,
  max: number = SKILL_DESCRIPTION_MAX,
): boolean {
  return description.length >= 1 && description.length <= max;
}

/** The successful result of {@link validateSkillManifest}: the typed, validated manifest. */
export interface SkillManifestOk {
  readonly ok: true;
  readonly manifest: SkillManifest;
}

/** The failed result of {@link validateSkillManifest}: a non-empty list of human-readable issues. */
export interface SkillManifestError {
  readonly ok: false;
  readonly issues: string[];
}

/** The discriminated result of {@link validateSkillManifest}. */
export type SkillManifestResult = SkillManifestOk | SkillManifestError;

/**
 * Validate a parsed front-matter object against the open Agent-Skills constraints at DISCOVERY.
 * Returns the typed {@link SkillManifest} on success, or the list of issues (so the caller can
 * reject without loading — FR-004, NFR-008). Pure: imports no validator, baked-in to keep the
 * core vendor-free. The authoritative JSON Schema is `contracts/skill.schema.json`.
 *
 * @param frontMatter the parsed YAML front-matter (untrusted/unknown shape)
 * @param descriptionMax optional stricter description cap (defaults to {@link SKILL_DESCRIPTION_MAX}).
 */
export function validateSkillManifest(
  frontMatter: unknown,
  descriptionMax: number = SKILL_DESCRIPTION_MAX,
): SkillManifestResult {
  const issues: string[] = [];
  const fm = frontMatter as Partial<Record<keyof SkillManifest, unknown>> | null;
  if (typeof fm !== "object" || fm === null) {
    return { ok: false, issues: ["front-matter is not an object"] };
  }
  const { name, description } = fm;
  if (typeof name !== "string" || !isValidSkillName(name)) {
    issues.push(
      `name must match ${SKILL_NAME_PATTERN.source} (≤ ${SKILL_NAME_MAX} chars, lowercase/digits/hyphens)`,
    );
  }
  if (typeof description !== "string" || !isValidSkillDescription(description, descriptionMax)) {
    issues.push(`description must be non-empty and ≤ ${descriptionMax} chars`);
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, manifest: { name: name as string, description: description as string } };
}

/**
 * A contributed skill — the payload of `@ever-zero/plugin`'s `SkillPoint` (§32, §48 Table 23). Skills
 * are CONTRIBUTIONS (many accumulate, all run), not providers (one wins): FR-017. The
 * `ExtensionPoint<SkillContribution>` token itself is declared in `@ever-zero/plugin` (001), which
 * imports this payload type from `@ever-zero/core` to keep the core vendor- and kernel-free.
 */
export interface SkillContribution {
  readonly skill: SkillRef;
}
