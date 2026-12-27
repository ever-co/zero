# Data Model — Pluggable Ever Zero Secrets (swappable secrets backend)

**Feature**: `051-secrets-providers` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are (a) the WIDENED kernel interfaces and the new provider token, (b) the `ever.yml`
`secrets:` selection shape (declarative YAML — the only on-disk surface), and (c) the runtime objects
(parsed handles, the ops surface, the backend descriptors). TS-ish interfaces describe the *shapes*; the
authoritative validators / typed seams live in `./contracts/secrets-provider.ts` and
`./contracts/secrets-backends.ts`.

> Core invariant: **secrets are referenced BY NAME and resolved through a provider, never stored in
> `ever.yml`** (Constitution Principle 9). No entity below may carry a secret VALUE; only NAMES,
> non-secret config, and metadata. The widening is **additive only** — every pre-051 `SecretsProvider`
> impl stays valid (Principle 8; "improve additively, never remove").

Grounding: design §33 (secrets boundary), §73.2 (manifest read without execution), configuration.md
L162-174 (the handle form).

---

## On-disk: the `ever.yml` `secrets:` block

```yaml
# ever.yml — declarative YAML; only the provider NAME + NON-SECRET config (Principle 1, NFR-003)
secrets:
  provider: doppler          # the SecretsProviderRef selection (winner) — like `git: github`
  doppler:                   # non-secret backend config (NEVER the token itself)
    project: acme-web
    config: production       # Doppler's word for environment (→ SecretScope.environment)
# by-name references elsewhere in ever.yml resolve through the selected provider:
env:
  DATABASE_URL: "secret:DATABASE_URL"   # → the SecretsProviderRef winner (FR-006)
  GITHUB_TOKEN: "env:GITHUB_TOKEN"      # → EnvSecretsProvider, bypassing the backend
  FLAG_X: "@flag-x"                     # legacy `@` shorthand — UNCHANGED
```

**Invariant secrets-by-name:** every value under `env:` is a HANDLE (`secret:`/`env:`/`@`) or a plain
literal — never a secret value (the existing guard rejecting `:`/`=` in `needs.secrets` still applies).
**Invariant facts-not-code:** `secrets.provider:` + non-secret config only; selecting a backend adds no
code to the repo (Principle 1). The backend's OWN access token (`DOPPLER_TOKEN`) is NOT in `ever.yml` —
it resolves by name through `EnvSecretsProvider` (FR-011).

---

## Entity: SecretsProviderRef (the new token)

The provider token that makes the secrets backend a one-winner-per-ref swappable plugin.

```ts
// Added in packages/plugin/src/tokens.ts beside AuthProviderRef (L183), minted identically:
export const SecretsProviderRef: ProviderRef<SecretsProvider> =
  defineToken<SecretsProvider>('ever.secrets');
```

**Validation / resolution:** EXACTLY ONE plugin wins per environment, resolved ONCE at boot with the
chain winner > `opts.secretsProvider` > `EnvSecretsProvider` (`resolve-secrets.ts`, mirroring
`resolve-runtime.ts`). **Relationships:** selected by `ever.yml` `secrets.provider:` (FR-002, FR-005).

---

## Entity: SecretsProvider (WIDENED — additive)

The pluggable backend, widened from the kernel's existing `get`/`has`-only interface.

```ts
interface SecretsProvider {
  // get is NOW OPTIONAL — a write-only backend (GitHub) may omit it (FR-003, NFR-001).
  get?(name: string, scope?: SecretScope): Promise<string | undefined> | string | undefined;
  has?(name: string, scope?: SecretScope): Promise<boolean> | boolean;
  // NEW optional, scope-aware management surface (FR-004):
  list?(scope?: SecretScope): Promise<readonly SecretMeta[]>;     // names + metadata, NO values
  set?(name: string, value: string, scope?: SecretScope): Promise<void>;
  delete?(name: string, scope?: SecretScope): Promise<void>;
}
```

**Validation:** every new member is OPTIONAL so `EnvSecretsProvider`, `ScopedSecrets`, the CLI
`LocalDevSecretsProvider`, and the git plugins' local resolvers stay valid unchanged (FR-012). A no-scope
`get(name)` MUST resolve exactly as pre-051. **Relationships:** consulted by `ScopedSecrets`/`GrantEnforcer`
gated by the plugin's granted `needs.secrets` names (FR-013); bound to `SecretsProviderRef` (FR-002).

