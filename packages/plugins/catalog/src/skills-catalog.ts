/**
 * The Skills catalog — an Ever Zero-curated, RANKED index of `SKILL.md` skills (§72.8, FR-018).
 * @ever-zero/catalog · packages/plugins/catalog/src/skills-catalog.ts
 *
 * Spec 027-agentic-primitives, contract `contracts/catalog.policy.md` §1. This is REAL data: the
 * canonical §72.8 rows shipped as a typed, sortable index — NOT a doc. It honors the contract's
 * hard rules:
 *   - R1: the catalog ships ONLY each skill's `name` + `description` (disclosure LEVEL 1) — the
 *     full skill body and bundled files are NOT here; `0 add <skill>` pulls them into
 *     `.ever/skills/` (see ./install.ts).
 *   - R2/I2: an installed skill recipe is a FACT under `.ever/skills/`; baked code is cached
 *     outside the repo, never committed (Principle 1).
 *   - R3: `0 add` is the one verb; progressive disclosure is the load model.
 *   - R4: ranking surfaces Ever Zero-recommended skills first, BY JOB.
 *   - I3/NFR-008: every row's `name`/`description` stays a valid Anthropic Agent-Skills artifact —
 *     no Ever Zero-only front-matter field is added; the Ever Zero-specific rank rides the catalog row, NOT
 *     the SKILL.md.
 *
 * The `name`/`description` of every row pass `@ever-zero/core`'s `validateSkillManifest` — asserted in
 * the package tests, so the catalog can never ship a malformed level-1 manifest (FR-004).
 *
 * Governance (catalog.policy.md R4): the ranking SIGNAL (Ever Zero editorial vs eval
 * scores vs usage telemetry) was not named by §72.8. RESOLVED — keep the editorial tier the design doc
 * gives verbatim (`default` > `recommended` > `optional`) as the curated SEED, and layer a
 * usage/RELEVANCE signal ON TOP for suggestions: {@link rankSkillsBySignal} blends (a) relevance to the
 * caller's context/query with (b) an optional INJECTED local usage store, falling back to (c) the
 * editorial seed as the deterministic tiebreak. The blend is strictly additive — with no query and no
 * usage store it reduces EXACTLY to the editorial order ({@link listSkills}), so the curated order
 * remains the fallback and nothing regresses. Privacy/creds-free: no network telemetry is collected
 * here; the usage signal is supplied by the caller from a local source (Principle 1). A future §14
 * eval gate can still feed the same seam via the `scores` map without any shape change — the order
 * stays a typed, swappable seam, now realized as editorial-seed + usage/relevance.
 */

import type { SkillManifest } from '@ever-zero/core';

/**
 * The job family a skill serves (§72.8 / catalog.policy.md). Open string union: a vendor can ship a
 * skill in a family Ever Zero has not named without forking the contract (Principle 8).
 */
export type SkillFamily = 'data-source' | 'integration' | 'content' | 'SEO' | (string & {});

/**
 * The editorial rank TIER (§72.8 "Ever Zero-recommended first, by job"). Maps to a numeric
 * {@link RANK_SCORE} so the index is sortable; a future eval-driven signal can override the score
 * without changing this enum (the R4 `[NEEDS CLARIFICATION]` seam).
 *   - `default`     — the Ever Zero default for the job (e.g. query-postgres for any Postgres site);
 *   - `recommended` — a recommended vendor/content skill;
 *   - `optional`    — pick it when the job applies.
 */
export type RankTier = 'default' | 'recommended' | 'optional';

/**
 * The canonical tier order, Ever Zero-recommended-first (§72.8, R4). The single source of truth for both
 * the default {@link RANK_SCORE} weights and {@link rankTiers}; keeping it here means a new tier is
 * added in ONE place. Index 0 ranks first.
 */
export const RANK_TIER_ORDER = ['default', 'recommended', 'optional'] as const;

/**
 * Every {@link RankTier} in canonical Ever Zero-recommended-first order (a frozen copy of
 * {@link RANK_TIER_ORDER}). Useful for UIs that group the catalog by tier without re-deriving order.
 */
