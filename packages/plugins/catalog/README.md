# `@ever-zero/catalog`

> **The two Ever Zero-curated, ranked catalogs (spec 027-agentic-primitives, §72.8 / §48 Table 23).**
> Ships **REAL ranked DATA** + a typed lookup/ranking API + the `installSkill` helper `0 add <skill>`
> calls. **Data, never component code** (Principle 1); install-at-runtime, never build-wired
> (Principle 9). License: Apache-2.0. Private/`restricted` publish.

This package owns the catalog **data**, the lookup/ranking API, the short-name → real-package resolver,
and the skill install helper. It carries **no** vendor dependency and imports **no** `node:fs` — the
only IO seam is an injected `SkillFileSink` (the CLI passes a Node-FS sink). Its manifest declares
`net: []` and `secrets: []`: the catalog is **creds-free**.

## What ships here (IMPLEMENTED)

### 1. The Skills catalog — ranked level-1 index (FR-018)

An Ever Zero-curated, **ranked** index of `SKILL.md` skills shipped as real data, **disclosure level 1 only**
(each row's `name` + `description`, plus the Ever Zero rank dimension — never the body or bundled files, R1).
The §72.8 rows ship verbatim: `query-postgres` / `understand-schema` (data-source, **default** for any
Postgres site), `posthog-setup` / `sentry-agent` (**recommended** vendor skills, §63), and `seo-audit` /
`i18n-content` (content / SEO, **optional**).

Every row's `{ name, description }` passes `@ever-zero/core`'s `validateSkillManifest` (asserted in tests),
so the catalog can never ship a malformed level-1 manifest (FR-004). Ranking is **Ever Zero-recommended-first,
by job** via a `default > recommended > optional` editorial tier mapped to a numeric `RANK_SCORE`
(`100 / 75 / 50`); the score is a **swappable seam** — pass a custom weight map (e.g. an eval-driven
signal) to `compareSkillsByRank` / `rankSkills` without touching the catalog (the R4 ranking-signal
seam).

**Usage/relevance ranking over the curated seed (governance, R4).** For suggestions
(`0 add` / the catalog), `rankSkillsBySignal` blends, in strict lexicographic priority: (a) **relevance**
to the caller's context/query (`scoreSkillRelevance` over a `query` / `jobs` / `installed` capabilities
context), then (b) an optional **usage-frequency** signal from an **injected** local store
(`SkillUsageStore` — a `{ name: count }` record or a `(name) => count` fn; `skillUsageCount` normalizes
it), with (c) the editorial curated order as the **seed + deterministic tiebreak + total fallback**.
Strictly additive and **no-regression**: with no query *and* no usage store, the blend reduces **exactly**
to the curated order (`rankSkillsBySignal(listSkills())` ≡ `listSkills()`). **Privacy/creds-free**: no
network telemetry is collected — the usage count is supplied by the caller from a local source it owns
(the manifest stays `net: []` / `secrets: []`); absent store ⇒ relevance + curated only. `recommendSkills`
opts in via a `signal` option (its `context.jobs` defaults to the call's `jobs`).

Typed API: `listSkills`, `skillsCatalog`, `findSkill`, `hasSkill`, `skillsByFamily`,
`listSkillFamilies`, `listSkillJobs`, `vendorSkills`, `scoreSkillForJobs`, `scoreSkillRelevance`,
`skillUsageCount`, `rankSkillsBySignal`, `recommendSkills`
(by-job; supports `family` / `includeVendor` / `limit` / `byRelevance` / `signal`), `rankSkills`,
`compareSkillsByRank`, `rankTiers`, `RANK_SCORE`, `RANK_TIER_ORDER`, `skillManifest` /
`findSkillManifest` (the level-1 `{ name, description }` manifest). Types: `SkillUsageStore`,
`SkillRelevanceContext`, `RankSignalOptions`.

### 2. The tools/integrations/models extension catalog (FR-019)

The §48 Table 23 / §72 extension catalog extended with a **"Ever Zero rank / when to pick"** dimension and
the **Skills + Tools** contribution row families (R5). It ranks model/agent providers, MCP-as-tools,
and integrations per job (R7). The **Tools** row is MCP-**as-tools** (consumed by the render loop, §16b),
kept **distinct** from `@ever-zero/proto-mcp` MCP-**as-output** (§64) — the two directions are never conflated
(R6, FR-020), and the catalog carries no MCP-as-output row.

Typed API: `listExtensionRows`, `extensionCatalog`, `listExtensionCategories`, `findExtensionRow`,
`hasExtensionRow`, `findExtensionRowOrThrow`, `extensionRowsByShape`, `providerRows`,
`contributionRows`, `contributionRowFamilies` (+ the `RowShape` / `ExtensionCatalogRow` types).

### 3. `resolveCatalogPackage` — short-name → real package (IMPLEMENTED)

The **single source of truth** mapping a friendly short name to its **real** published `@ever-zero/*`
package — the curated table the CLI's `0 add` / `0 remove` consult so they install the package that
actually exists on the registry (the friendly name and the package name do not line up by one prefix
rule, e.g. `ui` → `@ever-zero/plugin-ui`, `mcp` → `@ever-zero/proto-mcp`, `rest` → `@ever-zero/proto-rest`, `ai-sdk` →
`@ever-zero/provider-ai-sdk`, `self-building` → `@ever-zero/plugin-self-building`). The table is frozen, pure,
creds-free **data** (no IO, no network).

Resolution order: an already-qualified reference (`@scope/pkg`, `owner/pkg`, or `ever-`-prefixed) passes
through **unchanged**; a curated alias maps to its real package; otherwise `undefined` so the caller
falls back to its own convention (the CLI's `ever-plugin-<name>` for community plugins) — additive, never
a behavior change for names the table does not own. Companions: `resolveCatalogPackageOrThrow` (throws
listing known aliases), `isCatalogPackageAlias`, `catalogPackageAliases`, `catalogPackageMap`,
`catalogPackages`.

### 4. `installSkill` — pull a skill into `.ever/skills/` (IMPLEMENTED)

The helper `0 add <skill>` calls (§72.8 R1–R3). It is **REAL**: resolve the catalog row, **validate**
the level-1 manifest (FR-004), **plan** the path `<.ever/skills>/<name>/SKILL.md` and the deterministic
SKILL.md text (open-format YAML front-matter), and **write** it through the injected `SkillFileSink`
(idempotent — skip if present unless `force`; `dryRun` previews the would-be status without writing).
The skill lands as a **FACT** under `.ever/skills/` — baked code is never written (R2/I2, Principle 1).

**The one remaining seam (creds/infra-gated, `TODO(M2)`):** the catalog ships **only** level 1 by design
(R1). The full SKILL.md **body** (level 2) and **bundled scripts/references** (level 3) are fetched from
the **skill registry**, which needs durable infra (a registry endpoint + network). Until that single
fetch is wired, the installed SKILL.md carries the verbatim level-1 front-matter plus a body **stub** that
points at progressive disclosure — surfaced as `InstallSkillResult.bodyPending: true`. The folder is a
valid Anthropic Agent-Skills artifact the moment it lands (NFR-008); `bodyPending` flips to `false` once
the registry fetch is realized.

Typed API: `installSkill`, `planSkillInstall`, `renderSkillMarkdown`, `isCatalogSkill`,
`SKILLS_ROOT` (`.ever/skills`), `SKILL_FILE` (`SKILL.md`), the `SkillFileSink` /
`InstallSkillOptions` / `InstallSkillResult` / `SkillInstallPlan` types, and the typed errors
`UnknownSkillError` / `InvalidSkillManifestError` (a bad `0 add` fails loud, never writes a broken skill).

## How the CLI uses it

`apps/cli`'s `0 add <name>` (see `apps/cli/src/commands/add.ts`):

1. `isCatalogSkill(name)` → install a SKILL via `installSkill(name, nodeSkillSink(cwd))`, returning the
   `{ skill, path, status, bodyPending }` result;
2. otherwise `resolvePluginPackage(name)` (which consults `resolveCatalogPackage`) → wire the resolved
   package into `ever.yml` `plugins:` as a reviewable data diff.

The catalog owns no `node:fs` edge: the CLI injects a Node-FS `SkillFileSink` so the helper stays
runtime-agnostic and testable without touching disk.

## Boundaries (by design, not gaps)

- The progressive-disclosure **body/bundled-file loader** (levels 2/3) and the render tool loop live in
  `@ever-zero/provider-ai-sdk` (007), not here.
- The `0 add` verb **UX** is `apps/cli` (005); this package supplies the data + `installSkill` it calls.
- The §58 gate is 016.

See `contracts/catalog.policy.md` and `data-model.md` (§ SkillsCatalog / ExtensionCatalog) in
spec `027-agentic-primitives`.

## License

[Apache-2.0](../../../LICENSE).

## Optional integrations

`listIntegrations(query?)` searches the 135-entry directory by provider name or qualified ID. `listIntegrations(query, { all: true })` includes 17 additional tools and project setup options. The CLI exposes the same choice through `0 integrations list --all`. `resolveIntegration(id)` requires an exact match and returns the installation mode. `integrationEndpoint(id, shop?)` returns the HTTPS endpoint for an MCP connection. A shop is a single DNS label. Catalog reads are offline and grant no network access. See the [integration guide](../../../docs/specs/057-optional-integrations/guide.md).

## Host provider bindings

Use `listHostProviders("sandbox", { host: "typescript" })` for offline discovery and `resolveHostProvider("host/recall/lexical", { host: "rust", local: true })` for an exact match. Each result names a module or crate, an exported symbol, any required Rust feature and the setup obligations. An interface needs an application implementation. Registry setup stays separate. See [choosing a host provider](../../../docs/specs/057-optional-integrations/guide.md#choose-a-host-provider).
