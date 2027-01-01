/**
 * @ever-zero/catalog — the two Ever Zero-curated, ranked catalogs (spec 027-agentic-primitives, §72.8 / §48
 * Table 23). FR-018 (the ranked Skills catalog) + FR-019 (the ranked tools/integrations/models
 * extension catalog), shipped as REAL ranked DATA with a typed lookup/ranking API, plus the install
 * helper `0 add <skill>` calls to pull a skill into `.ever/skills/`.
 *
 * Honors: facts-not-code (Principle 1 — the catalog is data; installed skills are facts; baked code
 * is never written), install-at-runtime-not-build-wired (Principle 9), Skills/Tools are
 * contributions (FR-017, §32), and the MCP-as-tools vs MCP-as-output boundary (FR-020).
 *
 * Scope: this package owns the catalog DATA + lookup + the skill install helper. The progressive-
 * disclosure body/bundled-file LOADER (levels 2/3) and the render tool loop are 007-provider-ai-sdk;
 * the §58 gate is 016; the `0 add` verb UX is 005-cli-verbs (it calls {@link installSkill}).
 *
 * See contracts/catalog.policy.md, data-model.md (§ SkillsCatalog / ExtensionCatalog).
 */

// --- The Skills catalog (§72.8, FR-018): ranked level-1 index + typed lookup/ranking API ---
export {
  RANK_SCORE,
  RANK_TIER_ORDER,
  rankTiers,
  compareSkillsByRank,
  rankSkills,
  listSkills,
  skillsCatalog,
  findSkill,
  hasSkill,
  skillsByFamily,
  listSkillFamilies,
  listSkillJobs,
  vendorSkills,
  scoreSkillForJobs,
  // Usage/relevance ranking over the curated seed (governance, R4)
  skillUsageCount,
  scoreSkillRelevance,
  rankSkillsBySignal,
  recommendSkills,
  skillManifest,
  findSkillManifest,
} from './skills-catalog.js';
export type {
  SkillFamily,
  RankTier,
  SkillCatalogEntry,
  SkillsCatalog,
  RecommendSkillsOptions,
  // Usage/relevance ranking seam (governance, R4)
  SkillUsageStore,
  SkillRelevanceContext,
  RankSignalOptions,
} from './skills-catalog.js';

// --- The tools/integrations/models extension catalog (§48 Table 23 / §72, FR-019) ---
export {
  listExtensionRows,
  extensionCatalog,
  listExtensionCategories,
  findExtensionRow,
  hasExtensionRow,
  findExtensionRowOrThrow,
  extensionRowsByShape,
  providerRows,
  contributionRows,
  contributionRowFamilies,
} from './extension-catalog.js';
export type { RowShape, ExtensionCatalogRow } from './extension-catalog.js';

// --- Package name resolution — the single source of truth short-name → REAL package (FR-018/FR-019) ---
export {
  resolveCatalogPackage,
  resolveCatalogPackageOrThrow,
  isCatalogPackageAlias,
  catalogPackageAliases,
  catalogPackageMap,
  catalogPackages,
} from './resolve.js';

// --- The install helper `0 add <skill>` calls (§72.8 R1–R3) ---
export {
  SKILLS_ROOT,
  SKILL_FILE,
  renderSkillMarkdown,
  renderSkillMarkdownWithBody,
  planSkillInstall,
  installSkill,
  isCatalogSkill,
  UnknownSkillError,
  InvalidSkillManifestError,
} from './install.js';
export type {
  SkillFileSink,
  SkillFetcher,
  FetchedSkillBody,
  FetchedBundledFile,
  InstallSkillOptions,
  InstallSkillResult,
  SkillInstallPlan,
  RenderSkillMarkdownOptions,
} from './install.js';

/** Package version marker (parity with sibling @ever-zero/* packages). */
export const VERSION = '0.0.0';

export * from './integrations.js';
export * from './host-providers.js';