export function rankTiers(): readonly RankTier[] {
  return RANK_TIER_ORDER;
}

/**
 * Numeric weight per {@link RankTier} — higher sorts first. The editorial signal (R4 seam).
 *
 * Derived from {@link RANK_TIER_ORDER} so weights and order can never drift: the first tier scores
 * highest, each subsequent tier `25` lower (`default`=100, `recommended`=75, `optional`=50 — the
 * §72.8 values, unchanged). Callers needing a custom signal can pass their own weights to
 * {@link compareSkillsByRank} / {@link rankSkills} rather than mutating this frozen default.
 */
export const RANK_SCORE: Readonly<Record<RankTier, number>> = Object.freeze(
  Object.fromEntries(
    RANK_TIER_ORDER.map((tier, i) => [tier, 100 - i * 25] as const),
  ) as Record<RankTier, number>,
);

/**
 * One Skills-catalog row (catalog.policy.md §1). Ships disclosure LEVEL 1 ONLY (`name` +
 * `description`) plus the Ever Zero rank dimension. The `name`/`description` are a valid
 * {@link SkillManifest} (open Agent-Skills format) — the catalog adds NO Ever Zero-only front-matter
 * (I3, NFR-008); the rank fields below ride the catalog row, not the SKILL.md.
 */
export interface SkillCatalogEntry {
  /** Disclosure level 1 — open standard, ≤ 64 chars, `^[a-z0-9-]{1,64}$` (validated in tests). */
  readonly name: string;
  /** Disclosure level 1 — non-empty, ≤ 1024 chars; the "when it applies" the model reads first. */
  readonly description: string;
  /** The job family this skill serves (§72.8). */
  readonly family: SkillFamily;
  /**
   * The "Ever Zero rank / when to pick" guidance, VERBATIM from §72.8 — the contract's `everRank: string`.
   */
  readonly everRank: string;
  /** The editorial rank tier (sortable via {@link RANK_SCORE}); the R4 ranking seam. */
  readonly rankTier: RankTier;
  /**
   * Job tags used by {@link recommendSkills} to surface skills "by job" — e.g. a Postgres-backed
   * site, a content/multi-locale site. Lower-cased free tags; matched case-insensitively.
   */
  readonly jobs: readonly string[];
  /**
   * Whether this is a vendor skill (§63) — the AI setup wizard / official agent skill a vendor
   * plugin wraps. Surfaced so the catalog UI can badge it; NOT a front-matter field.
   */
  readonly vendor?: boolean;
}

/**
 * The Skills catalog — the canonical §72.8 rows as REAL ranked data (FR-018). Authored in editorial
 * rank order; {@link listSkills} returns them sorted by score so the order is also enforced
 * programmatically (not just by authoring). Every row is disclosure level 1 only (R1).
 *
 * §72.8 verbatim rows:
 *   query-postgres / understand-schema (data-source) — Default for any Postgres-backed site;
 *   posthog-setup (vendor integration) — Recommended (the analytics-posthog plugin's wizard, §63);
 *   sentry-agent (vendor integration) — Recommended (Sentry's official agent skill, §63);
 *   seo-audit / i18n-content (content / SEO) — Pick for content-heavy / multi-locale sites.
 *
 * §72.8 lists `query-postgres / understand-schema` and `seo-audit / i18n-content` as paired cells;
 * here each is a SEPARATE addressable row (so `0 add understand-schema` resolves) while sharing the
 * cell's family + rank guidance.
 */
