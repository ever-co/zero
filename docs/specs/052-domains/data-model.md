# Data Model — Domains: add existing domains, verify ownership, attach to projects

**Feature**: `052-domains` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities here are (a) the new `@ever-zero/core` capability contract (`DomainsProvider`, `Domain`, the
challenge/status shapes, the `DnsResolver` seam), (b) the ADDITIVE widening of the project registry
`deploy` block (+ the BINDING `attachedDomainsOf` union), and (c) the ever-048 dashboard surface this
feature CONTRIBUTES through — the Domains `DashboardPage` (registered via the `UiSurfacePoint`,
resolving its provider via `PageContext.resolve` / `PageDataResolver`) and the creds-free DEFAULT
`DomainsProvider` bound as `provides[DomainsProviderRef]`. The authoritative validators/types live in
`./contracts/` (`domain.ts`, `domains-provider.ts`, `registry-domains.ts`); the TS below describes the
shapes. This feature is **Built on framework spec 048-ui-surface-contributions** — it adds none of the
048 spine (the page registry, the `UiSurfacePoint`, the `PageDataResolver` seam, the node kinds), it
CONSUMES it.

> Core invariant: a domain NAME and its verification STATUS are **metadata/pointers, not project
> content** — constitutionally persistable (registry-not-vault forbids *content*, not address rows;
>  / `schema.prisma:230`). The verified NAME lands in the registry as
> declarative YAML (Principle 1); the challenge token NEVER does (it is a public proof artifact, not a
> credential, but it is not a fact about the project). A `verified` status MUST be backed by a real DNS
> match — never fabricated (Principle 5, the deploy honesty rule).

Grounding: design §32/§37 (provider tokens), §45/§67 (registry-not-vault), §62 (the deploy/domains
verb surface). Constitution Principles 1, 5, 8, 9, 10.

---

## The capability seam (where it lives)

```
packages/core/src/domains/        # NEW module (mirrors src/deploy/) — vendor-free contract
  domain.ts                       # Domain + DomainVerificationChallenge + method/status unions
  domains-provider.ts             # DomainsProvider + DomainsProviderOptions + DomainOperationError
  dns-resolver.ts                 # DnsResolver seam + the node:dns/promises default factory
packages/plugin/src/tokens.ts     # DomainsProviderRef = defineToken<DomainsProvider>('ever.domains')
```

The `Domain`'s full runtime state (challenge + status) is held by the resolved `DomainsProvider`
impl (in-memory locally; the platform DB in the sibling spec). The ONLY thing that lands in the
user-owned registry is the verified NAME, under `deploy.domains` (the facts boundary).

---

## Entity: DomainVerificationMethod + DomainVerificationStatus

```ts
// How ownership is proven (a record the user publishes to THEIR OWN DNS):
type DomainVerificationMethod = 'dns-txt' | 'dns-cname';

// The ownership lifecycle — distinct from any deployment-lifecycle status (NFR-010):
type DomainVerificationStatus = 'pending' | 'verifying' | 'verified' | 'failed';
//   pending ──verify()──▶ verifying ──(real DNS match)──▶ verified
//                                   └────(no match)──────▶ failed ──verify()──▶ verifying …
```

**Validation:** `verified` IFF a real `DnsResolver` match occurred (FR-006, NFR-002). The status set
is exactly these four; no `queued|building|ready|error|canceled` (that is deployment lifecycle, owned
elsewhere — NFR-010). Default method when `add` omits one is `dns-txt` (FR-002).

---

## Entity: DomainVerificationChallenge

The DNS record the user must publish; surfaced verbatim in the UI (the ever-048 `key-value`,
masked-capable kind) and `0 domains add`.

```ts
interface DomainVerificationChallenge {
  method: DomainVerificationMethod;
  recordName: string;   // e.g. "_ever-challenge.example.com" (TXT) or "example.com" (CNAME)
  recordValue: string;  // the unguessable TXT token (≥128 bits), or the CNAME target host
}
```