---

## Entity: SecretScope

Optional per-project / per-environment addressing.

```ts
type SecretEnvironment = 'production' | 'preview' | 'development' | (string & {}); // §62 + custom
interface SecretScope {
  readonly project?: string;          // Doppler project / GitHub owner-repo
  readonly environment?: SecretEnvironment; // Doppler config / GitHub Actions environment
}
```

**Validation:** both members optional; omitting `scope` preserves the pre-051 by-name behavior; a backend
ignores members it does not support (never throws). **Relationships:** widened into Doppler/GitHub scopes
(`DopplerSecretsScope`/`GitHubSecretsScope`) by the backends (FR-009).

---

## Entity: SecretResolution (REUSED + extended)

The tri-state from `packages/kernel/src/grants/secrets.ts`, plus an additive `write-only` state.

```ts
type SecretResolution =
  | { readonly status: 'provisioned'; readonly name: string; readonly value: string }
  | { readonly status: 'not-provisioned'; readonly name: string }
  | { readonly status: 'denied'; readonly name: string }     // undeclared (least privilege, unchanged)
  | { readonly status: 'write-only'; readonly name: string }; // ADDITIVE — backend cannot read back
```

**Validation:** `write-only` is distinct from `not-provisioned` — the name is granted AND set, but this
backend (GitHub) cannot return the value (FR-003). **Relationships:** produced by `ScopedSecrets.resolveStatus`
over the resolved backend; the `0 secret get` verb + the dashboard surface it distinctly (NFR-001).

---

## Entity: WriteOnlyBackendError

Thrown by a write-only backend's `get` to signal — distinctly from "absent" — that the value is unreadable.

```ts
interface WriteOnlyBackendError {
  readonly reason: 'write-only-backend';
  readonly name: string;
  readonly message: string;
}
```

**Validation:** a `get`-capable backend never throws it; a write-only backend throws it (or yields the
`write-only` resolution). **Relationships:** the typed face of the GitHub backend's missing `get` (FR-003).

---

## Entity: SecretMeta

The `list` element — a secret's NAME + non-secret metadata, NEVER its value.

```ts
interface SecretMeta {
  readonly name: string;            // the by-name handle
  readonly updatedAt?: string;      // ISO-8601, if the backend reports it (non-secret)
  readonly scope?: SecretScope;     // the scope it was listed under
}
```

**Validation:** MUST NOT carry a `value` field (so a write-only backend can still enumerate) (FR-008,
NFR-002). **Relationships:** returned by `SecretsProvider.list` + rendered (masked) by the dashboard page.

---

## Entity: SecretDescriptor

A declarative description of a secret a plugin REQUIRES — rich enough for a UI/SaaS form.

```ts
interface SecretDescriptor {
  readonly name: string;            // matches a manifest needs.secrets entry
  readonly label?: string;          // form-field label
  readonly required?: boolean;      // defaults true when omitted
  readonly group?: string;          // grouping key (e.g. "AWS", "publish")
  readonly help?: string;           // how to obtain it — NEVER an example value
  readonly optional?: boolean;      // needed only on an opt-in leg (e.g. export-github publish)
}
```

**Validation:** describes the secret's SHAPE, never its value (Principle 9). **Relationships:** published by
a plugin (in its `ever` manifest); consumed by `secrets-page.ts` + feature 053 (FR-008). Resolves the design ("secrets are name-only with no metadata").

---

## Entity: ParsedSecretHandle + SecretHandleResolver

The implemented `<source>:<NAME>` parsing.

```ts
interface ParsedSecretHandle {
  readonly source: 'secret' | 'env' | 'at-shorthand'; // secret:→winner, env:→Env, @→legacy
  readonly name: string;            // the bare NAME after stripping the prefix
}
// parseSecretHandle(value): ParsedSecretHandle | null   // null = a plain literal (not a reference)
interface SecretHandleResolver {
  resolve(value: string, scope?: SecretScope): Promise<string | undefined>;
  resolveStatus(value: string, scope?: SecretScope): Promise<SecretResolution>;
}
```

**Validation:** keeps the legacy `@`-shorthand (`@db-url` → `{ at-shorthand, db-url }`); a literal returns
`null` (FR-006). **Relationships:** threaded into `0 env` + `0 secret`; routes each source to winner / env
/ default.

