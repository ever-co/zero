/**
 * Contract: secrets-provider
 * Feature: 051-secrets-providers (Pluggable "Ever Zero Secrets")
 *
 * The native, vendor-free seam that makes the SECRETS BACKEND a swappable one-winner-per-ref plugin —
 * selectable in `ever.yml` (`secrets.provider: doppler`) exactly the way the Git host is selected
 * (`git: github`). Today (pre-051) the secrets backend is the ONE major capability that is NOT a
 * plugin seam: `SecretsProvider` is a kernel CONSTRUCTOR option (`KernelOptions.secretsProvider`,
 * defaulting to `EnvSecretsProvider` over `process.env`), there is NO `SecretsProviderRef` token, the
 * interface is read-only (`get`/`has`), and the documented `<source>:<NAME>` handle (`secret:NAME` /
 * `env:NAME`) is doc-only / unimplemented.
 *
 * This contract is STRICTLY ADDITIVE (Constitution Principle 8; project rule "improve additively,
 * never remove"): it WIDENS `SecretsProvider` with NEW OPTIONAL members (`list`/`set`/`delete`, and a
 * `scope?` argument on the existing `get`/`has`), keeps every existing `get`/`has`-only impl valid,
 * reuses the existing tri-state `SecretResolution`, and adds the new `SecretsProviderRef` token
 * alongside `AuthProviderRef` in `@ever-zero/plugin`. No existing public symbol changes meaning.
 *
 * Grounding: Constitution Principle 9 (secrets BY NAME, resolved through a secrets provider, never in
 * `ever.yml`), Principle 8 (everything swappable behind a typed interface), Principle 1 (facts not
 * code — only the provider NAME + non-secret config in the data repo). Design §33 (secrets boundary),
 * §73.2 (manifest read without execution). The `git: <provider>` precedent
 * and the secret descriptor.
 *
 * This file is SELF-CONTAINED and vendorable (no import from `docs/specs/**`, no runtime dep). The
 * kernel/plugin packages vendor a copy of these shapes; the spec copy is the reference.
 */

// ---------------------------------------------------------------------------
// Scope — per-project / per-environment addressing (additive: existing callers
// pass no scope and the provider behaves exactly as today).
// ---------------------------------------------------------------------------

/**
 * The three built-in Ever Zero environments (mirrors `apps/cli/src/ops/environments.ts`
 * `Environment ∈ {production, preview, development}`), plus any custom named environment a project
 * declares under `ever.yml` `environments:`. Kept as a wide union (`| string`) so a backend whose
 * environment vocabulary differs (Doppler's "config", a GitHub Actions environment name) maps without
 * a contract change.
 */
export type SecretEnvironment = 'production' | 'preview' | 'development' | (string & {});

/**
 * Optional addressing for a secret. Both members are OPTIONAL: omitting `scope` entirely MUST resolve
 * exactly as the pre-051 by-name `get(name)` does (back-compat). A backend that does not support
 * scoping MUST ignore unknown scope members rather than error (graceful narrowing).
 *
 * - `project`     — the per-project namespace (Doppler `project`, a GitHub repo `owner/repo`).
 * - `environment` — the per-environment namespace (Doppler `config`, a GitHub Actions environment).
 *
 * [NEEDS CLARIFICATION — FR-009: the DEFAULT scope when `ever.yml` selects a backend but a call
 *  passes no scope — per-project (the project's own namespace) vs. per-environment (the active
 *  `0 env` target). Shipped provisional default: per-project, with the active environment layered
 *  when an `0 env` target is in play; routed to Governance.]
 */
export interface SecretScope {
  readonly project?: string;
  readonly environment?: SecretEnvironment;
}

// ---------------------------------------------------------------------------
// SecretMeta + SecretDescriptor — metadata so a UI / SaaS form can be rendered
// (today secrets are bare NAMEs with no metadata; feature 053
// consumes this).
// ---------------------------------------------------------------------------

/**
 * Metadata about ONE secret as the backend knows it — the result element of {@link SecretsProvider.list}.
 * It carries the NAME and non-secret descriptive metadata ONLY; it MUST NOT carry the secret VALUE (a
 * `value` field is forbidden — see INVARIANTS). For a write-only backend (e.g. GitHub Actions Secrets)
 * `list` returns these metas with no value, which is the whole point of separating list from get.
 */