const SKILLS: readonly SkillCatalogEntry[] = [
  {
    name: 'query-postgres',
    description:
      'Query a Postgres database safely from a render: build parameterized read-only SQL from a ' +
      'natural-language need, run it through the wired data source, and shape the rows for the ' +
      'structured Output. Never mutates; never interpolates untrusted input into SQL.',
    family: 'data-source',
    everRank: 'Default for any Postgres-backed site — taught at migration (§24.1)',
    rankTier: 'default',
    jobs: ['postgres', 'database', 'data-source', 'sql'],
  },
  {
    name: 'understand-schema',
    description:
      'Discover and summarize a relational schema (tables, columns, foreign keys, enums) so the ' +
      'render Agent grounds its queries in the real shape of the data before reading it. Pairs ' +
      'with query-postgres as the default Postgres data-source skill.',
    family: 'data-source',
    everRank: 'Default for any Postgres-backed site — taught at migration (§24.1)',
    rankTier: 'default',
    jobs: ['postgres', 'database', 'data-source', 'schema'],
  },
  {
    name: 'posthog-setup',
    description:
      'The AI setup wizard for PostHog analytics: wire the project key, install the snippet via the ' +
      'projection, and configure the events an Ever Zero site emits — the recipe the analytics-posthog ' +
      'plugin wraps (§63).',
    family: 'integration',
    everRank: 'Recommended — the AI setup wizard the analytics-posthog plugin wraps (§63)',
    rankTier: 'recommended',
    jobs: ['analytics', 'integration', 'posthog', 'vendor'],
    vendor: true,
  },
  {
    name: 'sentry-agent',
    description:
      "Sentry's official agent skill: connect a Sentry project, surface issues and traces as tool " +
      'results, and follow the vendor recipe for error monitoring on an Ever Zero site (§63).',
    family: 'integration',
    everRank: "Recommended — Sentry's official agent skill (§63)",
    rankTier: 'recommended',
    jobs: ['observability', 'errors', 'integration', 'sentry', 'vendor'],
    vendor: true,
  },
  {
    name: 'seo-audit',
    description:
      'Audit a route for on-page SEO: titles, meta descriptions, headings, canonical URLs, ' +
      'structured data, and internal links — reporting gaps as data the render can act on. Pick ' +
      'for content-heavy sites.',
    family: 'content',
    everRank: 'Pick for content-heavy or multi-locale sites',
    rankTier: 'optional',
    jobs: ['seo', 'content', 'marketing'],
  },
  {
    name: 'i18n-content',
    description:
      'Author and reconcile multi-locale content: detect missing translations, keep locale ' +
      'variants in sync with the canonical content, and shape localized copy for the structured ' +
      'Output. Pick for multi-locale sites.',
    family: 'SEO',
    everRank: 'Pick for content-heavy or multi-locale sites',
    rankTier: 'optional',
    jobs: ['i18n', 'localization', 'content', 'multi-locale'],
  },
];

/**
 * The Ever Zero-curated, ranked Skills catalog (§72.8, FR-018). Ships disclosure level 1 only. The
 * `entries` are returned Ever Zero-recommended-first (by {@link RANK_SCORE}); use {@link listSkills} /
 * {@link findSkill} / {@link recommendSkills} for the typed lookup API.
 */
export interface SkillsCatalog {
  readonly entries: readonly SkillCatalogEntry[];
}

/**
 * Build a stable, Ever Zero-recommended-first comparator (FR-018, R4) over a tier→score map. Higher
 * score sorts first; ties break by `name` (locale-aware) so the order is fully deterministic.
 *
 * The default {@link RANK_SCORE} realizes the editorial signal verbatim; pass a custom map to model
 * a different signal (e.g. an eval-driven score) WITHOUT touching the catalog — this is the R4
 * "swappable ranking seam". An unknown tier scores `0` (sorts last) rather than producing `NaN`.
 *
 * @param scores tier→numeric weight (defaults to {@link RANK_SCORE}).
 */
export function compareSkillsByRank(
  scores: Readonly<Record<string, number>> = RANK_SCORE,
): (a: SkillCatalogEntry, b: SkillCatalogEntry) => number {
  return (a, b) => {
    const sa = scores[a.rankTier] ?? 0;
    const sb = scores[b.rankTier] ?? 0;
    if (sa !== sb) return sb - sa; // higher score first
    return a.name.localeCompare(b.name);
  };
}

/** The default Ever Zero-recommended-first comparator (editorial {@link RANK_SCORE}). */
const byRank = compareSkillsByRank();

