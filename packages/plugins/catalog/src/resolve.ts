/**
 * Package name resolution — the SINGLE SOURCE OF TRUTH mapping a friendly short name to its REAL
 * published Ever Zero package (spec 027-agentic-primitives, FR-018/FR-019; catalog.policy.md R7/R8).
 * @ever-zero/catalog · packages/plugins/catalog/src/resolve.ts
 *
 * The residual (027): `0 add <name>` mapped EVERY name to a conventional `ever-plugin-<name>` —
 * which is wrong for the real, non-uniform package names (e.g. `ui` → `@ever-zero/plugin-ui`, `mcp` →
 * `@ever-zero/proto-mcp`, `rest` → `@ever-zero/proto-rest`, `ai-sdk` → `@ever-zero/provider-ai-sdk`). The friendly
 * verb name and the published package name DO NOT line up by a single prefix rule, so a curated map
 * is required. This module is that curated map — the authoritative table the CLI's `0 add` / `0
 * remove` consult so they install the package that actually exists on the registry.
 *
 * Design (R8 — entries are DATA readable before install; install is at runtime, never build-wired):
 *   - {@link resolveCatalogPackage}(shortName) → the real `@ever-zero/*` package, or `undefined` if the
 *     short name is not a curated alias. `undefined` (not a throw) so a caller can fall back to its
 *     own convention (e.g. the CLI's `ever-plugin-<name>` for community plugins) — additive, never a
 *     behavior change for names this table does not own.
 *   - Already-resolved references pass through UNCHANGED: a scoped package (`@scope/pkg`), a
 *     path-bearing name (`owner/pkg`), or anything already `ever-`/`@ever-zero/`-prefixed is returned as
 *     given (a real reference is never re-mapped) — mirrors the CLI's conservative pass-through rule
 *     so the two layers agree.
 *
 * This table is creds-free DATA only: pure strings, no IO, no network. Installing the resolved
 * package is the package-manager's job at runtime (Principle 9), out of scope here.
 */

/**
 * The curated short-name → REAL published package map (the single source of truth). Keys are the
 * friendly aliases a user types (`0 add ui`); values are the package that actually ships on the
 * registry. Frozen so the table is immutable; read via {@link resolveCatalogPackage} /
 * {@link catalogPackageAliases}.
 *
 * Grouped by concern (provider plugins, protocol plugins, Git providers, deploy targets, render
 * kits, output/site plugins, framework packages). Every value is verified against the monorepo's
 * `package.json` names (e.g. `@ever-zero/plugin-ui`, `@ever-zero/proto-mcp`, `@ever-zero/git-github`,
 * `@ever-zero/proto-rest`, `@ever-zero/provider-ai-sdk`, `@ever-zero/plugin-self-building`).
 */