export interface SecretMeta {
  /** The secret NAME (the by-name handle — e.g. `DATABASE_URL`, `AI_GATEWAY_API_KEY`). */
  readonly name: string;
  /** When this secret was last written, if the backend reports it (ISO-8601). Non-secret metadata. */
  readonly updatedAt?: string;
  /** The scope this meta was listed under, when scope-addressed. */
  readonly scope?: SecretScope;
}

/**
 * A DECLARATIVE descriptor of a secret a plugin REQUIRES, rich enough for a SaaS/UI form to render an
 * input field for it (label, required, group, help). This realizes the design ("secrets are
 * name-only with no metadata"): today a manifest only lists secret NAMEs (`needs.secrets: ["GITHUB_TOKEN"]`)
 * and a form cannot tell required from optional from a publish-leg secret. A plugin MAY publish an array
 * of these (e.g. under its `ever` manifest) so the dashboard can drive a form WITHOUT printing any value.
 *
 * It describes the secret's SHAPE, never its value (Principle 9). Feature 053 (the secrets dashboard)
 * is the primary consumer.
 */
export interface SecretDescriptor {
  /** The by-name handle (matches a manifest `needs.secrets` entry). */
  readonly name: string;
  /** Human label for a form field (e.g. "GitHub token"). */
  readonly label?: string;
  /** Whether the capability fails closed without it. Defaults to `true` when omitted. */
  readonly required?: boolean;
  /** A grouping key so related secrets render together (e.g. "AWS", "publish"). */
  readonly group?: string;
  /** Help text / a link describing how to obtain the value. NEVER an example secret value. */
  readonly help?: string;
  /** When `true`, the secret is needed only on an opt-in leg (e.g. `export-github` publish). */
  readonly optional?: boolean;
}

// ---------------------------------------------------------------------------
// The WIDENED SecretsProvider — additive over the kernel's existing get/has.
// ---------------------------------------------------------------------------

/**
 * The pluggable backend that turns a secret NAME into a value AND (newly, additively) manages secrets.
 *
 * ADDITIVE WIDENING of the kernel's existing `SecretsProvider` (`packages/kernel/src/grants/secrets.ts`
 * L19): every member except where noted is OPTIONAL so that:
 *   - the existing `EnvSecretsProvider` (get/has only) remains a valid `SecretsProvider`;
 *   - a WRITE-ONLY backend (GitHub Actions Secrets — cannot read values back) is expressible by
 *     omitting `get` / making it throw `write-only-backend`;
 *   - a FULL-CRUD backend (Doppler) implements all of get/has/list/set/delete.
 *
 * CRITICAL capability asymmetry (NFR-001): `get` is now OPTIONAL. A backend that physically cannot read
 * a value back (GitHub seals secrets one-way) MUST either omit `get` or throw a typed
 * {@link WriteOnlyBackendError}; callers MUST treat an absent/throwing `get` as "this backend is
 * write-only" and surface it distinctly, NOT as "secret not provisioned".
 */
export interface SecretsProvider {
  /**
   * Resolve a secret value by name, or `undefined` if not present. NOW OPTIONAL (FR-003, NFR-001):
   * a write-only backend MAY omit it. When present it MUST accept an optional {@link SecretScope}; a
   * call with no scope MUST behave exactly as the pre-051 `get(name)` (back-compat).
   */
  get?(name: string, scope?: SecretScope): Promise<string | undefined> | string | undefined;
  /**
   * Whether a secret is present (for pre-install `needs` validation, §73.2). UNCHANGED except for the
   * additive optional `scope`. A write-only backend MAY implement `has` (existence is knowable) even
   * when `get` is unsupported.
   */
  has?(name: string, scope?: SecretScope): Promise<boolean> | boolean;
  /**
   * List the secret NAMES + metadata the backend holds for a scope — names + non-secret metadata ONLY,
   * never values (so a write-only backend can still enumerate). OPTIONAL: a bare env provider MAY omit
   * it. (FR-004.)
   */
  list?(scope?: SecretScope): Promise<readonly SecretMeta[]>;
  /**
   * Write (create or update) a secret value by name. OPTIONAL — only management-capable backends
   * implement it. The VALUE is passed transiently and MUST NOT be logged or persisted by the provider
   * beyond the backend write. (FR-004.)
   */
  set?(name: string, value: string, scope?: SecretScope): Promise<void>;
  /** Delete a secret by name. OPTIONAL — only management-capable backends implement it. (FR-004.) */
  delete?(name: string, scope?: SecretScope): Promise<void>;
}