/**
 * Sort any list of catalog entries Ever Zero-recommended-first (FR-018, R4) into a NEW array (never
 * mutates the input). Useful for re-ranking a pre-filtered slice with a custom score map.
 *
 * @param entries the rows to rank.
 * @param scores  optional tier→weight map (defaults to {@link RANK_SCORE}); the R4 seam.
 */
export function rankSkills(
  entries: readonly SkillCatalogEntry[],
  scores: Readonly<Record<string, number>> = RANK_SCORE,
): readonly SkillCatalogEntry[] {
  return [...entries].sort(compareSkillsByRank(scores));
}

/**
 * Return the whole Skills catalog, ranked Ever Zero-recommended-first by job (FR-018, R4). The order is
 * enforced here, not merely by authoring order. Always disclosure level 1 only (R1).
 */
export function listSkills(): readonly SkillCatalogEntry[] {
  return [...SKILLS].sort(byRank);
}

/** The ranked catalog as a {@link SkillsCatalog} object (the contract's top-level shape). */
export function skillsCatalog(): SkillsCatalog {
  return { entries: listSkills() };
}

/** Look up one skill row by its open-standard `name` (disclosure level 1). `undefined` if absent. */
export function findSkill(name: string): SkillCatalogEntry | undefined {
  return SKILLS.find((s) => s.name === name);
}

/** Is `name` a catalogued skill? Cheap predicate over {@link findSkill} (parity with `isCatalogSkill`). */
export function hasSkill(name: string): boolean {
  return findSkill(name) !== undefined;
}

/** List the rows in one job {@link SkillFamily}, ranked Ever Zero-recommended-first. */
export function skillsByFamily(family: SkillFamily): readonly SkillCatalogEntry[] {
  return listSkills().filter((s) => s.family === family);
}

/** Every distinct {@link SkillFamily} present in the catalog, in first-appearance ranked order. */
export function listSkillFamilies(): readonly SkillFamily[] {
  const seen = new Set<SkillFamily>();
  for (const s of listSkills()) seen.add(s.family);
  return [...seen];
}

/** Every distinct lower-cased job tag in the catalog, sorted — the vocabulary {@link recommendSkills} matches. */
export function listSkillJobs(): readonly string[] {
  const jobs = new Set<string>();
  for (const s of SKILLS) for (const j of s.jobs) jobs.add(j.toLowerCase());
  return [...jobs].sort();
}

/** The vendor skills (§63) only, ranked Ever Zero-recommended-first — for the "official integrations" view. */
export function vendorSkills(): readonly SkillCatalogEntry[] {
  return listSkills().filter((s) => s.vendor === true);
}

/** Normalize a job-tag list to the matchable form (trim + lower-case, drop blanks). */
function normalizeJobs(jobs: readonly string[]): readonly string[] {
  const out: string[] = [];
  for (const j of jobs) {
    const t = j.trim().toLowerCase();
    if (t.length > 0) out.push(t);
  }
  return out;
}

/**
 * How many of `jobs` a row matches (case-insensitive) — the relevance signal behind
 * {@link recommendSkills}'s scored ordering. `0` means the row matches none of the wanted jobs.
 *
 * @param entry the catalog row to score.
 * @param jobs  the wanted job tags (already-normalized or raw; matched case-insensitively).
 */
export function scoreSkillForJobs(entry: SkillCatalogEntry, jobs: readonly string[]): number {
  if (jobs.length === 0) return 0;
  const wanted = new Set(normalizeJobs(jobs));
  if (wanted.size === 0) return 0;
  let n = 0;
  for (const j of entry.jobs) if (wanted.has(j.toLowerCase())) n += 1;
  return n;
}