**Validation:** `recordValue` for `dns-txt` MUST carry ≥128 bits of entropy (unguessable). The token
is a PUBLIC proof artifact (it proves nothing without control of the zone) — it is NOT a credential
(Principle 9). **Relationships:** issued by `DomainsProvider.add`; compared against `DnsResolver`
output by `verify`. Grounded: the design (the proposed challenge shape verbatim).

---

## Entity: Domain

The canonical entity this feature introduces (there is none today).

```ts
interface Domain {
  id: string;                                  // stable; survives re-verification (distinct from name)
  name: string;                                // FQDN, NORMALIZED lowercase + punycode; unique per scope
  status: DomainVerificationStatus;
  challenge: DomainVerificationChallenge;      // method + record to publish
  verifiedAt?: string;                         // ISO-8601; set IFF status === 'verified'
  attachedProjectIds: ReadonlyArray<string>;   // many projects per domain (fan-out); empty until verified
  createdAt: string;                           // ISO-8601
  updatedAt: string;                           // ISO-8601
  // [NEEDS CLARIFICATION — FR-001/FR-011/FR-015: WORKSPACE-owned (unique per workspace) vs PROJECT-owned.
  //  Shipped default: WORKSPACE-owned; a `workspaceId` is carried by the impl/platform row
  //  ("mirrors Project.workspaceId") but is impl detail, not in the core entity.]
}
```

**Validation:**
- `name` is always normalized (lowercase, IDN→punycode); two inputs that normalize equal are ONE
  domain (FR-001). Wildcards/IP literals/malformed names are rejected with `invalid-name` (FR-016).
  *(Shipped default: wildcards rejected — clarification, routed to Governance.)*
- `status === 'verified'` IFF `verifiedAt` is set (no half-states).
- `attachedProjectIds` is non-empty ONLY when `verified` (attach gated on verification, FR-004).
- No member ever carries a credential/secret (Principle 9).

**Relationships:** `Domain.attachedProjectIds` → the workspace's `ProjectRegistryEntry`s; the mirror
of each verified name lands in that project's `deploy.domains` (below).
"Domain entity (proposed shape)"; §67 registry-not-vault.

---

## Entity: DomainsProvider (the capability contract)

Selected by `DomainsProviderRef` (token `ever.domains`). See `./contracts/domains-provider.ts`.

```ts
interface DomainsProvider {
  add(name: string, opts?: { method?: DomainVerificationMethod }): Promise<Domain>; // EXISTING only; no purchase
  list(): Promise<ReadonlyArray<Domain>>;
  verify(name: string): Promise<Domain>;                                            // re-check DNS; never fabricate
  attach(name: string, projectIds: ReadonlyArray<string>): Promise<Domain>;         // verified-only; metadata write
  detach(name: string, projectIds: ReadonlyArray<string>): Promise<Domain>;
  remove(name: string): Promise<void>;
  // NO register / purchase / transfer — add-existing-only by construction (FR-017).
}
```

**Validation:** `add` idempotent on the normalized name (FR-003); `verify` idempotent/pollable, flips
to `verified` only on a real match (FR-006); `attach` rejects `not-verified` (FR-004) and fans out to
many projects (FR-011); `attach`/`detach` are metadata-only — no edge/router write (out of scope).
Exactly one provider resolves per scope via `DomainsProviderRef`, once at boot (FR-015). Grounded:
The design "DomainsProvider interface".

### The creds-free DEFAULT DomainsProvider (FR-018)

The OSS local default — an in-memory `Domain` store implementing `DomainsProvider` over the
`nodeDnsResolver()` default `DnsResolver` — bound as `provides[DomainsProviderRef]` from
`@ever-zero/plugin-ui`'s `register(reg)`. It exists so a single project's `add`/`verify`/`attach` and the
Domains page work with ZERO cloud credentials.