/**
 * The discriminated outcome of resolving a secret by name — the EXISTING three states are REUSED from
 * `packages/kernel/src/grants/secrets.ts` (do NOT redefine those three; this is the spec mirror). This
 * feature EXTENDS that kernel union ADDITIVELY with a fourth `write-only` member (below) — the existing
 * three members are untouched, so every current consumer keeps compiling. (Improve additively, never
 * remove.) Callers distinguish a granted-but-absent secret (`not-provisioned`) from an undeclared one
 * (`denied`) from a present value (`provisioned`). For a write-only backend, a `get`-style resolution
 * MUST yield the new `write-only` status (below) rather than masquerading as `not-provisioned`.
 */
export type SecretResolution =
  | { readonly status: 'provisioned'; readonly name: string; readonly value: string }
  | { readonly status: 'not-provisioned'; readonly name: string }
  | { readonly status: 'denied'; readonly name: string }
  /**
   * ADDITIVE fourth state (FR-003, NFR-001): the name is granted AND the backend HAS the secret, but
   * this backend cannot return the value (write-only, e.g. GitHub Actions Secrets). Distinct from
   * `not-provisioned` so a host shows "set in GitHub; not readable here", not "missing".
   * [NEEDS CLARIFICATION — FR-003: confirm `write-only` is added to the kernel's `SecretResolution`
   *  union (additive) vs. surfaced only via a thrown {@link WriteOnlyBackendError}. Shipped default:
   *  BOTH — the union gains `write-only` AND `get` MAY throw the typed error; routed to Governance.]
   */
  | { readonly status: 'write-only'; readonly name: string };

/** Type guard: the secret resolved to an actual value. (Mirrors the kernel helper.) */
export declare function isProvisioned(
  r: SecretResolution,
): r is Extract<SecretResolution, { status: 'provisioned' }>;

/**
 * Thrown by a write-only backend's `get` to signal — distinctly from "absent" — that the value cannot
 * be read back from this backend (FR-003, NFR-001). `reason` is fixed so callers branch on it.
 */
export interface WriteOnlyBackendError {
  readonly reason: 'write-only-backend';
  readonly name: string;
  readonly message: string;
}

// ---------------------------------------------------------------------------
// The provider token — the heart of the feature.
// ---------------------------------------------------------------------------

/**
 * The provider token under which the SECRETS BACKEND is resolved by the kernel. EXACTLY ONE provider
 * wins per environment (a "provider", §32) — selected by `ever.yml` `secrets.provider: <id>` (or by
 * the Agent), exactly like `GitProviderRef` (`ever.git`). Add it in `packages/plugin/src/tokens.ts`
 * ALONGSIDE `AuthProviderRef`, minted identically:
 *
 *   export const SecretsProviderRef: ProviderRef<SecretsProvider> =
 *     defineToken<SecretsProvider>('ever.secrets');
 *
 * Resolution at BOOT mirrors `lifecycle/resolve-runtime.ts` (the existing winner-per-ref machinery)
 * with a strict fallback chain (FR-002):
 *   1. the plugin that wins `SecretsProviderRef`           (a `secrets.provider:` selection), else
 *   2. `KernelOptions.secretsProvider`                     (today's host-injected constructor option), else
 *   3. `new EnvSecretsProvider()`                          (today's `process.env` default — UNCHANGED).
 *
 * This keeps today's behavior byte-for-byte when no plugin binds the ref and no option is passed.
 * (Illustrative — the concrete `ProviderRef` machinery lives in `@ever-zero/plugin`, feature 001. Declared
 * here as a `unique symbol` so this contract is self-contained and vendorable.)
 */
