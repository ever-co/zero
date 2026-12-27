# Contract: the two Ever Zero catalogs — Skills catalog + ranked tools/integrations/models catalog

**Feature** `027-agentic-primitives` · **Design refs**: §72.8 (the Skills catalog), §48 Table 23 (the extension catalog + Skills/Tools rows), §72 (catalog ranking), §16b (the primitives the catalogs serve), §64 (`@ever-zero/proto-mcp` — MCP-as-output, kept separate).

This is a **policy contract** (a shape + rules), not executable code. It pins what the two
Ever Zero-curated catalogs are, how discovery works, how ranking is expressed, and the `0 add` install
contract. It honors: facts-not-code (Principle 1), runtime-install-not-build-wired (Principle 9),
swappable plugins (Principle 8), and the MCP-as-tools vs MCP-as-output boundary (FR-020).

---

## 1. The Skills catalog (§72.8) — FR-018

An Ever Zero-curated, **ranked index of `SKILL.md` skills** the render Agent loads by progressive
disclosure.

### Discovery is progressive by construction
- The catalog ships **only each skill's `name` + `description`** — the first disclosure level
  ("just enough to know when it applies"). The full skill body and bundled files are NOT shipped
  by the catalog.
- `0 add <skill>` **pulls the full skill into the site's `.ever/skills/`**, where its body
  (level 2) and bundled files/scripts (level 3) load on activation when a request matches.

### Ranking
- Curated and ranked **the same way the plugin rows are** — Ever Zero-recommended skills surface
  first, **by job**.
- Each row carries a `family` and an `Ever Zero rank / when to pick` cell.

```
SkillsCatalog
  entries: SkillCatalogEntry[]            # ranked, Ever Zero-recommended-first, by job

SkillCatalogEntry
  name:         string                     # disclosure level 1 ONLY (open-standard, ≤64, [a-z0-9-])
  description:  string                     # disclosure level 1 ONLY (non-empty, ≤1024)
  family:       'data-source' | 'integration' | 'content' | 'SEO' | string
  everRank:     string                     # the "when to pick" guidance
```

### Canonical rows (§72.8, verbatim)

| Skill | Family | Ever Zero rank / when to pick |
|---|---|---|
| `query-postgres` / `understand-schema` | data-source | Default for any Postgres-backed site — taught at migration (§24.1) |
| `posthog-setup` (vendor) | integration | Recommended — the AI setup wizard the `analytics-posthog` plugin wraps (§63) |
| `sentry-agent` (vendor) | integration | Recommended — Sentry's official agent skill (§63) |
| `seo-audit` / `i18n-content` | content / SEO | Pick for content-heavy or multi-locale sites |

### Rules
- **R1.** The catalog MUST ship only level-1 metadata; the full skill is fetched by `0 add` into
  `.ever/skills/` (§72.8).
- **R2.** A skill's recipe (`SKILL.md` + references), once installed, is a **fact** committed under
  `.ever/skills/`; any code it bakes is cached outside the repo, never committed (§45, §13.1,
  Principle 1).
- **R3.** `0 add` is the one verb; progressive disclosure is the load model; the data repo is where
  chosen skills live (§72.8). The verb's UX is owned by 005-cli-verbs.