const PACKAGE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  // --- Render-tier / model-agent providers (§17; one wins per env). The DEFAULT OSS boot is the
  //     deterministic offline floor (creds-free); these are OPT-IN — `0 add openrouter` installs a
  //     real-model provider, then the operator sets the provider key + an `agent:` block in ever.yml. ---
  'ai-sdk': '@ever-zero/provider-ai-sdk',
  'provider-ai-sdk': '@ever-zero/provider-ai-sdk',
  // OpenRouter gateway (opt-in; OPENROUTER_API_KEY) — the recommended go-live path for the local CLI.
  openrouter: '@ever-zero/provider-ai-openrouter',
  'provider-ai-openrouter': '@ever-zero/provider-ai-openrouter',
  'ai-openrouter': '@ever-zero/provider-ai-openrouter',
  // Anthropic direct-SDK provider (opt-in; ANTHROPIC_API_KEY).
  anthropic: '@ever-zero/provider-ai-anthropic',
  'provider-ai-anthropic': '@ever-zero/provider-ai-anthropic',
  'ai-anthropic': '@ever-zero/provider-ai-anthropic',
  // Local OpenAI-compatible provider (opt-in; e.g. an Ollama / LM Studio endpoint).
  local: '@ever-zero/provider-ai-local',
  'provider-ai-local': '@ever-zero/provider-ai-local',
  'ai-local': '@ever-zero/provider-ai-local',
  // Local AGENT-CLI providers (opt-in; shell a model the developer already has installed — NO Ever Zero
  // key, no network). Detected + offered by bare `0` (`local-detection`). Each shells the binary in a
  // non-interactive mode and wraps stdout as the render-IR Output. `claude-code` → the Claude Code CLI
  // (`claude -p`); `codex` → the Codex CLI (`codex exec`).
  'claude-code': '@ever-zero/provider-claude-code',
  claude: '@ever-zero/provider-claude-code',
  'provider-claude-code': '@ever-zero/provider-claude-code',
  codex: '@ever-zero/provider-codex',
  'provider-codex': '@ever-zero/provider-codex',

  // --- Protocol plugins (§64; MCP-as-output, REST, GraphQL, MCP-Apps) ---
  mcp: '@ever-zero/proto-mcp',
  'proto-mcp': '@ever-zero/proto-mcp',
  'mcp-apps': '@ever-zero/proto-mcp-apps',
  'proto-mcp-apps': '@ever-zero/proto-mcp-apps',
  rest: '@ever-zero/proto-rest',
  'proto-rest': '@ever-zero/proto-rest',
  graphql: '@ever-zero/proto-graphql',
  'proto-graphql': '@ever-zero/proto-graphql',

  // --- Git providers (§31; one wins per env) ---
  github: '@ever-zero/git-github',
  'git-github': '@ever-zero/git-github',
  gitlab: '@ever-zero/git-gitlab',
  'git-gitlab': '@ever-zero/git-gitlab',
  git: '@ever-zero/git-generic',
  'git-generic': '@ever-zero/git-generic',

  // --- Data sources (008; the distinct `ever.datasource` token — ZERO-OR-MORE per env, orthogonal to
  //     the single Git host). Each `provides` one `ever.datasource`; credentials are by-reference
  //     (FR-020). `0 add postgres` / `0 add source-contentful` install them at runtime (Principle 9). ---
  postgres: '@ever-zero/source-postgres',
  'source-postgres': '@ever-zero/source-postgres',
  contentful: '@ever-zero/source-contentful',
  'source-contentful': '@ever-zero/source-contentful',
  keystatic: '@ever-zero/source-keystatic',
  'source-keystatic': '@ever-zero/source-keystatic',
  s3: '@ever-zero/source-s3',
  'source-s3': '@ever-zero/source-s3',
  typesense: '@ever-zero/source-typesense',
  'source-typesense': '@ever-zero/source-typesense',

  // --- Server sandbox providers (054; one wins per env — the untrusted-code execution host) ---
  // The DEFAULT OSS boot is the in-process `node:vm` sandbox (creds-free); these are OPT-IN backends.
  eve: '@ever-zero/plugin-runtime-eve',
  'runtime-eve': '@ever-zero/plugin-runtime-eve',
  flue: '@ever-zero/plugin-runtime-flue',
  'runtime-flue': '@ever-zero/plugin-runtime-flue',
  'runtime-native': '@ever-zero/runtime-native',
  rivet: '@ever-zero/plugin-runner-rivet',
  'runner-rivet': '@ever-zero/plugin-runner-rivet',
  workflow: '@ever-zero/plugin-runner-workflow',
  'runner-workflow': '@ever-zero/plugin-runner-workflow',
  'plugin-runner-workflow': '@ever-zero/plugin-runner-workflow',
  temporal: '@ever-zero/plugin-runner-temporal',
  'runner-temporal': '@ever-zero/plugin-runner-temporal',
  e2b: '@ever-zero/plugin-sandbox-e2b',
  'sandbox-e2b': '@ever-zero/plugin-sandbox-e2b',
  daytona: '@ever-zero/plugin-sandbox-daytona',
  'sandbox-daytona': '@ever-zero/plugin-sandbox-daytona',
  agentos: '@ever-zero/plugin-sandbox-agentos',
  'sandbox-agentos': '@ever-zero/plugin-sandbox-agentos',
  'plugin-sandbox-agentos': '@ever-zero/plugin-sandbox-agentos',
  'sandbox-vercel': '@ever-zero/plugin-sandbox-vercel',
  'vercel-sandbox': '@ever-zero/plugin-sandbox-vercel',
  'plugin-sandbox-vercel': '@ever-zero/plugin-sandbox-vercel',

  // --- Deploy targets (§10; one wins per env) ---
  vercel: '@ever-zero/deploy-vercel',
  'deploy-vercel': '@ever-zero/deploy-vercel',
  cloudflare: '@ever-zero/deploy-cloudflare',
  'deploy-cloudflare': '@ever-zero/deploy-cloudflare',
  node: '@ever-zero/deploy-node',
  'deploy-node': '@ever-zero/deploy-node',
  // Ever One, the hosted platform (parity R150/R151): `0 deploy` builds on Ever One's managed runtime.
  ever: '@ever-zero/deploy-ever',
  'deploy-ever': '@ever-zero/deploy-ever',
  // Cloud deploy targets (pricing Phase 5 §5.1) — each provides `DeployTargetRef`, container-baked
  // via the shared `@ever-zero/deploy-container` helper; one wins per env, no core edit (FR-015).
  aws: '@ever-zero/deploy-aws',
  'deploy-aws': '@ever-zero/deploy-aws',
  azure: '@ever-zero/deploy-azure',
  'deploy-azure': '@ever-zero/deploy-azure',
  digitalocean: '@ever-zero/deploy-digitalocean',
  'deploy-digitalocean': '@ever-zero/deploy-digitalocean',
  // BYO-Kubernetes deploy target (pricing Phase 6 §5.1 row 4) — deploys into the customer's OWN
  // cluster via the `KUBECONFIG` secret (by name); same `DeployTargetRef` seam, no core edit (FR-015).
  kubernetes: '@ever-zero/deploy-kubernetes',
  'deploy-kubernetes': '@ever-zero/deploy-kubernetes',
  k8s: '@ever-zero/deploy-kubernetes',

  // --- Render kits (§25; the inert-HTML emit fallback / first-party kit) ---
  html: '@ever-zero/kit-html',
  'kit-html': '@ever-zero/kit-html',
  // --- OPT-IN additional render targets (004/018): the ecosystem React renderer for `output:
  //     app:rsc`. Fills kit-html's RendererPlugin seam via the RenderKitPoint; react/react-dom are
  //     OPTIONAL peers loaded lazily, so `0 add render-react` never touches the default OSS boot. ---
  react: '@ever-zero/render-react',
  'render-react': '@ever-zero/render-react',
  rsc: '@ever-zero/render-react',
  // --- OPT-IN additional render target (018, FR-006): the pragmatic-first mobile renderer for
  //     `output: mobile`. Lowers to the SAME inert web build as `site` then attaches a Capacitor
  //     NativeShellArtifact; fills kit-html's RendererPlugin seam via the RenderKitPoint. Opt-in:
  //     `0 add render-mobile` never touches the default OSS boot or pulls a native toolchain. ---
  mobile: '@ever-zero/render-mobile',
  'render-mobile': '@ever-zero/render-mobile',
  capacitor: '@ever-zero/render-mobile',

  // --- Opt-in compatibility plugin (045): recognize+run agents authored to the external OpenGap open
  //     standard AS-IS, behind the existing seams. DATA-only entry — `0 add opengap` installs it at
  //     runtime (Principle 9); the plugin is OFF until named in ever.yml `extensions:` (FR-001). ---
  opengap: '@ever-zero/plugin-opengap',
  'plugin-opengap': '@ever-zero/plugin-opengap',

  // --- Output / site plugins ---
  ui: '@ever-zero/plugin-ui',
  'plugin-ui': '@ever-zero/plugin-ui',
  'self-building': '@ever-zero/plugin-self-building',
  'plugin-self-building': '@ever-zero/plugin-self-building',
  'llms-txt': '@ever-zero/llms-txt',
  llms: '@ever-zero/llms-txt',
  // --- Traffic-aware pre-rendering (012): the head-policy/store/diff wiring over the runtime engine ---
  'traffic-prerender': '@ever-zero/traffic-prerender',
  traffic: '@ever-zero/traffic-prerender',

  // --- Catalog itself (so `0 add catalog` resolves to the real package) ---
  catalog: '@ever-zero/catalog',

  // --- Framework packages (rarely `0 add`-ed, but the table is the single source of truth) ---
  core: '@ever-zero/core',
  kernel: '@ever-zero/kernel',
  runtime: '@ever-zero/runtime',
  plugin: '@ever-zero/plugin',
});