export declare const SecretsProviderRef: unique symbol;

/** The stable string id of {@link SecretsProviderRef} — the `secrets.provider:` selection key. */
export const SECRETS_PROVIDER_TOKEN_ID = 'ever.secrets' as const;

// ---------------------------------------------------------------------------
// Handle parsing — implement the documented `<source>:<NAME>` form (today
// unimplemented; `apps/cli/src/ops/secrets-provider.ts` only parses the `@`-prefix).
// ---------------------------------------------------------------------------

/**
 * The parsed shape of a secret HANDLE as it appears in `ever.yml` / docs (configuration.md L162-174).
 * Three source forms (FR-006):
 *   - `secret:NAME`  → resolve via the RESOLVED `SecretsProviderRef` winner (the selected backend).
 *   - `env:NAME`     → resolve via `EnvSecretsProvider` (process env), bypassing the selected backend.
 *   - `@name`        → the existing leading-`@` shorthand (UNCHANGED), normalized to the bare name and
 *                      resolved via the default/selected provider exactly as today.
 * A bare literal (no `secret:`/`env:`/`@`) is NOT a reference — it is already a value (e.g. a public
 * default) and MUST pass through unresolved.
 */
export interface ParsedSecretHandle {
  /** Which resolver the NAME routes to. */
  readonly source: 'secret' | 'env' | 'at-shorthand';
  /** The bare secret NAME after stripping the source prefix. */
  readonly name: string;
}

/**
 * Parse an `ever.yml` value into a {@link ParsedSecretHandle}, or `null` when it is a plain literal (not
 * a reference) (FR-006). Pure + deterministic. Implementations MUST keep the existing `@`-prefix
 * shorthand working (`@db-url` → `{ source: 'at-shorthand', name: 'db-url' }`) so the change is purely
 * additive over `apps/cli/src/ops/secrets-provider.ts` `secretNameOf`.
 *
 * @example
 *   parseSecretHandle('secret:AI_GATEWAY_API_KEY') // { source: 'secret', name: 'AI_GATEWAY_API_KEY' }
 *   parseSecretHandle('env:GITHUB_TOKEN')          // { source: 'env',    name: 'GITHUB_TOKEN' }
 *   parseSecretHandle('@db-url')                   // { source: 'at-shorthand', name: 'db-url' }
 *   parseSecretHandle('postgres://localhost/dev')  // null (a literal value)
 */
export declare function parseSecretHandle(value: string): ParsedSecretHandle | null;

/**
 * A RESOLVER façade that routes a parsed handle to the correct provider (FR-006): `secret:` → the
 * resolved `SecretsProviderRef` winner; `env:` → `EnvSecretsProvider`; `@` shorthand → the
 * default/selected provider. The host constructs ONE of these once at boot and threads it into the
 * CLI `0 env` path (`commands/env.ts`, replacing the hardcoded `LocalDevSecretsProvider`) AND the new
 * `0 secret` verb. Resolution stays LAZY and BY NAME (Principle 9) — values are never inlined into config.
 */
export interface SecretHandleResolver {
  /** Resolve an `ever.yml` value (handle or literal) to its value, or `undefined` when unresolved. */
  resolve(value: string, scope?: SecretScope): Promise<string | undefined>;
  /** Resolve to a typed {@link SecretResolution} so a write-only / denied / absent state is legible. */
  resolveStatus(value: string, scope?: SecretScope): Promise<SecretResolution>;
}

// ---------------------------------------------------------------------------
// The `0 secret` verb — additive to `0 env` (which manages REFERENCES, not the
// backend). Mirrors the EnvOps shape (`apps/cli/src/ops/contracts.ts`).
// ---------------------------------------------------------------------------

/**
 * The ops surface the new `0 secret` verb delegates to — the MANAGEMENT face of the resolved backend,
 * additive to `0 env` (FR-007). `0 env` continues to manage by-name REFERENCES in `ever.yml`; `0 secret`
 * manages VALUES in the selected backend (Doppler/GitHub/Ever Zero Secrets). Every method routes through the
 * resolved `SecretsProviderRef` winner; a verb whose backend does not implement the capability (e.g.
 * `get` on a write-only backend) MUST fail with a clear, typed message naming the limitation, never a
 * fake value.
 */
