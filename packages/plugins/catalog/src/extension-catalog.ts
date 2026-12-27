/**
 * The tools/integrations/models catalog — the §48 Table 23 / §72 extension catalog extended with a
 * "Ever Zero rank / when to pick" dimension and the new Skills + Tools row families (FR-019).
 * @ever-zero/catalog · packages/plugins/catalog/src/extension-catalog.ts
 *
 * Spec 027-agentic-primitives, contract `contracts/catalog.policy.md` §2. REAL ranked data, not a
 * doc. It honors the contract's rules:
 *   - R5: Skills and Tools are CONTRIBUTIONS ("what else?", many accumulate, all run) — not
 *     providers (one wins). Their `shape` is `'contribution'`.
 *   - R6: the Tools row's MCP servers are MCP-AS-TOOLS (consumed by the render loop, §16b), DISTINCT
 *     from `@ever-zero/mcp` MCP-AS-OUTPUT (§64, owned by 009). The two directions MUST NOT be conflated
 *     (FR-020) — the Tools row says so explicitly and the catalog carries no MCP-as-output row.
 *   - R7: the catalog ranks model/agent providers, MCP servers / tool plugins, and integrations per
 *     job via the `everRank` dimension (§72).
 *   - R8: entries are DATA readable before install (like a plugin manifest); the chosen capability
 *     installs at runtime via `0 add`, never build-wired (Principle 9).
 *
 * The two §48 Table 23 rows shipped VERBATIM:
 *   Skills | contribution | SKILL.md skills (data-source, vendor §63, SEO/i18n) — ranked in the Skills catalog
 *   Tools  | contribution | AI-SDK tool() / MCP servers — joined to the render tool loop (§16b)
 */

/** A catalog row's binding shape (§32): a provider answers "which one?" (one wins per env); a
 * contribution answers "what else?" (many accumulate, all run). Skills/Tools are contributions (R5). */
export type RowShape = 'provider' | 'contribution';

/**
 * One row of the extension catalog (catalog.policy.md §2). The §48/§72 row plus the NEW
 * `everRank` "Ever Zero rank / when to pick" dimension (FR-019). `everRank` is optional in the contract
 * (`everRank?: string`); every row Ever Zero ships fills it (R7).
 */
export interface ExtensionCatalogRow {
  /** The capability category, e.g. "Model / agent", "Integration", "Skills", "Tools". */
  readonly category: string;
  /** `provider` (one wins per env) or `contribution` (many accumulate) — §32. */
  readonly shape: RowShape;
  /** Example capability names/packages in this category. */
  readonly examples: readonly string[];
  /** NEW — the "Ever Zero rank / when to pick" guidance (§72, FR-019). */
  readonly everRank?: string;
}

/**
 * The extension catalog — REAL ranked rows (FR-019). The two §48 Table 23 rows (Skills, Tools) are
 * shipped verbatim with the new `everRank` dimension; alongside them the model/agent, integration,
 * and MCP-as-tools rows the catalog ranks per job (R7). Authored Ever Zero-recommended-first within each
 * concern; {@link listExtensionRows} preserves this order.
 */
const ROWS: readonly ExtensionCatalogRow[] = [
  // --- Model / agent (provider; one wins per env) — render-tier defaults (R7) ---
  {
    category: 'Model / agent',
    shape: 'provider',
    examples: ['ever-provider-ai-sdk (AI SDK 6 ToolLoopAgent)'],
    everRank:
      'Default render-tier agent — the §17 reference adapter that runs the bounded tool loop ' +
      '(stopWhen / prepareStep). Swappable; one wins per env.',
  },
  // --- Skills (contribution) — §48 Table 23, VERBATIM (FR-019, R5) ---
  {
    category: 'Skills',
    shape: 'contribution',
    examples: ['SKILL.md skills (data-source, vendor §63, SEO/i18n) — ranked in the Skills catalog'],
    everRank:
      'Ranked in the Skills catalog (§72.8), Ever Zero-recommended-first by job — query-postgres / ' +
      'understand-schema default for Postgres; posthog-setup / sentry-agent recommended vendor ' +
      'skills; seo-audit / i18n-content for content/multi-locale sites. `0 add <skill>` pulls the ' +
      'full skill into .ever/skills/.',
  },
  // --- Tools (contribution) — §48 Table 23, VERBATIM (FR-019, R5, R6) ---
  {
    category: 'Tools',
    shape: 'contribution',
    examples: ['AI-SDK tool() / MCP servers — joined to the render tool loop (§16b)'],
    everRank:
      'Joined to the render tool loop (§16b.3), selected per step by prepareStep, every call gated ' +
      '(§58). MCP servers here are MCP-AS-TOOLS (consumed by the render loop) — distinct from ' +
      '@ever-zero/mcp MCP-as-output (§64, owned by 009); the two directions are NOT conflated (FR-020).',
  },
  // --- Integration (contribution) — default auth/analytics from §63 (R7) ---
  {
    category: 'Integration',
    shape: 'contribution',
    examples: [
      'ever-plugin-analytics-posthog (wraps posthog-setup, §63)',
      'ever-plugin-sentry (wraps sentry-agent, §63)',
    ],
    everRank:
      'Default analytics / observability integrations (§63) — each wraps a vendor Skill ranked in ' +
      'the Skills catalog. Contributions; many accumulate.',
  },
];