// ---------------------------------------------------------------------------------------------------
// Usage/relevance ranking over the curated seed (R4, catalog.policy.md §1 — governance)
//
// §72.8/R4 names the catalog "ranked, Ever Zero-recommended-first, BY JOB"; the design doc gives the
// editorial tier (`default > recommended > optional` → {@link RANK_SCORE}) as the ranking SIGNAL, but
// flags the signal itself as `[NEEDS CLARIFICATION]` (editorial vs eval vs usage). The catalog adds a usage/relevance signal on TOP of that seam: when `0 add` / the catalog
// suggests skills, blend (a) RELEVANCE to the caller's context/query with (b) an optional, INJECTED
// usage-frequency signal, keeping (c) the editorial curated order as the deterministic seed + tiebreak
// + fallback. This is purely additive: with no query AND no usage store the blend reduces EXACTLY to
// the curated order ({@link listSkills}) — no regression. Privacy/creds-free: the usage signal is an
// injected local store (Principle 1 facts), NEVER collected over the network here.
// ---------------------------------------------------------------------------------------------------

/**
 * The optional, INJECTED usage-frequency signal — a creds-free local "how often was this skill picked"
 * count, keyed by a catalog row's `name` (disclosure level 1). Higher = used more often.
 *
 * Two equivalent shapes, so a caller can pass whatever it already has WITHOUT adapting:
 *   - a plain record `{ [name]: count }` (e.g. a JSON `.ever/usage.json` install-count map), or
 *   - a function `(name) => count | undefined` (e.g. a live lookup against an in-memory tally).
 *
 * This is the privacy boundary of the governance decision: the count is supplied by the caller from a
 * LOCAL source it already owns — this module never reads files, never opens a socket, and never
 * collects telemetry (the manifest stays `net: []` / `secrets: []`). Absent/omitted → the ranking
 * falls back to relevance + the curated seed only (no usage influence).
 */
export type SkillUsageStore =
  | Readonly<Record<string, number>>
  | ((name: string) => number | undefined);

/**
 * Read the usage count for one skill `name` from an (optional) {@link SkillUsageStore}, normalized to
 * a finite, non-negative number. Missing/blank/`NaN`/negative/±∞ → `0` (no signal), so a sparse or
 * malformed store can never destabilize the sort (Principle 3 — deterministic given the same inputs).
 *
 * @param store the injected usage store, or `undefined` (→ always `0`).
 * @param name  the catalog row `name` to look up.
 */
export function skillUsageCount(store: SkillUsageStore | undefined, name: string): number {
  if (store === undefined) return 0;
  const raw = typeof store === 'function' ? store(name) : store[name];
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
  return raw;
}

/** Lower-case alphanumeric tokens of a string (for free-text relevance matching). Drops empties. */
function tokenize(text: string): readonly string[] {
  const out: string[] = [];
  for (const t of text.toLowerCase().split(/[^a-z0-9]+/)) if (t.length > 0) out.push(t);
  return out;
}

/**
 * The caller's CONTEXT for a suggestion — the relevance side of the blend (R4 "by job", widened). All
 * fields optional; an empty context contributes `0` relevance (→ pure curated seed). Matched
 * case-insensitively; nothing here triggers IO.
 */
export interface SkillRelevanceContext {
  /**
   * A free-text intent / capability the user asked for (e.g. `0 add` arg, "I need postgres + seo").
   * Tokenized and matched against each row's job tags, `name`, `family`, and `description`.
   */
  readonly query?: string;
  /** Explicit wanted job tags (the existing {@link scoreSkillForJobs} signal), case-insensitive. */
  readonly jobs?: readonly string[];
  /**
   * Capabilities/plugins already installed in the project (e.g. `['posthog','postgres']`) — a skill
   * whose jobs/family overlap an installed capability is more relevant to THIS project. Treated like
   * extra job tags (so installing the postgres plugin lifts the Postgres skills).
   */
  readonly installed?: readonly string[];
}