```ts
// packages/plugins/ui/src/surface/default-domains-provider.ts
export function createDefaultDomainsProvider(opts?: DomainsProviderOptions): DomainsProvider;
//   - in-memory Domain[] store (full state held by the impl; only verified NAMES land in the registry)
//   - verify() stays gated on a real nodeDnsResolver() match — creds-free is NOT fabricated (FR-006, NFR-002)
//   - list() returns the real pool; add/attach work for a single project with no env
```

**Validation:** the default is bound by default and is `list`-capable, so the page renders a real pool
or the honest empty state (`table.emptyText`) — NEVER a hard "not provisioned" error. The typed
not-provisioned path (FR-009) is reserved ONLY for an EXPLICITLY-configured-but-missing LIVE provider
(a `domains.provider:` selection that did not resolve). Grounded: the cross-cutting creds-free-default
rule; spec FR-018.

---

## Entity: DnsResolver (the verification seam)

```ts
interface DnsResolver {
  resolveTxt(name: string): Promise<ReadonlyArray<string>>;  // TXT records; empty for NXDOMAIN/none
  resolveCname(name: string): Promise<string | null>;        // CNAME target, or null
}
// default: a node:dns/promises binding; tests inject a programmable fake.
```

**Validation:** the resolver REPORTS DNS only — it makes no verification decision and fabricates
nothing (FR-006, NFR-006). A resolver FAULT (network/SERVFAIL) MUST be surfaced distinctly from a
clean no-record (NXDOMAIN/empty) so a fault is not reported as a successful `failed` (FR-014).
**Relationships:** injected into the `DomainsProvider`; the provider's `verify` compares the issued
`challenge` against the resolver's output. Grounded: the design "Verification DNS seam";
the `*_DEPLOY_URL_ENV` creds-free-core pattern.

---

## Entity: ProjectDeployBlock (WIDENED, additive)

The project registry `deploy` block — widened from `{ target?; domain? }` to ALSO carry `domains?`.

```ts
// projects/<name>.yml — deploy block (additive widening; legacy `domain?` NOT removed):
interface ProjectDeployBlock {
  target?: string;                    // unchanged — a DeployTarget token
  domain?: string;                    // LEGACY single attached domain (unchanged, honored — FR-012/NFR-004)
  domains?: ReadonlyArray<string>;    // NEW — verified domain NAMES attached to this project (FR-008)
}
```

```yaml
# projects/acme-careers.yml (example, after attach)
name: acme-careers
dataRepo: { host: github, owner: acme, repo: careers }
setup: { seededFrom: import }
deploy:
  target: kubernetes
  domains:                            # verified names only — never the challenge/status/token
    - careers.acme.com
```

**Validation:** the validator's `deploy` allow-list goes from `['target','domain']`
(registry-schema.ts:280) to `['target','domain','domains']`, still strict-rejecting any other key
(registry-not-vault — a `content`/secret key is rejected). `domains` is a unique `string[]` of
normalized FQDNs; names only — no status/challenge/token field appears in the registry (FR-008,
NFR-001). **Relationships:** the de-duplicated union of (legacy `domain` ∪ `domains`) is the project's
attached set, computed by the BINDING `attachedDomainsOf(deploy)` helper (FR-021) — this union is
NORMATIVE, not a clarification: a legacy single-domain entry is always counted and never lost, and a
test asserts it survives. Only the WRITER policy (whether to migrate-and-drop the legacy `domain` on
next write) stays open *(shipped default: keep both, migrate opportunistically — clarification, routed
to Governance; the union itself is settled)*. Coordinate with platform 032's read-merge, which MUST
likewise preserve a pre-existing `deploy.domain`. Grounded: the design; real
`model.ts:76` + `registry-schema.ts:280`.

---

## Entity: DomainsOpsExtension (the additive CLI widening)

The status-bearing widening of the existing CLI ops surface — backs the existing verbs without
narrowing them.