/**
 * Does `name` already look like a fully-qualified package reference that must pass through UNCHANGED
 * (a scoped package `@scope/pkg`, a path-bearing `owner/pkg`, or an already `ever-`-prefixed name)?
 * Mirrors the CLI's conservative pass-through so a real reference is never re-mapped.
 */
function isAlreadyResolved(name: string): boolean {
  return name.includes('/') || name.startsWith('@') || name.startsWith('ever-');
}

/**
 * Normalize a bare Ever Zero package-FAMILY name (one that already carries a real `@ever-zero/*` family prefix but
 * is missing the `@ever-zero/` scope) to its scoped form — so the FIRST-PARTY convention resolves to the
 * package that actually ships, NOT a double-prefixed community name. The residual bug: a name like
 * `plugin-sandbox-agentos` or `sandbox-agentos` is NOT a curated alias miss to fall through as a
 * community `ever-plugin-*` package — it IS a first-party `@ever-zero/*` package the user spelled without the
 * scope. We map the known `@ever-zero/*` family prefixes:
 *   - `plugin-<x>`  → `@ever-zero/plugin-<x>`   (e.g. `plugin-sandbox-agentos` → `@ever-zero/plugin-sandbox-agentos`)
 *   - `sandbox-<x>` → `@ever-zero/plugin-sandbox-<x>` (the sandbox providers live under `plugin-sandbox-*`)
 *   - `proto-<x>` / `provider-<x>` / `git-<x>` / `deploy-<x>` / `render-<x>` / `kit-<x>` → `@ever-zero/<name>`
 * Returns `undefined` when `name` is not a recognized first-party family (the caller keeps its community
 * `ever-plugin-<name>` fallback). Additive: a curated alias still wins (checked first), and a name with
 * no known family prefix is untouched.
 */