/**
 * Score a row's RELEVANCE to a {@link SkillRelevanceContext} (≥ 0; higher = more relevant). The
 * relevance leg of the governance blend, generalizing {@link scoreSkillForJobs} beyond exact job tags:
 *
 *   - +1 per explicit `jobs` tag the row matches (parity with {@link scoreSkillForJobs});
 *   - +1 per `installed` capability that matches a row job tag OR the row `family`;
 *   - +1 per distinct `query` token that hits a row job tag or `family` (a strong, structured match),
 *     +0.5 per distinct query token that appears only in the row `name`/`description` (a weaker,
 *     free-text match) — so a tag/family hit always outranks a prose-only hit.
 *
 * Deterministic and pure: same inputs → same score, no IO. An empty/blank context → `0` for every row
 * (the no-regression case: ranking then collapses to the curated seed).
 *
 * @param entry the catalog row to score.
 * @param ctx   the caller's relevance context (any subset of fields).
 */
export function scoreSkillRelevance(
  entry: SkillCatalogEntry,
  ctx: SkillRelevanceContext,
): number {
  const jobSet = new Set(entry.jobs.map((j) => j.toLowerCase()));
  const family = entry.family.toLowerCase();
  let score = 0;

  // (1) explicit wanted jobs — unchanged scoreSkillForJobs semantics (+1 per matched tag).
  score += scoreSkillForJobs(entry, ctx.jobs ?? []);

  // (2) installed capabilities — treated as extra job tags, also matched against the family.
  for (const cap of normalizeJobs(ctx.installed ?? [])) {
    if (jobSet.has(cap) || cap === family) score += 1;
  }

  // (3) free-text query — structured hits (tag/family) weigh more than prose-only hits.
  if (ctx.query !== undefined) {
    const prose = new Set([...tokenize(entry.name), ...tokenize(entry.description)]);
    for (const tok of new Set(tokenize(ctx.query))) {
      if (jobSet.has(tok) || tok === family) score += 1;
      else if (prose.has(tok)) score += 0.5;
    }
  }

  return score;
}

/** Options for {@link rankSkillsBySignal} — the blended usage/relevance ranking over the curated seed. */
export interface RankSignalOptions {
  /** The relevance context (query / jobs / installed). Omitted/empty → no relevance signal. */
  readonly context?: SkillRelevanceContext;
  /** The injected, optional usage store (record or fn). Omitted → no usage signal (curated fallback). */
  readonly usage?: SkillUsageStore;
  /**
   * Tier→weight map for the curated SEED order (the deterministic tiebreak/fallback). Defaults to the
   * editorial {@link RANK_SCORE} — the same seam {@link compareSkillsByRank} exposes (R4).
   */
  readonly scores?: Readonly<Record<string, number>>;
  /**
   * Ignore the RELEVANCE leg even when a `context` is passed (usage + curated seed only). Default
   * `false`. The seam stays additive: relevance is on by default whenever a context is supplied.
   */
  readonly ignoreRelevance?: boolean;
  /**
   * Ignore the USAGE leg even when a `usage` store is passed (relevance + curated seed only). Default
   * `false`. Lets a caller A/B the relevance signal alone without dropping the store it already has.
   */
  readonly ignoreUsage?: boolean;
}

/**
 * Rank skills by the blended USAGE/RELEVANCE signal over the curated SEED (R4, governance)
 * — the core of the decision. Returns a NEW array (never mutates input); a stable sort
 * over a fully-deterministic comparator (Principle 3).
 *
 * The blend is LEXICOGRAPHIC in strict priority order (each level only breaks the previous level's
 * exact ties — so a higher-priority signal can NEVER be outweighed by the magnitude of a lower one):
 *   1. RELEVANCE to `context` (most-relevant first) — see {@link scoreSkillRelevance};
 *   2. USAGE frequency from the injected `usage` store (most-used first) — see {@link skillUsageCount};
 *   3. the curated SEED order ({@link compareSkillsByRank} over `scores`, default {@link RANK_SCORE} →
 *      editorial tier, then `name`) as the deterministic tiebreak AND total fallback.
 *
 * Lexicographic (not a weighted sum) is deliberate: relevance strictly dominates usage regardless of
 * how large a usage count is (a frequently-installed but irrelevant skill never displaces a relevant
 * one), and usage strictly dominates the seed — yet the curated order still decides every exact tie.
 *
 * No-regression guarantee: with NO `context` (or an empty one) AND NO `usage` store, every row scores
 * `0` on legs 1+2, so the result is IDENTICAL to the curated order — `rankSkillsBySignal(listSkills())`
 * deep-equals `listSkills()`. The usage/relevance signal is layered strictly ON TOP of the seed; it can
 * only re-order, never replace, the curated fallback (CLAUDE.md: improve additively, never remove).
 *
 * Creds-free: relevance is pure scoring; usage is the injected local store. No network, no IO.
 *
 * @param entries the rows to rank (e.g. {@link listSkills}, or a pre-filtered slice).
 * @param opts    the blend inputs ({@link RankSignalOptions}); all optional.
 */