```ts
// ADDITIVE over apps/cli/src/ops/contracts.ts `DeployTargetOps` (which keeps `domains() → string[]`):
interface DomainsOpsExtension {
  // 'ls'|'add'|'rm' back the legacy verbs; 'verify'|'attach'|'detach' are the additive verbs.
  // Each action routes 1:1 to the matching DomainsProvider method (list/add/remove/verify/attach/detach).
  domains(
    action: 'ls' | 'add' | 'rm' | 'verify' | 'attach' | 'detach',
    domain?: string,
  ): Promise<ReadonlyArray<Domain>>;
}
```

**Validation:** the existing `DeployTargetOps.domains(...) → readonly string[]` signature stays
callable (NFR-004); the richer `Domain[]` return is the additive widening. The creds-free DEFAULT
`DomainsProvider` (FR-018) is bound by default, so the verbs work with ZERO credentials; the existing
`DeployTargetNotProvisionedError` path is reserved ONLY for an EXPLICITLY-configured-but-missing LIVE
provider (a `domains.provider:` selection that did not resolve), never the default (FR-009, FR-018,
NFR-006). Grounded: real `contracts.ts:90-94`, `commands/domains.ts`; the design "back
them, don't re-add".

---

## Entity: Domains DashboardPage + UiSurfaceContribution (the ever-048 surface)

The control surface — CONTRIBUTED through the ever-048 `UiSurfacePoint`
(`definePoint<UiSurfaceContribution>('ever.ui-surface')`) from `@ever-zero/plugin-ui`'s `register(reg)`,
registered into 048's `DashboardPageRegistry` AFTER the built-ins. It is a real routed/navigable page,
NOT a bare `render-domains` IR builder.

```ts
// packages/plugins/ui/src/surface/domains-page.ts (reuses ever-048's DashboardPage / PageContext)
const domainsPage: DashboardPage = {
  id: 'domains',
  route: '/domains',                      // + a pattern route { pattern: /^\/domains\/(.+)$/ } for /domains/<name>
  title: 'Domains',
  tier: 'cached',                          // deterministic from the resolved Domain[] (048 FR-008)
  nav: { group: 'Project', label: 'Domains' },  // so serve.ts composes the nav chrome (048 FR-033) → 0 ui SEES it
  project(ctx) {
    const provider = ctx.resolve(DomainsProviderRef);   // 048 PageContext.resolve / PageDataResolver seam — page resolves ITS provider, NOT ctx.data
    // unbound/ungranted ref → renderDomains([]) → table.emptyText honest empty state (048 FR-032)
    return renderDomains(provider /* Domain[] pool */, ctx);
  },
};
const contribution: UiSurfaceContribution = { plugin: '@ever-zero/plugin-ui', pages: [domainsPage] };
// in register(reg): reg.get(UiSurfacePoint).add(contribution);  // after built-ins
```

**Validation:** the page MUST be CONTRIBUTED via the `UiSurfacePoint` (NOT a `serve.ts` router edit),
carry `nav` metadata so `0 ui` routes/sees it, and be listed by `GET /_ever/api/v1/pages` with its
`plugin` attribution (FR-019; 048 FR-024/FR-033). It MUST resolve its provider through
`ctx.resolve(DomainsProviderRef)` / the `PageDataResolver` seam — `ctx.data` carries the workspace
model, NOT the domain pool (FR-020; 048 FR-032). It MUST render through EXISTING ever-048 kinds ONLY —
a `table` (with `emptyText`) whose status cell is the pre-existing `status-badge` kind
(`{ status; label }`, closed enum), the DNS record in a `key-value` (masked-capable) detail — adding
or redefining NO node kind (FR-022). No `<iframe>` (Principle 6). Grounded: spec FR-010/FR-019/FR-020/
FR-022; ever-048 spec FR-003/FR-012/FR-032/FR-033.

---

## Relationship summary

