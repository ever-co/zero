/**
 * Contract: secrets-backends
 * Feature: 051-secrets-providers (Pluggable "Ever Zero Secrets")
 *
 * The three REFERENCE BACKENDS that bind `SecretsProviderRef` (see ./secrets-provider.ts), each shipped
 * as its OWN runtime-installable plugin package — exactly the `git-github` / `git-gitlab` / `git-generic`
 * precedent and the named-integration precedent of `git-github` / `git-gitlab` (a NAMED integration
 * file MAY name its target; native/core files stay generic). This is the ONE file in this feature where
 * naming external vaults (GitHub, Doppler) is permitted — and ONLY here, inside clearly-scoped
 * per-backend sections.
 *
 *   - provider-secrets-ever    — the DEFAULT. A Git/sealed local store; full CRUD. OSS, creds-free
 *                                except its OWN sealing key. (Constitution OSS-only-defaults rule.)
 *   - provider-secrets-github  — GitHub Actions Secrets over the REST API: libsodium-sealed PUT,
 *                                list/delete; `get` UNSUPPORTED (write-only); repo|org|environment scope.
 *   - provider-secrets-doppler — Doppler REST `/v3` (+ `@dopplerhq/node-sdk`): full get/list/set/delete;
 *                                project+config scope; `DOPPLER_TOKEN` by name.
 *
 * Each plugin's `package.json` `ever` block declares `provides: ['ever.secrets']` and
 * `needs.secrets: [<its own access token name>]` — the backend's OWN access token resolved BY NAME
 * through `EnvSecretsProvider` for the bootstrap leg (the chicken-and-egg, see NEEDS CLARIFICATION).
 *
 * Grounding: Constitution Principle 8 (swappable behind one interface), Principle 9 (secrets by name),
 * OSS-only-defaults (the default backend is fully OSS; GitHub/Doppler are OPT-IN). The design (GitHub sealed write-only; Doppler full CRUD;
 * the per-plugin `ever.provides`/`needs.secrets` shape).
 *
 * Self-contained / vendorable. The provider shapes below structurally satisfy the WIDENED
 * `SecretsProvider` from ./secrets-provider.ts (re-declared minimally here so this file stands alone).
 */

// --- minimal self-contained mirror of the seam (authoritative copy: ./secrets-provider.ts) ---
export type SecretEnvironment = 'production' | 'preview' | 'development' | (string & {});
export interface SecretScope {
  readonly project?: string;
  readonly environment?: SecretEnvironment;
}
export interface SecretMeta {
  readonly name: string;
  readonly updatedAt?: string;
  readonly scope?: SecretScope;
}

// ---------------------------------------------------------------------------
// Shared backend descriptor — what every secrets-* plugin declares so the
// kernel / a SaaS census can reason about it pre-install.
// ---------------------------------------------------------------------------

/**
 * The capability matrix a backend advertises so callers (and the `0 secret` verb / feature 053 UI) know
 * what it can do BEFORE invoking — the write-only asymmetry is the load-bearing case (FR-008). A backend
 * that is `canGet: false` MUST surface a `write-only` resolution / `WriteOnlyBackendError` rather than a
 * fabricated value.
 */
export interface SecretsBackendCapabilities {
  readonly canGet: boolean;
  readonly canList: boolean;
  readonly canSet: boolean;
  readonly canDelete: boolean;
  /** The scope granularities the backend supports (drives the form a UI renders). */
  readonly scopes: ReadonlyArray<'project' | 'environment' | 'repo' | 'org'>;
}

/**
 * The static descriptor each `provider-secrets-*` plugin exposes (mirrored in its `ever` manifest). The
 * `selectionId` is the `secrets.provider:` value a user writes in `ever.yml`; `accessTokenName` is the
 * by-name bootstrap secret the backend needs to authenticate to itself.
 */
export interface SecretsBackendDescriptor {
  /** The `secrets.provider:` selection value (e.g. 'ever' | 'github' | 'doppler'). */
  readonly selectionId: string;
  /** The provider-ref token id it binds — always `'ever.secrets'`. */
  readonly providesToken: 'ever.secrets';
  /** The backend's OWN access-token NAME (its `needs.secrets` entry); `null` for the creds-free default. */
  readonly accessTokenName: string | null;
  readonly capabilities: SecretsBackendCapabilities;
}