export function rankSkillsBySignal(
  entries: readonly SkillCatalogEntry[],
  opts: RankSignalOptions = {},
): readonly SkillCatalogEntry[] {
  const ctx = opts.context ?? {};
  const seed = compareSkillsByRank(opts.scores ?? RANK_SCORE);
  const useRelevance = !opts.ignoreRelevance;
  const useUsage = !opts.ignoreUsage;

  // Precompute each row's (relevance, usage) signal ONCE so the comparator stays O(1) per pair and the
  // sort O(n log n). Disabled legs contribute a constant 0 (a no-op in the lexicographic compare).
  const rel = new Map<SkillCatalogEntry, number>();
  const use = new Map<SkillCatalogEntry, number>();
  for (const e of entries) {
    rel.set(e, useRelevance ? scoreSkillRelevance(e, ctx) : 0);
    use.set(e, useUsage ? skillUsageCount(opts.usage, e.name) : 0);
  }

  return [...entries].sort((a, b) => {
    const dr = (rel.get(b) ?? 0) - (rel.get(a) ?? 0); // 1) more relevant first
    if (dr !== 0) return dr;
    const du = (use.get(b) ?? 0) - (use.get(a) ?? 0); // 2) more used first (breaks relevance ties)
    if (du !== 0) return du;
    return seed(a, b); // 3) curated order = deterministic tiebreak + total fallback
  });
}

/** Options for the {@link recommendSkills} object-form overload (all optional; defaults = current behavior). */
export interface RecommendSkillsOptions {
  /** The wanted job tags (case-insensitive). Empty/omitted → the whole ranked catalog. */
  readonly jobs?: readonly string[];
  /** Restrict to a single {@link SkillFamily} before ranking. */
  readonly family?: SkillFamily;
  /** Include vendor skills (§63)? Default `true`; pass `false` to exclude them. */
  readonly includeVendor?: boolean;
  /** Cap the result to the top N (after ranking). Omitted → no cap. */
  readonly limit?: number;
  /**
   * Order primarily by NUMBER of matched jobs (most-relevant-first), breaking ties by the editorial
   * rank, instead of editorial-rank-first. Default `false` (keeps the current tier-first order).
   */
  readonly byRelevance?: boolean;
  /**
   * Opt into the blended USAGE/RELEVANCE ranking over the curated seed (governance, R4) for
   * the FINAL ordering — see {@link rankSkillsBySignal}. The `signal.context.jobs` defaults to this
   * call's `jobs` (so `0 add postgres` feeds relevance for free); `signal.usage` injects the optional
   * local usage store. Omitted → the current editorial/`byRelevance` ordering (no behavior change).
   * Takes precedence over `byRelevance` when both are set (it is the strictly richer signal).
   */
  readonly signal?: RankSignalOptions;
}