---

## Entity: SecretsOps (the `0 secret` verb delegate)

The management face of the resolved backend, additive to `EnvOps`.

```ts
interface SecretsOps {
  ls(scope?: SecretScope): Promise<readonly SecretMeta[]>;  // names + metadata only
  set(name: string, value: string, scope?: SecretScope): Promise<void>;
  rm(name: string, scope?: SecretScope): Promise<void>;
  get(name: string, scope?: SecretScope): Promise<SecretResolution>; // write-only backend → 'write-only'
}
```

**Validation:** every method routes through the resolved `SecretsProviderRef` winner; an unsupported
capability fails with a clear typed message, never a fake value (FR-007). **Relationships:** mirrors
`EnvOps` (`apps/cli/src/ops/contracts.ts`).

---

## Entity: Backend descriptors (the three reference plugins)

Each `provider-secrets-*` plugin's static descriptor (readable from its `ever` manifest, §73.2).

```ts
interface SecretsBackendDescriptor {
  readonly selectionId: string;             // the `secrets.provider:` value (ever | github | doppler)
  readonly providesToken: 'ever.secrets';
  readonly accessTokenName: string | null;  // its OWN needs.secrets token; null for the creds-free default
  readonly capabilities: {
    readonly canGet: boolean;               // false for github (write-only)
    readonly canList: boolean;
    readonly canSet: boolean;
    readonly canDelete: boolean;
    readonly scopes: ReadonlyArray<'project' | 'environment' | 'repo' | 'org'>;
  };
}
// ever:    selectionId 'ever',    accessTokenName 'EVER_SECRETS_KEY', canGet true  (OSS default, full CRUD, CREDS-FREE: auto-generates+persists its key when absent — FR-021)
// github:  selectionId 'github',  accessTokenName 'GITHUB_TOKEN',     canGet false (write-only)
// doppler: selectionId 'doppler', accessTokenName 'DOPPLER_TOKEN',    canGet true  (full CRUD)
```

**Validation:** every backend `provides: ['ever.secrets']`; the default is OSS + canGet true + CREDS-FREE
(its `EVER_SECRETS_KEY` is auto-generated+persisted when absent, so it works with zero env — FR-021); github
is write-only (FR-003, FR-010, NFR-001). **Relationships:** competes for the one `SecretsProviderRef` winner;
the access token bootstraps via `EnvSecretsProvider` only (FR-011).

---

## Entity: Ever Zero Secrets DashboardPage (the 048 contribution)

The "Ever Zero Secrets" page is NOT a standalone IR builder — it is a feature 048 `DashboardPage`, CONTRIBUTED
through 048's `UiSurfacePoint` and resolving its backend through 048's `PageContext.resolve` /
`PageDataResolver` seam. The shapes below are referenced from 048 (this feature invents no node kind and no
page-registry type); only the page VALUE is new.

```ts
// Referenced from feature 048 (NOT redefined here) — DashboardPage, PageContext, UiSurfaceContribution,
// UiSurfacePoint, and the node kinds nav|table|key-value|log-stream|metric + base kinds.
import type { DashboardPage, PageContext, UiSurfaceContribution } from '@ever-zero/plugin-ui';
import { UiSurfacePoint } from '@ever-zero/plugin'; // definePoint<UiSurfaceContribution>('ever.ui-surface')

const secretsPage: DashboardPage = {
  id: 'ever-secrets',
  route: '/secrets',
  title: 'Ever Zero Secrets',
  tier: 'cached',                                   // deterministic from SecretMeta/SecretDescriptor (048 FR-008)
  nav: { group: 'Project', label: 'Ever Zero Secrets' }, // routed + nav-shown by 0 ui (048 FR-005/010/033)
  project(ctx: PageContext) {
    const backend = ctx.resolve(SecretsProviderRef); // 048 PageDataResolver — ITS provider, not ctx.data
    // backend with list → render real masked SecretMeta[] (a masked `key-value` row + a `table`);
    // backend without list, or ctx.resolve → undefined (unbound/ungranted) → table.emptyText empty state.
    // Uses ONLY 048-added (nav/table/key-value) + base kinds; never prints a value (048 FR-014).
  },
};

// Contributed in @ever-zero/plugin-ui register(reg), AFTER the built-ins (048 FR-003/004/006):
//   reg.add(UiSurfacePoint, { plugin: '@ever-zero/plugin-ui', pages: [secretsPage] } satisfies UiSurfaceContribution);
```