// ===========================================================================
// provider-secrets-ever — the DEFAULT backend (OSS, Git/sealed local store, full CRUD)
// ===========================================================================

/**
 * `@ever-zero/provider-secrets-ever` — the DEFAULT secrets backend, bound when no other plugin wins
 * `SecretsProviderRef` and the user opts into managed Ever Zero Secrets (`secrets.provider: ever`). Fully
 * OSS (OSS-only-defaults rule): a sealed local store the user owns, supporting full get/list/set/delete.
 *
 * CREDS-FREE (FR-021, NFR-006): `EVER_SECRETS_KEY` is the sealing key, BUT the backend MUST NOT require
 * it. When absent, the backend GENERATES a sealing key (`node:crypto`) and PERSISTS it on first use, so
 * the default works with ZERO env — `set`/`list`/`get` all function and the local "Ever Zero Secrets" page
 * shows REAL masked data (not the empty state). This is the ONLY `list`-capable default, which is why it
 * must be creds-free: otherwise the creds-free page would have no `list`-capable winner and fall to the
 * honest empty state on first run. `needs.secrets: ['EVER_SECRETS_KEY']` declares the OVERRIDE key a user
 * MAY supply by name; it is not a precondition.
 *
 * `package.json` `ever`:  provides: ['ever.secrets'],  needs: { secrets: ['EVER_SECRETS_KEY'],
 *   fs: ['.ever/secrets.local.sealed', '.ever/secrets.key', '.ever/.gitignore'] } — the EXACT files
 *   the shipped gitignored-store default touches (least privilege; the FR-010/FR-021 defaults below).
 *
 * STORE LOCATION — values are SEALED (encrypted with the sealing key, by name) at rest:
 * [NEEDS CLARIFICATION — FR-010: whether the default store COMMITS sealed values to the data repo
 *  (`.ever/secrets/<env>.sealed`) or keeps them in a gitignored local/OS keystore. Committing sealed
 *  blobs is in tension with Principle 1 (the repo is FACTS, references-not-values) even when encrypted.
 *  Shipped provisional default: gitignored local store (`.ever/secrets.local.sealed`), NOT committed —
 *  the repo keeps only the by-name references; routed to Governance.]
 * [NEEDS CLARIFICATION — FR-021: WHERE the auto-generated creds-free sealing key is persisted when
 *  `EVER_SECRETS_KEY` is absent — a gitignored key file (`.ever/secrets.key`) vs a per-machine OS
 *  keystore. Shipped provisional default: gitignored `.ever/secrets.key` (never committed), behind a
 *  seam so a ruling can move it without changing callers; routed to Governance.]
 */
export interface EverSecretsBackend extends SecretsBackendDescriptor {
  readonly selectionId: 'ever';
  readonly accessTokenName: 'EVER_SECRETS_KEY';
  readonly capabilities: {
    readonly canGet: true;
    readonly canList: true;
    readonly canSet: true;
    readonly canDelete: true;
    readonly scopes: readonly ['project', 'environment'];
  };
}

/** The CRUD surface `@ever-zero/provider-secrets-ever` implements (full, scope-aware). */
export interface EverSecretsProvider {
  get(name: string, scope?: SecretScope): Promise<string | undefined>;
  has(name: string, scope?: SecretScope): Promise<boolean>;
  list(scope?: SecretScope): Promise<readonly SecretMeta[]>;
  set(name: string, value: string, scope?: SecretScope): Promise<void>;
  delete(name: string, scope?: SecretScope): Promise<void>;
}

// ===========================================================================
// provider-secrets-github — GitHub Actions Secrets (WRITE-ONLY: no get)
// ===========================================================================