/**
 * Recommend skills BY JOB (FR-018, R4) — the core of "ranked, Ever Zero-recommended-first, by job".
 * Matches the given job tags (case-insensitive) against each row's {@link SkillCatalogEntry.jobs}
 * and returns the matches ranked Ever Zero-recommended-first. With no jobs, returns the whole ranked
 * catalog (the catalog's default browse order).
 *
 * Backward-compatible: the array form is unchanged. The object form adds optional ergonomics
 * ({@link RecommendSkillsOptions}: `family`, `includeVendor`, `limit`, `byRelevance`, `signal`), each
 * defaulting to the current behavior. The `signal` option opts into the blended USAGE/RELEVANCE
 * ranking over the curated seed (governance, R4 — see {@link rankSkillsBySignal}); omitted,
 * the order is the editorial/`byRelevance` order exactly as before.
 *
 * @example recommendSkills(['postgres']) → [query-postgres, understand-schema]   (both `default`)
 * @example recommendSkills(['analytics','i18n']) → [posthog-setup, i18n-content] (recommended > optional)
 * @example recommendSkills({ jobs: ['content'], limit: 1 }) → [seo-audit]
 * @example recommendSkills({ jobs: ['integration'], includeVendor: false }) → []
 * @example recommendSkills({ signal: { context: { query: 'i need seo for my blog' } } }) → seo-audit first
 * @example recommendSkills({ signal: { usage: { 'sentry-agent': 99 } } }) → sentry-agent lifts among its tier
 */
export function recommendSkills(jobs?: readonly string[]): readonly SkillCatalogEntry[];
export function recommendSkills(options: RecommendSkillsOptions): readonly SkillCatalogEntry[];
export function recommendSkills(
  arg: readonly string[] | RecommendSkillsOptions = [],
): readonly SkillCatalogEntry[] {
  const opts: RecommendSkillsOptions = Array.isArray(arg)
    ? { jobs: arg as readonly string[] }
    : (arg as RecommendSkillsOptions);
  const jobs = normalizeJobs(opts.jobs ?? []);
  const includeVendor = opts.includeVendor ?? true;

  let rows = listSkills();
  if (opts.family !== undefined) rows = rows.filter((s) => s.family === opts.family);
  if (!includeVendor) rows = rows.filter((s) => s.vendor !== true);

  if (jobs.length > 0) {
    const wanted = new Set(jobs);
    rows = rows.filter((s) => s.jobs.some((j) => wanted.has(j.toLowerCase())));
    if (opts.byRelevance && opts.signal === undefined) {
      // most-matched-jobs first, ties broken by the editorial rank (already-sorted input is stable).
      rows = [...rows].sort((a, b) => {
        const d = scoreSkillForJobs(b, jobs) - scoreSkillForJobs(a, jobs);
        return d !== 0 ? d : byRank(a, b);
      });
    }
  }

  // Blended usage/relevance ranking over the curated seed (governance, R4) — the richer
  // signal; supersedes `byRelevance` for the final order. Relevance `jobs` default to this call's
  // `jobs`, so `0 add postgres` feeds relevance without the caller restating it. Strictly additive:
  // when `opts.signal` is omitted this branch is skipped and the ordering above is untouched.
  if (opts.signal !== undefined) {
    const sig = opts.signal;
    rows = rankSkillsBySignal(rows, {
      ...sig,
      context: { jobs, ...sig.context },
    });
  }

  if (opts.limit !== undefined && opts.limit >= 0) rows = rows.slice(0, opts.limit);
  return rows;
}

/**
 * The disclosure-LEVEL-1 manifest for a catalog row — exactly the `{ name, description }` the open
 * Agent-Skills standard requires, and the ONLY part the catalog ships (R1, I3). Use this to feed a
 * `SkillRef.manifest` at level 1 without ever loading the body. Throws if the name is unknown.
 */
export function skillManifest(name: string): SkillManifest {
  const entry = findSkill(name);
  if (!entry) {
    throw new Error(`unknown skill "${name}" — not in the Ever Zero Skills catalog`);
  }
  return { name: entry.name, description: entry.description };
}

/**
 * The disclosure-LEVEL-1 manifest for a catalog row, or `undefined` if the name is unknown — the
 * non-throwing companion to {@link skillManifest} for callers that branch on absence rather than
 * catch. Same `{ name, description }` shape (R1, I3).
 */
export function findSkillManifest(name: string): SkillManifest | undefined {
  const entry = findSkill(name);
  return entry ? { name: entry.name, description: entry.description } : undefined;
}
