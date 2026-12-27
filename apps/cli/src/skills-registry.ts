/**
 * skills-registry — the PRODUCTION `SkillsRegistry` adapter behind `0 skills list` / `0 skills info`
 * (042; FR-005/FR-006/FR-007). This is the wiring the command threads as `deps.registry` into the
 * thin ops (`ops/agent-verbs.ts`), so the two read-only verbs report REAL resolved skills instead of
 * a typed `layout-unresolved` failure.
 *
 * It PROJECTS (never re-resolves) the three recognized skill surfaces the framework already owns, in
 * resolution/precedence order — the FIRST source to resolve an id wins the dedup the op performs
 * (`listSkills` keeps the first row per id), so a locally-authored skill shadows a catalog default:
 *
 *   1. LAYOUT — the 036-resolved skills location `<cwd>/.ever/skills/<id>/SKILL.md` (the default the
 *      catalog installer writes into, `@ever-zero/catalog` SKILLS_ROOT). Each SKILL.md's YAML frontmatter
 *      is parsed and validated against the OPEN Agent-Skills manifest (`validateSkillManifest`,
 *      @ever-zero/core) — an invalid/unreadable folder is SKIPPED, never fabricated (Principle 5). The
 *      folder name is the id; `allowed-tools`/`allowedTools` frontmatter (if present) is the
 *      least-privilege allow-list (P9).
 *   2. POINT — plugin `SkillPoint` contributions on the resolved kernel registry (035/§32): each
 *      `SkillContribution.skill` (a `SkillRef` carrying `id` + level-1 `manifest`). Read-only via the
 *      registry's `contributions(SkillPoint)` accumulator (all contributions active, FR-017).
 *   3. CATALOG — the ranked `@ever-zero/catalog` Skills catalog (`listSkills()`), the installable rows
 *      `0 add` pulls from. Reported with `source: "catalog"` + a `@ever-zero/catalog/<name>` origin.
 *
 * READ-ONLY: it opens no network, resolves nothing differently from boot, and writes NOTHING — it only
 * READS the on-disk layout (creds-free `node:fs`), the already-resolved registry, and the static
 * catalog data, mapping each to the vendored `SkillSummary`/`SkillDetail` contract shapes. NATIVE
 * phrasing only — a skill is named by its open-standard id, never a product name (NFR-007).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import { validateSkillManifest } from "@ever-zero/core";
import type { SkillManifest, SkillContribution } from "@ever-zero/core";
import { SkillPoint } from "@ever-zero/plugin";
import { listSkills as listCatalogSkills } from "@ever-zero/catalog";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import type {
  SkillSummary,
  SkillDetail,
  SkillSource,
} from "./ops/agent-verbs-contract.js";
import type { SkillsRegistry } from "./ops/agent-verbs.js";

/** The 036-default skills location under a repo root (mirrors `@ever-zero/catalog` SKILLS_ROOT). */
const SKILLS_SUBDIR = path.join(".ever", "skills");
const SKILL_FILE = "SKILL.md";

/** The inputs the adapter projects — the resolved context the command already holds. */
export interface SkillsRegistrySources {
  /** The repo root the 036 layout resolves `.ever/skills/` under (default `.ever/skills/<id>/`). */
  readonly cwd: string;
  /** The already-resolved kernel runtime (for `SkillPoint` contributions); `null` ⇒ layout+catalog. */
  readonly resolved: ResolvedRuntime | null;
}

/** One resolved-and-projected skill: its summary + the full detail the info verb surfaces. */
interface ResolvedSkill {
  readonly summary: SkillSummary;
  readonly detail: SkillDetail;
}