/**
 * `@ever-zero/provider-secrets-github` — bind `SecretsProviderRef` to GitHub Actions Secrets via the REST API
 * (`secrets.provider: github`). The load-bearing example of the write-only asymmetry: GitHub seals a
 * secret one-way, so values CANNOT be read back — `get` is UNSUPPORTED.
 *
 * `package.json` `ever`:  provides: ['ever.secrets'],
 *                         needs: { secrets: ['GITHUB_TOKEN'], net: ['api.github.com'] }
 *
 * REST shape:
 *   - set:    GET  /repos/{o}/{r}/actions/secrets/public-key → { key_id, key }; libsodium-seal the value
 *             with that public key; PUT /repos/{o}/{r}/actions/secrets/{name} { encrypted_value, key_id }.
 *   - list:   GET    /repos/{o}/{r}/actions/secrets            → names + metadata (NO values).
 *   - delete: DELETE /repos/{o}/{r}/actions/secrets/{name}.
 *   - get:    NOT SUPPORTED — values are write-only (sealed one-way). MUST throw `WriteOnlyBackendError`
 *             / surface the `write-only` resolution (FR-003, NFR-001).
 *
 * Scope maps onto `SecretScope` + a backend-specific kind:
 *   - repo        → /repos/{o}/{r}/actions/secrets
 *   - org         → /orgs/{org}/actions/secrets        (with `visibility`)
 *   - environment → /repos/{o}/{r}/environments/{env}/secrets   (SecretScope.environment)
 */
export interface GitHubSecretsScope extends SecretScope {
  /** The GitHub scope kind. `repo`/`org` come from `project` (`owner/repo` or `org`); `environment`
   *  uses `SecretScope.environment`. */
  readonly kind: 'repo' | 'org' | 'environment';
  /** For org scope: which repos may read the secret. */
  readonly visibility?: 'all' | 'private' | 'selected';
}

export interface GitHubSecretsBackend extends SecretsBackendDescriptor {
  readonly selectionId: 'github';
  readonly accessTokenName: 'GITHUB_TOKEN';
  readonly capabilities: {
    /** WRITE-ONLY: GitHub cannot return a secret value. (FR-003, NFR-001.) */
    readonly canGet: false;
    readonly canList: true;
    readonly canSet: true;
    readonly canDelete: true;
    readonly scopes: readonly ['repo', 'org', 'environment'];
  };
}

/**
 * The surface `@ever-zero/provider-secrets-github` implements. NOTE: `get` is intentionally ABSENT — the
 * structural way to express a write-only backend over the optional-`get` interface. `has` IS present
 * (existence is knowable from `list`).
 */
export interface GitHubSecretsProvider {
  // get is intentionally NOT declared — write-only backend (FR-003).
  has(name: string, scope?: GitHubSecretsScope): Promise<boolean>;
  list(scope?: GitHubSecretsScope): Promise<readonly SecretMeta[]>;
  /** Seal `value` with the repo/org/env public key, then PUT it. The value never leaves transiently. */
  set(name: string, value: string, scope?: GitHubSecretsScope): Promise<void>;
  delete(name: string, scope?: GitHubSecretsScope): Promise<void>;
}

// ===========================================================================
// provider-secrets-doppler — Doppler REST /v3 (full CRUD, project+config scope)
// ===========================================================================

/**
 * `@ever-zero/provider-secrets-doppler` — bind `SecretsProviderRef` to Doppler (`secrets.provider: doppler`)
 * via the REST API `https://api.doppler.com/v3` (+ the official `@dopplerhq/node-sdk`). Doppler CAN read
 * values back, so it implements the FULL get/list/set/delete surface.
 *
 * `package.json` `ever`:  provides: ['ever.secrets'],
 *                         needs: { secrets: ['DOPPLER_TOKEN'], net: ['api.doppler.com'] }
 *
 * REST shape:
 *   - get/list: GET  /v3/configs/config/secrets?project=&config=    (values readable).
 *   - set:      POST /v3/configs/config/secrets { project, config, secrets: { NAME: value } }.
 *   - delete:   POST the same with the secret value set to `null`.
 * Scope maps cleanly: `SecretScope.project` → Doppler `project`; `SecretScope.environment` → Doppler
 * `config`. The `DOPPLER_TOKEN` (a config-scoped service token) is the by-name bootstrap secret.
 */