function normalizeEverFamily(name: string): string | undefined {
  const lower = name.toLowerCase();
  // The sandbox providers ship as `@ever-zero/plugin-sandbox-<x>`; a bare `sandbox-<x>` is that package.
  if (/^sandbox-[a-z0-9-]+$/.test(lower)) return `@ever-zero/plugin-${lower}`;
  // The remaining first-party families map their bare name straight under the `@ever-zero/` scope.
  if (/^(plugin|proto|provider|git|deploy|render|kit|compliance|export)-[a-z0-9-]+$/.test(lower)) {
    return `@ever-zero/${lower}`;
  }
  return undefined;
}

/**
 * Resolve a friendly short name to its REAL published Ever Zero package — the single source of truth the
 * CLI uses for `0 add` / `0 remove` (027 FR-018/FR-019; catalog.policy.md R7/R8).
 *
 * Resolution order:
 *   1. An already-qualified reference (scoped / path-bearing / `ever-`-prefixed) passes through
 *      unchanged — a real package reference is never re-mapped.
 *   2. A curated alias (`ui`, `mcp`, `rest`, `ai-sdk`, `github`, `self-building`, …) maps to its
 *      real `@ever-zero/*` package.
 *   3. Otherwise `undefined` — the caller falls back to its own convention (e.g. the CLI's
 *      `ever-plugin-<name>` for community plugins). `undefined`, not a throw, so this is purely
 *      additive: names this table does not own keep their existing CLI behavior.
 *
 * Pure, creds-free, no IO. Case-insensitive for alias keys (the table is lower-cased); a qualified
 * reference's case is preserved.
 *
 * @example resolveCatalogPackage('ui')               // '@ever-zero/plugin-ui'
 * @example resolveCatalogPackage('mcp')              // '@ever-zero/proto-mcp'
 * @example resolveCatalogPackage('github')           // '@ever-zero/git-github'
 * @example resolveCatalogPackage('rest')             // '@ever-zero/proto-rest'
 * @example resolveCatalogPackage('ai-sdk')           // '@ever-zero/provider-ai-sdk'
 * @example resolveCatalogPackage('self-building')    // '@ever-zero/plugin-self-building'
 * @example resolveCatalogPackage('@acme/ever-thing') // '@acme/ever-thing' (passed through)
 * @example resolveCatalogPackage('community-plugin') // undefined (caller falls back)
 */