```
@ever-zero/plugin-ui register(reg):
  provides[DomainsProviderRef] = createDefaultDomainsProvider()   (creds-free DEFAULT — FR-018)
  reg.get(UiSurfacePoint).add({ plugin, pages:[domainsPage] })    (CONTRIBUTE the page — FR-019, after built-ins)

DomainsProviderRef (token "ever.domains") ──resolves──▶ DomainsProvider  (one per scope, once at boot)
                                                              │ injects
                                                              └──▶ DnsResolver (resolveTxt / resolveCname; nodeDnsResolver default)
DomainsProvider.add/verify ──issues/checks──▶ Domain { name, status, challenge, attachedProjectIds }
        │ attach (verified only, metadata write)
        └──▶ ProjectRegistryEntry.deploy.domains[]  (verified NAME — a reviewable Git diff)
                  ⋃ legacy deploy.domain?  (BINDING union via attachedDomainsOf, never lost — FR-012/FR-021)

domainsPage.project(ctx) ──ctx.resolve(DomainsProviderRef)──▶ DomainsProvider  (048 PageDataResolver seam, NOT ctx.data)
        └──▶ renderDomains(Domain[]) ──▶ table(emptyText) + status-badge{status;label} cell + key-value (DNS record)
                  (unbound ref → table.emptyText honest empty state — 048 FR-032)

OUT OF SCOPE:  Domain.attachedProjectIds ──(later, routing leg)──▶ k8s Ingress + CF zone  (deploy targets)
```

## Cross-cutting invariants

- **Add-existing-only.** The `DomainsProvider` exposes no register/purchase/transfer — structural, not
  just documented (FR-017).
- **Never fabricate `verified`.** `verified` requires a real `DnsResolver` match; a fault is distinct
  from a no-record (FR-006, FR-014, NFR-002, NFR-006).
- **Normalize before compare.** One normalized FQDN = one `Domain` (FR-001).
- **Attach is verified-gated + metadata-only.** No edge/router/zone write under attach (out of scope);
  the only side effect is the attachment + the reviewable `deploy.domains` Git diff (FR-004, FR-008,
  NFR-007).
- **Registry holds NAMES only.** No status/challenge/token in any registry file; secrets by name
  (Principle 9, NFR-001/NFR-005).
- **Additive over the legacy field + verbs.** `deploy.domain?: string`, the `0 domains`/`0 alias`
  verbs, and the `DeployTargetOps.domains` signature all stay valid (NFR-004).
- **Legacy union is BINDING.** `attachedDomainsOf(deploy) = deploy.domain ∪ deploy.domains`
  (de-duplicated) is normative (FR-021) — a legacy single-domain entry always counts and never drops;
  only the WRITER migrate-and-drop policy is a clarification.
- **Creds-free DEFAULT, honest not-provisioned.** A creds-free in-memory DEFAULT `DomainsProvider` is
  bound as `provides[DomainsProviderRef]` (FR-018); `verify` stays gated on a real DNS match; the
  not-provisioned path is reserved for an explicitly-configured-but-missing LIVE provider only.
- **Page is CONTRIBUTED + resolves its own provider.** The Domains `DashboardPage` is contributed via
  the ever-048 `UiSurfacePoint` with `nav` metadata (so `0 ui` routes/sees it and `…/pages` lists it,
  FR-019) and resolves its provider through `ctx.resolve(DomainsProviderRef)` / the `PageDataResolver`
  seam (not `ctx.data`), degrading to `table.emptyText` on an unbound ref (FR-020).
- **Existing node kinds only.** The page reuses the ever-048 `table` + the pre-existing `status-badge`
  (`{ status; label }`) cell + `key-value` kinds; it invents/redefines no kind (FR-022).
- **Verification status ≠ deployment status.** `{pending|verifying|verified|failed}` never overlaps a
  deployment lifecycle (NFR-010).
- **One provider per scope.** Resolved via `DomainsProviderRef`, once at boot (FR-015, Principle 8/9).