/** Split a leading `---\n…\n---` YAML frontmatter block off a SKILL.md; parse the block as YAML. */
function readFrontmatter(raw: string): Record<string, unknown> | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!m) return null;
  try {
    const parsed = parseYaml(m[1] ?? "");
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Read the open-standard `allowed-tools`/`allowedTools` allow-list from frontmatter, if declared. */
function readAllowedTools(fm: Record<string, unknown>): readonly string[] | undefined {
  const raw = fm["allowed-tools"] ?? fm["allowedTools"];
  if (Array.isArray(raw)) {
    const tools = raw.filter((t): t is string => typeof t === "string");
    return tools.length > 0 ? tools : undefined;
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    return raw.split(",").map((t) => t.trim()).filter((t) => t.length > 0);
  }
  return undefined;
}

/** Project one manifest + provenance into the summary/detail pair the contract shapes carry. */
function project(
  id: string,
  manifest: SkillManifest,
  source: SkillSource,
  origin: string,
  allowedTools?: readonly string[],
): ResolvedSkill {
  const summary: SkillSummary = {
    id,
    title: manifest.name,
    description: manifest.description,
    source,
    origin,
  };
  const detail: SkillDetail = {
    summary,
    manifest,
    ...(allowedTools !== undefined ? { allowedTools } : {}),
  };
  return { summary, detail };
}

/** Resolve the LAYOUT skills: `<cwd>/.ever/skills/<id>/SKILL.md`, validated; unreadable ⇒ skipped. */
async function resolveLayoutSkills(cwd: string): Promise<ResolvedSkill[]> {
  const root = path.join(cwd, SKILLS_SUBDIR);
  let entries: string[];
  try {
    const dirents = await fs.readdir(root, { withFileTypes: true });
    entries = dirents.filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    // No `.ever/skills/` at all — the layout contributes nothing (honest, never fabricated).
    return [];
  }

  const resolved: ResolvedSkill[] = [];
  for (const id of entries.sort()) {
    const file = path.join(root, id, SKILL_FILE);
    let raw: string;
    try {
      raw = await fs.readFile(file, "utf8");
    } catch {
      continue; // a folder without a SKILL.md is not a skill — skip (never invent one).
    }
    const fm = readFrontmatter(raw);
    if (!fm) continue;
    // Validate against the OPEN Agent-Skills manifest — reject (skip) an invalid manifest (FR-004).
    const result = validateSkillManifest(fm);
    if (!result.ok) continue;
    const origin = path.posix.join(".ever", "skills", id, SKILL_FILE);
    resolved.push(project(id, result.manifest, "layout", origin, readAllowedTools(fm)));
  }
  return resolved;
}

/** Resolve the plugin `SkillPoint` contributions on the resolved registry (read-only accumulator). */
function resolvePointSkills(resolved: ResolvedRuntime | null): ResolvedSkill[] {
  if (resolved === null) return [];
  let contributions: readonly SkillContribution[];
  try {
    contributions = resolved.registry.contributions(SkillPoint);
  } catch {
    return [];
  }
  const rows: ResolvedSkill[] = [];
  for (const contribution of contributions) {
    const skill = contribution?.skill;
    if (!skill || typeof skill.id !== "string" || !skill.manifest) continue;
    const origin = `point:${skill.id}`;
    rows.push(project(skill.id, skill.manifest, "point", origin));
  }
  return rows;
}

/** Resolve the ranked `@ever-zero/catalog` Skills catalog rows (the installable `0 add` surface). */
function resolveCatalogSkills(): ResolvedSkill[] {
  return listCatalogSkills().map((entry) =>
    project(
      entry.name,
      { name: entry.name, description: entry.description },
      "catalog",
      `@ever-zero/catalog/${entry.name}`,
    ),
  );
}

/**
 * Build the production `SkillsRegistry` the `0 skills` verbs consume — a read-only projection of the
 * layout + `SkillPoint` + catalog surfaces, in precedence order (layout ▸ point ▸ catalog). The op
 * DEDUPES by id keeping the FIRST row, so this order defines which source wins a duplicate id.
 */
export async function makeSkillsRegistry(sources: SkillsRegistrySources): Promise<SkillsRegistry> {
  const rows: ResolvedSkill[] = [
    ...(await resolveLayoutSkills(sources.cwd)),
    ...resolvePointSkills(sources.resolved),
    ...resolveCatalogSkills(),
  ];

  // The op dedups `all()` by first-id-wins for the LIST; `get(id)` returns the same first winner's
  // full detail (manifest + provenance + allowed tools). Build a first-wins index for `get`.
  const summaries: SkillSummary[] = rows.map((r) => r.summary);
  const details = new Map<string, SkillDetail>();
  for (const r of rows) {
    if (!details.has(r.summary.id)) details.set(r.summary.id, r.detail);
  }

  return {
    all: () => summaries,
    get: (id: string) => details.get(id),
  };
}