export function resolveCatalogPackage(shortName: string): string | undefined {
  if (typeof shortName !== 'string') return undefined;
  const trimmed = shortName.trim();
  if (trimmed.length === 0) return undefined;
  if (isAlreadyResolved(trimmed)) return trimmed;
  const alias = PACKAGE_ALIASES[trimmed.toLowerCase()];
  if (alias !== undefined) return alias;
  // Not a curated alias — but a bare FIRST-PARTY family name (`plugin-<x>`, `sandbox-<x>`, `proto-<x>`,
  // …) is a real `@ever-zero/*` package the user spelled without the scope; normalize it to the scoped form
  // rather than letting the caller double-prefix it to `ever-plugin-<name>` (the residual bug). A name
  // with no known family prefix returns undefined so the caller keeps its community fallback.
  return normalizeEverFamily(trimmed);
}

/**
 * Resolve a friendly short name to its real package, THROWING a clear error (listing the known
 * aliases) when the name is not a curated alias and is not already a qualified reference — the
 * throwing companion to {@link resolveCatalogPackage} for callers that treat a miss as a bug rather
 * than a community-plugin fall-through.
 */
export function resolveCatalogPackageOrThrow(shortName: string): string {
  const pkg = resolveCatalogPackage(shortName);
  if (pkg === undefined) {
    throw new Error(
      `unknown package short name "${shortName}" — not an Ever Zero catalog alias. ` +
        `Known aliases: ${catalogPackageAliases().join(', ')}.`,
    );
  }
  return pkg;
}

/** Is `shortName` a curated catalog alias (so {@link resolveCatalogPackage} maps it)? */
export function isCatalogPackageAlias(shortName: string): boolean {
  if (typeof shortName !== 'string') return false;
  const trimmed = shortName.trim();
  if (trimmed.length === 0 || isAlreadyResolved(trimmed)) return false;
  return Object.prototype.hasOwnProperty.call(PACKAGE_ALIASES, trimmed.toLowerCase());
}

/** Every curated short-name alias, sorted — the vocabulary {@link resolveCatalogPackage} maps. */
export function catalogPackageAliases(): readonly string[] {
  return Object.keys(PACKAGE_ALIASES).sort();
}

/**
 * The whole curated short-name → real-package table as a frozen object (the single source of truth
 * as DATA, R8). Read-only; mutate by editing this module, never the returned object.
 */
export function catalogPackageMap(): Readonly<Record<string, string>> {
  return PACKAGE_ALIASES;
}

/**
 * Every distinct REAL package the table resolves to, sorted — the set of published Ever Zero packages the
 * catalog knows how to address (de-duplicated across the multiple aliases that point at one package).
 */
export function catalogPackages(): readonly string[] {
  return [...new Set(Object.values(PACKAGE_ALIASES))].sort();
}