/** Read the whole extension catalog as DATA before install (R8). Preserves authoring order. */
export function listExtensionRows(): readonly ExtensionCatalogRow[] {
  return [...ROWS];
}

/** The whole extension catalog as a list (alias for {@link listExtensionRows}). */
export function extensionCatalog(): readonly ExtensionCatalogRow[] {
  return listExtensionRows();
}

/** Every category the catalog ships, in authoring order — the keys {@link findExtensionRow} resolves. */
export function listExtensionCategories(): readonly string[] {
  return ROWS.map((r) => r.category);
}

/**
 * Look up the row for a category (e.g. "Skills", "Tools", "Model / agent"). `undefined` if absent.
 *
 * Matching is exact by default (the historical behavior). Pass `{ caseInsensitive: true }` to match
 * a case-folded category (e.g. `"skills"` → the `"Skills"` row) for friendlier CLI/lookup ergonomics.
 */
export function findExtensionRow(
  category: string,
  options: { readonly caseInsensitive?: boolean } = {},
): ExtensionCatalogRow | undefined {
  if (options.caseInsensitive) {
    const key = category.toLowerCase();
    return ROWS.find((r) => r.category.toLowerCase() === key);
  }
  return ROWS.find((r) => r.category === category);
}

/** Is `category` a row in the catalog? Cheap predicate over {@link findExtensionRow}. */
export function hasExtensionRow(
  category: string,
  options: { readonly caseInsensitive?: boolean } = {},
): boolean {
  return findExtensionRow(category, options) !== undefined;
}

/**
 * Look up a category row, throwing a clear error (listing the known categories) if it is absent —
 * the throwing companion to {@link findExtensionRow} for callers that treat a miss as a bug.
 */
export function findExtensionRowOrThrow(
  category: string,
  options: { readonly caseInsensitive?: boolean } = {},
): ExtensionCatalogRow {
  const row = findExtensionRow(category, options);
  if (!row) {
    throw new Error(
      `unknown extension category "${category}" — not in the Ever Zero extension catalog. ` +
        `Known categories: ${listExtensionCategories().join(', ')}.`,
    );
  }
  return row;
}

/** List rows of one binding {@link RowShape} — `'provider'` (one wins) or `'contribution'` (R5). */
export function extensionRowsByShape(shape: RowShape): readonly ExtensionCatalogRow[] {
  return ROWS.filter((r) => r.shape === shape);
}

/** The provider rows (one wins per env, §32) — convenience over {@link extensionRowsByShape}. */
export function providerRows(): readonly ExtensionCatalogRow[] {
  return extensionRowsByShape('provider');
}

/** The contribution rows (many accumulate, all run; §32, R5) — convenience over {@link extensionRowsByShape}. */
export function contributionRows(): readonly ExtensionCatalogRow[] {
  return extensionRowsByShape('contribution');
}

/** The two new §48 Table 23 row families (FR-019): the `Skills` and `Tools` contribution rows. */
export function contributionRowFamilies(): { skills: ExtensionCatalogRow; tools: ExtensionCatalogRow } {
  const skills = findExtensionRow('Skills');
  const tools = findExtensionRow('Tools');
  // Unreachable — both 'Skills' and 'Tools' rows are authored in this module's static catalog above,
  // so findExtensionRow always resolves them; this guards the invariant for a future refactor.
  /* v8 ignore next 3 */
  if (!skills || !tools) {
    throw new Error('extension catalog is missing a required Skills/Tools row family (FR-019)');
  }
  return { skills, tools };
}