export interface SecretsOps {
  /** List secret NAMES + metadata in a scope (names/metadata only — never values). (FR-004, FR-007.) */
  ls(scope?: SecretScope): Promise<readonly SecretMeta[]>;
  /** Set a secret value by name in the selected backend. Requires a `set`-capable backend. (FR-004.) */
  set(name: string, value: string, scope?: SecretScope): Promise<void>;
  /** Delete a secret by name. Requires a `delete`-capable backend. (FR-004.) */
  rm(name: string, scope?: SecretScope): Promise<void>;
  /**
   * Read a secret value by name. Requires a `get`-capable backend; on a write-only backend this MUST
   * surface the `write-only` resolution / {@link WriteOnlyBackendError}, never a fabricated value.
   */
  get(name: string, scope?: SecretScope): Promise<SecretResolution>;
}

// ---------------------------------------------------------------------------
// The "Ever Zero Secrets" dashboard page — CONTRIBUTED through feature 048's
// UiSurfacePoint (NOT a standalone IR builder). Shapes below are REFERENCED from
// 048 (DashboardPage / PageContext / UiSurfaceContribution / UiSurfacePoint + the
// node kinds nav|table|key-value|log-stream|metric); this feature invents no kind
// and no page-registry type. Only the page VALUE + its provider resolution are new.
// ---------------------------------------------------------------------------

/**
 * The page-contribution + creds-free + honest-empty-state contract (FR-019, FR-020, FR-021):
 *
 * 1. CONTRIBUTED, NOT BUILT (FR-019): the "Ever Zero Secrets" `DashboardPage` MUST be contributed through
 *    feature 048's `UiSurfacePoint = definePoint<UiSurfaceContribution>('ever.ui-surface')` from
 *    `@ever-zero/plugin-ui`'s `register(reg)` —
 *      reg.add(UiSurfacePoint, { plugin: '@ever-zero/plugin-ui', pages: [secretsPage] });
 *    registered into 048's `DashboardPageRegistry` AFTER the built-ins (048 FR-003/004/006), WITH
 *    `nav: { group: 'Project', label: 'Ever Zero Secrets' }` (048 FR-005/010). The result MUST be that
 *    `0 ui` ROUTES the page at its declared route AND SHOWS it in the composed nav chrome (048 FR-033),
 *    and that `GET /_ever/api/v1/pages` lists it with its `plugin` attribution (048 FR-024). `tier`
 *    MUST be `'cached'` (it renders deterministically from SecretMeta/SecretDescriptor; 048 FR-008).
 *
 * 2. RESOLVES ITS OWN PROVIDER (FR-020): `page.project(ctx)` MUST reach its data through 048's
 *    `PageContext.resolve(SecretsProviderRef)` / `PageDataResolver` seam — its OWN resolved provider,
 *    NOT the whole-workspace `ctx.data` (which does NOT carry secrets metadata, per 048's `ctx.data`
 *    clarification). A `list`-capable winner yields a real masked `SecretMeta[]` (a masked `key-value`
 *    row + a `table`).
 *
 * 3. CREDS-FREE BACKEND + HONEST EMPTY STATE (FR-020, FR-021): the only `list`-capable default-eligible
 *    backend is `provider-secrets-ever`, which is CREDS-FREE — it generates+persists its own sealing key
 *    on first use when `EVER_SECRETS_KEY` is absent — so when it is the resolved winner
 *    (`secrets.provider: ever`) the creds-free page shows real masked data. When the resolved winner lacks
 *    `list` (a `get`/`has`-only provider such as the no-selection `EnvSecretsProvider` boot fallback of
 *    FR-001) OR `ctx.resolve(SecretsProviderRef)` is `undefined` (an unbound/ungranted ref), the page MUST
 *    render an HONEST EMPTY STATE — the `table.emptyText` "no secrets backend configured — select a
 *    provider" plus the value-free `SecretDescriptor[]` form — NEVER a hard "not provisioned" error and
 *    never a blank table (048 FR-032's degrade-to-empty-state rule).
 *
 * 4. NODE KINDS (FR-015): the page MUST use ONLY the five 048-added kinds (`nav`/`table`/`key-value`/
 *    `log-stream`/`metric`) + pre-existing base kinds (`badge`/`status-badge`/`detail-list`/`section`/
 *    `grid`/`alert`/`button-link`) with their real schemas; it MUST NOT invent or redefine a kind (a
 *    tone+text chip uses the existing `badge`; the real `status-badge` is `{ status; label }` with a
 *    closed lifecycle enum). It MUST NEVER transport a secret value (048 FR-014; NFR-002).
 *
 * The concrete DashboardPage / PageContext / UiSurfaceContribution types live in `@ever-zero/plugin-ui` and
 * `@ever-zero/plugin` (feature 048); they are referenced here, not redefined. This is a CONTRACT NOTE so the
 * vendored impl wires the contribution + the resolve seam exactly.
 */