export interface DopplerSecretsScope extends SecretScope {
  /** Doppler `project` (required for a non-default project). */
  readonly project?: string;
  /** Doppler `config` — Doppler's word for environment (maps to `SecretScope.environment`). */
  readonly environment?: SecretEnvironment;
}

export interface DopplerSecretsBackend extends SecretsBackendDescriptor {
  readonly selectionId: 'doppler';
  readonly accessTokenName: 'DOPPLER_TOKEN';
  readonly capabilities: {
    readonly canGet: true;
    readonly canList: true;
    readonly canSet: true;
    readonly canDelete: true;
    readonly scopes: readonly ['project', 'environment'];
  };
}

/** The full CRUD surface `@ever-zero/provider-secrets-doppler` implements (Doppler reads values back). */
export interface DopplerSecretsProvider {
  get(name: string, scope?: DopplerSecretsScope): Promise<string | undefined>;
  has(name: string, scope?: DopplerSecretsScope): Promise<boolean>;
  list(scope?: DopplerSecretsScope): Promise<readonly SecretMeta[]>;
  set(name: string, value: string, scope?: DopplerSecretsScope): Promise<void>;
  delete(name: string, scope?: DopplerSecretsScope): Promise<void>;
}

// ---------------------------------------------------------------------------
// Bootstrap — the chicken-and-egg: the backend's OWN access token.
// ---------------------------------------------------------------------------

/**
 * How a backend obtains its OWN access token (`GITHUB_TOKEN` / `DOPPLER_TOKEN` / `EVER_SECRETS_KEY`)
 * WITHOUT recursing into itself: the bootstrap token is resolved BY NAME through `EnvSecretsProvider`
 * ONLY (never through the backend being bootstrapped). (FR-011.)
 *
 * [NEEDS CLARIFICATION — FR-011: confirm the bootstrap token is ALWAYS env-resolved (never delegated to
 *  another secrets backend), and whether a backend MAY chain to a second backend for its token. Shipped
 *  provisional default: env-only bootstrap, no chaining; routed to Governance.]
 */
export interface SecretsBackendBootstrap {
  /** The by-name access token this backend authenticates with (its `needs.secrets[0]`). */
  readonly accessTokenName: string;
  /** Bootstrap resolution is fixed to the env provider to avoid recursion. */
  readonly bootstrapVia: 'env-secrets-provider';
}

// INVARIANTS (covered by contract tests):
// I1. EACH BACKEND PROVIDES 'ever.secrets': every `provider-secrets-*` plugin's `ever.provides` is
//     exactly `['ever.secrets']` so it competes for the one `SecretsProviderRef` winner (FR-005).
// I2. EVER ZERO IS THE DEFAULT + OSS + CREDS-FREE: `provider-secrets-ever` is full-CRUD and fully creds-free —
//     it auto-generates+persists its own sealing key when `EVER_SECRETS_KEY` is absent, so it works with
//     zero env and is the only `list`-capable default (so the local "Ever Zero Secrets" page shows real masked
//     data, not the empty state); GitHub/Doppler are OPT-IN, never default (OSS-only-defaults rule)
//     (FR-001, FR-021, NFR-006).
// I3. GITHUB IS WRITE-ONLY: `GitHubSecretsProvider` declares NO `get` and `canGet: false`; `set`/`list`/
//     `delete` work; a `get` attempt surfaces `write-only`/`WriteOnlyBackendError` (FR-003, NFR-001).
// I4. DOPPLER IS FULL-CRUD: `DopplerSecretsProvider` implements all of get/list/set/delete with
//     project+config scope (FR-004).
// I5. SCOPE MAPPING: Doppler project/config ↔ `SecretScope.project`/`environment`; GitHub repo/org/env ↔
//     `project`/`org`/`environment`; a backend ignores scope members it does not support (FR-009).
// I6. ACCESS TOKEN BY NAME: each backend's own token is a `needs.secrets` NAME resolved via
//     `EnvSecretsProvider` at bootstrap — never inlined, never read through the backend itself (FR-011).
// I7. NO VALUE LEAVES: `list` returns names+metadata only (no values), even on the read-capable backends
//     — values are returned ONLY by an explicit `get` on a read-capable backend (Principle 9; NFR-002).