- **R4.** Ranking surfaces Ever Zero-recommended skills first, by job.
  *[NEEDS CLARIFICATION: the ranking signal — Ever Zero editorial vs eval scores vs usage telemetry — is
  not named by §72.8; if eval-driven it ties to §14's self-improvement gate.]*

---

## 2. The tools/integrations/models catalog (§48 Table 23 / §72) — FR-019

The existing extension catalog extended with a **"Ever Zero rank / when to pick"** dimension and two
new **row families**: **Skills** and **Tools**.

```
ExtensionCatalogRow
  category:  string                        # e.g. "Model / agent", "Skills", "Tools"
  shape:     'provider' | 'contribution'   # providers resolve one-per-env; contributions accumulate (§32)
  examples:  string[]
  everRank?: string                        # NEW — "Ever Zero rank / when to pick" (§72)
```

### The two new rows (§48 Table 23, verbatim)

| Category | Shape | Examples |
|---|---|---|
| Skills | contribution | `SKILL.md` skills (data-source, vendor §63, SEO/i18n) — ranked in the Skills catalog |
| Tools | contribution | AI-SDK `tool()` / MCP servers — joined to the render tool loop (§16b) |

### Rules
- **R5.** Skills and Tools are **contributions** ("what else?", many accumulate, all run) — not
  providers (§32, §48 Table 23, FR-017).
- **R6.** The Tools row's MCP servers are **MCP-as-tools** (consumed by the render loop). This is
  **distinct** from `@ever-zero/proto-mcp` (§64), which is **MCP-as-output** (Ever Zero exposing *itself* as an
  MCP server). The two directions MUST NOT be conflated (FR-020).
- **R7.** The catalog ranks model/agent providers, MCP servers/tool plugins, and integrations per
  job (render-tier model defaults, default auth/analytics from §63, default MCP via `@ever-zero/proto-mcp`),
  via the `everRank` dimension (§72).
- **R8.** Catalog entries are **data** readable before install (like a plugin manifest); the chosen
  capability installs at runtime via `0 add`, never build-wired (Principle 9).

### Package-name resolution (FR-029 — IMPLEMENTED) — the single source of truth `0 add`/`0 remove` consult

Because a friendly verb name and the published package name do **not** line up by one prefix rule,
the catalog ships a curated short-name → REAL `@ever-zero/*` package map (`@ever-zero/catalog/resolve.ts`).

```
resolveCatalogPackage(shortName) -> string | undefined
  1. an already-qualified ref (@scope/pkg | owner/pkg | ever-*) passes through UNCHANGED
  2. a curated alias (ui->@ever-zero/plugin-ui, mcp->@ever-zero/proto-mcp, rest->@ever-zero/proto-rest,
     ai-sdk->@ever-zero/provider-ai-sdk, github->@ever-zero/git-github, self-building->@ever-zero/plugin-self-building, …)
     maps to its real package (case-insensitive on the key; whitespace trimmed)
  3. otherwise undefined — the caller falls back to its own convention (ever-plugin-<name>)
companions: resolveCatalogPackageOrThrow / isCatalogPackageAlias / catalogPackageAliases /
            catalogPackageMap (frozen) / catalogPackages (distinct, de-duplicated)
```

- **R9.** Resolution MUST be creds-free DATA only (pure strings, no IO, no network); installing the
  resolved package is the package manager's job at runtime (Principle 9, R8).
- **R10.** An unknown name MUST return `undefined` (never throw from `resolveCatalogPackage`), so the
  resolver is purely additive — names the table does not own keep their existing CLI behavior.
- **R11.** A catalogued **skill** name MUST NOT be a package alias: `0 add <skill>` routes a skill to
  `.ever/skills/` (§1, R1/R2) and `0 add <plugin>` routes a package to the registry — the two are
  coherent and never collide. The verb UX is owned by 005-cli-verbs.

---

## 3. Shared invariants

- **I1 (optional & gated).** Everything a catalog offers is an *optional, gated* primitive: a site
  uses none, some, or all; every tool/skill/memory access clears the §58 gate (§16b, FR-002,
  FR-014).
- **I2 (facts to repo, code to cache).** Skills land as facts under `.ever/skills/`; baked code is
  cached outside the repo (§45, Principle 1).
- **I3 (portability).** A catalogued skill stays a valid Anthropic Agent-Skills artifact — the
  catalog never adds Ever Zero-only front-matter (NFR-008, §16b.1).
- **I4 (one verb).** `0 add <name>` installs a plugin/skill at runtime and the Agent writes the one
  line of `ever.yml` that switches it on (§46/§72); the verb is owned by 005-cli-verbs.