// INVARIANTS (covered by contract tests):
// I1. ADDITIVE-ONLY: every existing `get`/`has`-only `SecretsProvider` impl (e.g. `EnvSecretsProvider`,
//     `LocalDevSecretsProvider`) remains assignable to the WIDENED `SecretsProvider` — the new members
//     are optional and the existing two are unchanged in meaning (Principle 8; "improve additively").
// I2. NO-SCOPE BACK-COMPAT: `get(name)` / `has(name)` with no `scope` resolve EXACTLY as pre-051.
//     Passing a `scope` a backend does not support is ignored, never an error.
// I3. WRITE-ONLY ASYMMETRY: a backend MAY omit `get` (or throw `WriteOnlyBackendError`) while still
//     implementing `list`/`set`/`delete`/`has`; callers branch on `write-only` distinctly from
//     `not-provisioned` (FR-003, NFR-001).
// I4. SECRETS-BY-NAME: no value ever appears in `ever.yml`/`SecretMeta`/`SecretDescriptor`; `SecretMeta`
//     and `SecretDescriptor` carry NAME + non-secret metadata only (Principle 9; NFR-002).
// I5. ONE-WINNER: exactly one provider wins `SecretsProviderRef`; resolution is `winner > opts > Env`
//     and happens ONCE at boot (FR-002, mirrors resolve-runtime).
// I6. DEFAULT PRESERVED: with no `secrets.provider:` selection and no `opts.secretsProvider`, the kernel
//     binds `EnvSecretsProvider` — today's behavior is byte-for-byte unchanged (FR-001).
// I7. HANDLE PARSE: `parseSecretHandle` recognizes `secret:`/`env:` AND keeps the legacy `@`-shorthand;
//     a literal returns `null`; the three sources route to winner / env / default respectively (FR-006).
// I8. LIST≠READ: `list` returns names+metadata for a write-only backend even though `get` is unsupported
//     (so a UI can enumerate without reading values) (FR-004, FR-008).
// I9. PAGE CONTRIBUTED: the "Ever Zero Secrets" page is contributed through 048's `UiSurfacePoint` into the
//     `DashboardPageRegistry` after the built-ins with `nav { group:'Project', label:'Ever Zero Secrets' }`;
//     `0 ui` routes+shows it and `GET /_ever/api/v1/pages` lists it — not merely an IR builder (FR-019).
// I10. PROVIDER-RESOLUTION SEAM + HONEST EMPTY STATE: the page resolves its backend via 048's
//      `PageContext.resolve(SecretsProviderRef)` / `PageDataResolver` (its OWN provider, not `ctx.data`);
//      a `list`-capable winner → real masked `SecretMeta[]`; a no-`list`/unbound winner → the
//      `table.emptyText` honest empty state, never a hard "not provisioned" error (FR-020; 048 FR-032).
// I11. CREDS-FREE DEFAULT: `provider-secrets-ever` works with zero env (auto-generates+persists its sealing
//      key when `EVER_SECRETS_KEY` is absent), so the creds-free page shows real masked data (FR-021).
// I12. KINDS REUSED: the page uses ONLY the five 048-added kinds + base kinds; it invents/redefines none
//      and never transports a secret value (FR-015; 048 FR-014).