**Validation:** the page MUST be registered into 048's `DashboardPageRegistry` AFTER the built-ins, so
`0 ui` ROUTES it and `GET /_ever/api/v1/pages` lists it with its `plugin` attribution (FR-019; 048 FR-024).
It MUST resolve its backend via `ctx.resolve(SecretsProviderRef)` — NOT assume `ctx.data` carries secrets
metadata — and degrade to the `table.emptyText` HONEST EMPTY STATE ("no secrets backend configured — select
a provider") when the winner lacks `list` or the ref is unbound/ungranted, never a hard "not provisioned"
error (FR-020; 048 FR-032). Creds-free, the `ever` default IS `list`-capable, so the page shows real masked
data (FR-021). **Relationships:** consumes `SecretMeta`/`SecretDescriptor`; reuses 048's `DashboardPage` /
`UiSurfacePoint` / `PageContext` / node kinds verbatim; consumed further by feature 053.

---

## Relationship summary

```
ever.yml `secrets.provider: <id>` ──selects──▶ SecretsProviderRef (one winner)
                                                     │ resolved at boot: winner > opts > EnvSecretsProvider
                                                     ▼
                                        SecretsProvider (widened)
                                          ├─ get? (optional — write-only backend omits it)
                                          ├─ has? / list? / set? / delete?  (scope-aware)
                                          └─ gated by ScopedSecrets / GrantEnforcer (needs.secrets names)
        ever.yml `env:` handles ──parseSecretHandle──▶ SecretHandleResolver
              secret:NAME ─▶ winner   env:NAME ─▶ EnvSecretsProvider   @name ─▶ default/selected
        0 env  ─uses─▶ resolved provider (threaded into EverYmlEnvOps)
        0 secret ─delegates─▶ SecretsOps ─▶ resolved provider
        plugin SecretDescriptor[] ─▶ "Ever Zero Secrets" DashboardPage (masked key-value; never a value)
        "Ever Zero Secrets" DashboardPage ─contributed via 048 UiSurfacePoint─▶ DashboardPageRegistry (after built-ins, nav{Project,Ever Zero Secrets})
                                       └─ project(ctx) ─ctx.resolve(SecretsProviderRef) [048 PageDataResolver]─▶ winner
                                              list-capable → real masked SecretMeta[]   |   no list / unbound → table.emptyText honest empty state
```

## Cross-cutting invariants

- **Secrets by name, never values.** No value in `ever.yml`/`SecretMeta`/`SecretDescriptor`/logs/UI
  (Principle 9, NFR-002).
- **Additive-only.** Every pre-051 `get`/`has`-only `SecretsProvider` impl stays valid; `SecretResolution`/
  `SecretHandle`/`ScopedSecrets` are reused, not replaced (Principle 8, FR-012).
- **One winner, resolved once.** Exactly one plugin wins `SecretsProviderRef`; resolution is winner > opts
  > Env at boot; the request path never re-resolves (FR-002, NFR-007).
- **Default preserved.** No selection + no `opts` → `EnvSecretsProvider`; today's behavior unchanged (FR-001).
- **Write-only asymmetry is first-class.** `get?` optional + a `write-only` state; GitHub (write-only) and
  Doppler (CRUD) are both valid (FR-003, NFR-001).
- **OSS default + creds-free.** `provider-secrets-ever` is fully OSS AND creds-free — it auto-generates+persists
  its own sealing key when `EVER_SECRETS_KEY` is absent, so it works with zero env; GitHub/Doppler opt-in
  (FR-010, FR-021, NFR-006).
- **Page contributed, not just built.** The "Ever Zero Secrets" page reaches users only by being contributed
  through 048's `UiSurfacePoint` into the registry after the built-ins (nav-shown, `/pages`-listed); it
  resolves ITS backend via 048's `PageContext.resolve` and degrades to the `table.emptyText` honest empty
  state — never a hard "not provisioned" error — when the winner cannot `list` (FR-019, FR-020).
- **Bootstrap by name only.** A backend's own access token resolves via `EnvSecretsProvider` only — no
  chaining (FR-011).
