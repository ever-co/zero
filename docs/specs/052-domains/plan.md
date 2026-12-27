# Implementation Plan: Domains — add existing domains, verify ownership, attach to projects

**Spec**: ./spec.md · **Repo**: ever

> Scope: a new, swappable **Domains** capability — a `DomainsProvider` (selected by
> `DomainsProviderRef`, token `ever.domains`) that lets a user ADD an EXISTING domain, prove
> ownership via a DNS challenge (TXT/CNAME) behind an injectable `DnsResolver`, and ATTACH a
> verified domain to one or more projects (metadata write only). It BACKS the existing
> `0 domains`/`0 alias` verbs (`apps/cli/src/commands/domains.ts`, `alias.ts`) rather than re-adding
> them, and ADDITIVELY widens the project registry `deploy` block from `domain?: string` to also
> accept `domains?: string[]`. OUT of scope: the edge-attach/routing leg (k8s Ingress + Cloudflare
> zone writes — owned by the deploy targets), domain registration/purchase, the platform DB
> persistence + server-action (a sibling platform spec consumes this contract), and the Deployments
> page. Everything traces to the design doc (§32/§37/§45/§62/§67) and the design; nothing is invented. Genuine gaps are marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pure ESM** | CLAUDE.md / Constitution Principle 12: one complete TS runtime; every package is ESM with explicit `.js` imports. |
| Capability seam | **New `DomainsProvider` + `DomainsProviderRef` (token `ever.domains`)** in `@ever-zero/core` (new `packages/core/src/domains/`) | the missing analogue of `DeployTargetRef`/`DeployTarget` (`packages/core/src/deploy/deploy-target.ts`). Kept ORTHOGONAL to `DeployTarget` (host-packaging) — the codebase already separates ship (`DeployTarget`) from ops (`DeployTargetOps`); §32/§37 (provider tokens, one wins per scope, resolved once at boot). Constitution Principle 8. |
| Provider token wiring | **`defineToken<DomainsProvider>('ever.domains')`** in `@ever-zero/plugin` (`packages/plugin/src/tokens.ts`), mirroring `DeployTargetRef = defineToken<DeployTarget>('ever.deploy')` | `DeployTargetRef` is defined there with id `ever.deploy`. The new ref follows the exact pattern; refs end in `Ref` (CLAUDE.md naming). |
| DNS lookup | **An injectable `DnsResolver` seam (`resolveTxt`/`resolveCname`); default `node:dns/promises`, fake in tests** | creds-free core + env-gated edge — mirrors the `*_DEPLOY_URL_ENV` gating pattern every deploy target uses. Lets verify be exercised offline (CLAUDE.md "tests must never require live credentials"). |
| Verification logic | **Pure compare of the issued challenge vs the resolver's records; never fabricate** | Constitution Principle 5 + the deploy "honesty rule" (NFR-006): a target never fabricates a URL — here a provider never fabricates `verified`. |
| Registry shape change | **Widen `deploy` block ADDITIVELY: keep `domain?: string`, add `domains?: string[]`** in `packages/plugins/ui/src/workspace/model.ts` + `registry-schema.ts` | The design: today `deploy?: { target?; domain? }` (model.ts:76) validated by `parseOptionalStringObject(input['deploy'], ['target','domain'], …)` (registry-schema.ts:280). Improve-never-remove (CLAUDE.md). |
| CLI verb backing | **BACK the existing `0 domains`/`0 alias` verbs via `DomainsProviderRef` (or a real `DeployTargetOps` adapter widening `domains()` → `Domain[]`)** | The design: "back them, don't re-add": the verb/command/test scaffolding (`commands/domains.ts`, `alias.ts`, `ops/contracts.ts:90-94`, `ops/deploy-ops.ts:210-218`) already exists and is tested for the not-provisioned path; we provide the impl. |
| Dashboard page (contributed) | **A Domains `DashboardPage` CONTRIBUTED through the ever-048 `UiSurfacePoint`** (`definePoint<UiSurfaceContribution>('ever.ui-surface')`) from `@ever-zero/plugin-ui`'s `register(reg)` — `{ id:'domains', route:'/domains' (+ pattern /domains/<name>), tier:'cached', nav:{ group:'Project', label:'Domains' }, project(ctx)→renderDomains(...) }`, registered AFTER the built-ins | spec FR-010/FR-019; the page must ROUTE under `0 ui` and be listed by `GET /_ever/api/v1/pages` (048 FR-024/FR-033), not be a bare `render-domains` projection. ever-019 render path; no UI code in any data repo (Principle 1). |
| Page provider resolution | **The page resolves ITS provider through 048's `PageContext.resolve(DomainsProviderRef)` / `PageDataResolver` seam** (a page resolves its own provider, not `ctx.data`); degrade to `table.emptyText` on an unbound ref | spec FR-020; 048 FR-032 — `ctx.data` carries the workspace model, NOT the domain pool; the page must reach its own provider data and show an honest empty state, never a hard "not provisioned" error. |
| Default (creds-free) provider | **A creds-free DEFAULT `DomainsProvider` — an in-memory `Domain` store over `nodeDnsResolver()` — bound as `provides[DomainsProviderRef]` from `@ever-zero/plugin-ui`** | spec FR-018; the cross-cutting "creds-free default" rule — with no cloud credentials a single project's `add`/`verify`/`attach` and the page work; the not-provisioned path is reserved for an explicitly-configured-but-missing LIVE provider. `verify` still gated on a real DNS match (creds-free ≠ fabricated). |
| Node kinds | **REUSE the existing ever-048 kit kinds ONLY** — a `table` (with `emptyText`) whose status cell is the pre-existing `status-badge` kind (`{ status; label }`, closed enum), the DNS record in the 048 `key-value` (masked-capable) kind, a tone label via the existing `badge` kind | spec FR-022; do NOT invent or redefine a node kind — the real `status-badge` is `{ status; label }`, and DNS-record detail goes through `key-value`, not a bespoke `detail-list` redefinition. |
| Config format | **Declarative YAML** — selection `domains.provider:` (token) in `ever.yml`; the verified names in `projects/<name>.yml` `deploy.domains:` | Constitution Principle 1; mirrors how `deploy.target:` selects a `DeployTarget`. |
| Validators | **Extend the hand-rolled `ParseResult` registry validators** (`registry-schema.ts`) to accept `domains` in the `deploy` allow-list, strict-rejecting other keys | registry-not-vault is enforced by the strict allow-list (registry-schema.ts:264); widening the `deploy` keys to `['target','domain','domains']` is the additive change. |
| Testing | **Vitest** — contract tests over `DomainsProvider`/`DnsResolver` with a fake resolver; schema tests over the widened `deploy` block; verb-backing tests | CLAUDE.md: vitest everywhere, creds-free. The fake `DnsResolver` is what keeps verify tests offline. |
| Persistence (framework) | **None of its own beyond the registry** — the verified NAME lands in `projects/<name>.yml`; the `Domain` row's full state (challenge/status) is held by the provider impl (in-memory locally; platform DB in the sibling spec) | The design: a domain name+status is metadata, constitutionally persistable; the framework contract leaves the durable store to the impl. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (the new `domains/` module: `DomainsProvider`, `Domain`, `DomainVerificationChallenge`, `DnsResolver`) — the core-owned, vendor-free contract every impl lines up against (mirrors `core/src/deploy/deploy-target.ts`). Principle 8.
- `@ever-zero/plugin` (`defineToken<DomainsProvider>('ever.domains')` → `DomainsProviderRef`) — the token wiring, mirroring `DeployTargetRef`.
- `@ever-zero/plugin-ui` (`workspace/model.ts` + `registry-schema.ts` + `render/render-domains.ts` + `plugin.ts`) — the additive registry widening (`deploy.domains?: string[]`) and the `attachedDomainsOf` union helper; the Domains page projection (ever-048 kit, existing kinds only); the `register(reg)` that contributes the `UiSurfaceContribution` via the 048 `UiSurfacePoint` AND binds the creds-free DEFAULT `DomainsProvider` as `provides[DomainsProviderRef]`.
- **Framework spec 048-ui-surface-contributions** (the spine) — this feature is BUILT ON it: the `DashboardPage` registry, the `UiSurfacePoint` (`definePoint<UiSurfaceContribution>('ever.ui-surface')`), the `PageContext.resolve` / `PageDataResolver` provider-resolution seam, and the `nav` / `table` / `key-value` / `status-badge` node kinds the page contributes through and reuses. 048 owns the spine; 052 consumes it.
- `apps/cli` (`commands/domains.ts`, `alias.ts`, `ops/deploy-ops.ts`, `ops/contracts.ts`) — the existing verb surface this capability BACKS (not re-adds).
- `node:dns/promises` — the DEFAULT `DnsResolver` binding only; reached behind the seam, never imported into the pure verification logic.

**The Domains capability deliberately does NOT depend on:** any registrar/DNS-hosting API or credential, the Cloudflare zone-write API (`deploy-cloudflare/zone-analytics.ts` is read-only analytics and stays so), the k8s Ingress writer (`deploy-kubernetes`), the platform DB / Prisma, Postgres, or any deployment-lifecycle status — those are the out-of-scope routing/persistence legs. It imports no host competitor SDK.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | NFR-001/FR-008: only the verified domain NAME lands in the registry (`deploy.domains`), declarative YAML — never the challenge token, never UI code. The Domains page renders from data through the kit; no UI code in any data/workspace repo. A domain name+status is metadata/pointer, not content. |
| 2 | Agent is the request handler | **PASS** (scoped) | The Domains page is a `DashboardPage` CONTRIBUTED through the ever-048 `UiSurfacePoint` (FR-019), projected from data by the same render path as any dashboard view (ever-019) and resolving its provider via the 048 `PageContext.resolve` / `PageDataResolver` seam (FR-020); no build-time codegen, no `serve.ts` edit. The verify/attach operations are ops, not request rendering — they sit on the CLI/console ops path. |
| 3 | Probabilistic planning, deterministic output | **NA** | No model output here — domain verification and attachment are deterministic, grounded operations. The page projection inherits the deterministic kit path. |
| 4 | Cache-first: inference is the exception | **NA** | No inference on this path. `verify` is a deterministic DNS check; `list` is a cheap read. |
| 5 | No hallucinated facts — everything grounded | **PASS** | NFR-002/NFR-006/FR-006: `verified` REQUIRES a real `DnsResolver` match; the provider never fabricates ownership; `add` never invents a registration. The honesty rule is realized verbatim. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** (scoped) | The Domains page is inert HTML via the kit (ever-019); no iframe. No generated client code on this path. |
| 7 | One source, every audience — bi-modal | **PASS** | The domains data projects bi-modally (UI table for humans; `0 domains ls --json` / agent JSON for agents) from one definition — the existing `0 domains` verb already emits machine-readable output (`commands/domains.ts` `this.ok({...domains})`). |
| 8 | Everything swappable except the fixed substrate | **PASS** | NFR-003: `DomainsProvider` (behind `DomainsProviderRef`) and `DnsResolver` are both swappable interfaces; the capability is orthogonal to `DeployTarget`. A creds-free in-memory DEFAULT provider is bound as `provides[DomainsProviderRef]` (FR-018) so the OSS default works with no credentials and a LIVE backend swaps in without touching callers. No vendor is baked into the core. |
| 9 | Plugins install at runtime, capability-scoped, least privilege; secrets by name | **PASS** | NFR-005: the only host resource needed is DNS lookup, declared under least privilege; no registrar credential; any hosted-resolver token is by-name via a secrets provider, never in `ever.yml`/registry. The provider resolves through the kernel like any plugin; the contributed page runs under the contributing plugin's least-privilege grant and resolves its provider through the 048 `PageDataResolver` (FR-020). |
| 10 | Self-improvement = reviewable, reversible commits | **PASS** (scoped) | NFR-007: attach/detach land as a reviewable, reversible `deploy.domains` Git diff in the user-owned registry — consistent with the principle (though the self-improvement loop itself is out of scope). |
| 11 | Stable, crawlable URLs | **PASS** (scoped) | NFR-009: the Domains page lives behind a stable internal route (`/domains`, `/domains/<name>`), names percent-encoded; it is a local/authenticated tool so public crawl is scoped as in ever-019. |
| 12 | TypeScript first; one spec across languages | **PASS** | The contract ships in the Apache-2.0 TypeScript framework repo; no language fork. |

**Violations / gates:** No principle is violated. The single watched item is Principle 5 / the honesty rule — the implementation MUST keep `verified` strictly gated on a real `DnsResolver` match (FR-006, including the creds-free DEFAULT provider, FR-018) and MUST distinguish a resolver FAULT from a clean no-record (FR-014). Five genuine `[NEEDS CLARIFICATION]` items (ownership scope, fan-out semantics, legacy-field WRITER migrate-and-drop policy, default method, wildcards, verified-downgrade) are open questions routed to Governance, not constitutional conflicts; each has a shipped provisional default behind a seam (see spec.md Clarifications). The legacy-domain UNION is now BINDING (FR-021), not a clarification.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. The core contract is new; the CLI verbs, registry shapes, and dashboard page are ADDITIVE edits to existing files (improve-never-remove).

```
packages/core/                                  # @ever-zero/core — vendor-free seam contracts
  src/domains/                                  # NEW module (mirrors src/deploy/)
    domain.ts                                   # Domain, DomainVerificationChallenge, DomainVerification{Method,Status}
    domains-provider.ts                         # DomainsProvider, DomainsProviderOptions, DomainOperationError
    dns-resolver.ts                             # DnsResolver seam + the node:dns/promises default factory
    index.ts                                    # re-exports the domains contract surface
  test/
    domains-contract.test.ts                    # the DomainsProvider/Domain invariants (I1..I6)

packages/plugin/
  src/tokens.ts                                 # ADD: DomainsProviderRef = defineToken<DomainsProvider>('ever.domains')

packages/plugins/ui/
  src/workspace/model.ts                        # WIDEN: ProjectRegistryEntry.deploy → { target?; domain?; domains? }
  src/workspace/registry-schema.ts              # WIDEN: deploy allow-list ['target','domain'] → ['target','domain','domains']; validate domains[]; ADD attachedDomainsOf union helper (BINDING — FR-021)
  src/render/
    render-domains.ts                           # NEW: project Domain[] into a RenderedView using EXISTING ever-048 kinds ONLY — table(emptyText) + status-badge {status;label} cell + key-value (DNS record); NO invented/redefined kind
  src/surface/
    domains-page.ts                             # NEW: the DomainsPage DashboardPage ('/domains' + pattern '/domains/<name>', tier:'cached', nav:{group:'Project',label:'Domains'}, project(ctx)→ resolve DomainsProviderRef via ctx.resolve then renderDomains); bundled in a UiSurfaceContribution
    default-domains-provider.ts                 # NEW: the creds-free DEFAULT DomainsProvider (in-memory Domain store over nodeDnsResolver()) — bound as provides[DomainsProviderRef] (FR-018)
  src/plugin.ts                                 # EDIT: register(reg) contributes the UiSurfaceContribution via reg.get(UiSurfacePoint).add(...) AND binds provides[DomainsProviderRef] = the default provider; do NOT edit serve.ts's router
  # NOTE: the 'table' | 'status-badge' | 'key-value' | 'nav' node kinds are OWNED by ever-048 (catalog.ts) — 052 REUSES them; it adds NO node kind.
  test/
    registry-domains.test.ts                    # widened deploy block: legacy honored + domains[] accepted + strict reject + attachedDomainsOf union (legacy-only entry survives)
    render-domains.test.ts                      # the Domains page projection (statuses → status-badge {status;label}; DNS record in key-value; emptyText present; reuses existing kinds only)
    domains-page-contribution.test.ts           # NEW: the page is contributed via UiSurfacePoint with nav metadata, registered after built-ins, routes under 0 ui, listed by GET /_ever/api/v1/pages (048 FR-024); creds-free default render + empty-state on unbound ref (FR-018/FR-019/FR-020)

apps/cli/
  src/ops/contracts.ts                          # ADD (additive): DomainsOpsExtension (domains() → Domain[]) alongside DeployTargetOps
  src/ops/deploy-ops.ts                         # route domains/alias through a resolved DomainsProvider when present
  src/commands/domains.ts                        # UNCHANGED surface — now BACKED (no re-add)
  src/commands/alias.ts                          # UNCHANGED surface — now BACKED
  test/
    domains-backed.test.ts                       # 0 domains add/ls/rm backed by a fake DomainsProvider; not-provisioned path intact

# A reference implementation plugin (optional, additive) — the first impl behind DomainsProviderRef:
packages/plugins/domains-dns/                    # NEW (optional): a DNS-challenge DomainsProvider over the DnsResolver
  src/provider.ts  src/normalize.ts  src/verify.ts  package.json  README.md
  # package.json ever: provides: ["ever.domains"]; needs: { net: ["<dns>"] } (least privilege — DNS only)

docs/specs/052-domains/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    domain.ts                                   # the Domain entity + challenge shapes
    domains-provider.ts                          # DomainsProvider + DomainsProviderRef + DnsResolver + DomainsOpsExtension
    registry-domains.ts                          # the additive ProjectDeployBlock widening

# NOT created here (separate repo / separate feature — boundary made explicit):
#   the hosted platform schema  (model Domain + DomainAttachment)  — sibling PLATFORM spec
#   the hosted platform's domain actions — OUT OF SCOPE
#   the edge-attach/routing leg (k8s Ingress + CF zone writes)                          — deploy targets, LATER
#   domain registration/purchase/transfer                                              — OUT OF SCOPE (user's registrar)
```

Notes:
- The contract lives in `@ever-zero/core` (not `apps/cli`) because it is a core capability seam selected by a provider token — exactly where `DeployTarget` lives (`core/src/deploy/`). The CLI `DeployTargetOps` widening is an additive convenience for the existing verbs, not the home of the contract.
- The `domains-dns` plugin is the first impl behind `DomainsProviderRef`; the framework contract works with ANY impl (the fake resolver in tests is one). Listing it makes the runtime-install boundary explicit (Principle 9).

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded in §32/§37/§45/§62/§67):

1. **Where the contract lives** — `@ever-zero/core/src/domains/` (new module) vs overloading `DeployTarget`/`apps/cli`. Decide orthogonal core module + a new token, mirroring `DeployTargetRef`. (Resolves the seam-placement question.)
2. **The `DomainsProvider` surface** — exact add/list/verify/attach/detach/remove signatures and the add-existing-only guarantee (no register/purchase/transfer). (Realizes FR-003/FR-017.)
3. **Verification method + challenge shape** — `dns-txt` vs `dns-cname`, the challenge record name/value, default method, token entropy. (Resolves FR-002.)
4. **The `DnsResolver` seam** — `resolveTxt`/`resolveCname`, the `node:dns/promises` default, the fake-for-tests pattern, and fault-vs-no-record distinction. (Resolves FR-013/FR-014.)
5. **Backing the existing verbs** — widen `DeployTargetOps.domains` return to `Domain[]` vs re-route to `DomainsProviderRef`; keep the existing signature callable (additive). (Resolves FR-009/NFR-004.)
6. **Registry widening + legacy reconciliation** — `deploy.domains?: string[]` additive over `deploy.domain?: string`; union-on-read; migrate-on-write. (Resolves FR-012 + the legacy clarification.)
7. **Ownership scope + fan-out** — domain↔workspace vs domain↔project; many-projects-per-domain. (Records the provisional defaults; routed to Governance.)
8. **The Domains page (contributed)** — CONTRIBUTING the page through the ever-048 `UiSurfacePoint` (with `nav` metadata, after the built-ins) so `0 ui` routes/sees it and `GET /_ever/api/v1/pages` lists it; resolving its provider through 048's `PageContext.resolve(DomainsProviderRef)` / `PageDataResolver` seam; projecting `Domain[]` through EXISTING ever-048 kinds ONLY (`table` + the pre-existing `status-badge` `{status;label}` cell + `key-value` for the DNS record — no invented/redefined kind) over stable routes. (Realizes FR-010/FR-019/FR-020/FR-022/NFR-009.)
9. **The creds-free DEFAULT provider** — an in-memory `Domain` store over `nodeDnsResolver()` bound as `provides[DomainsProviderRef]`, so `add`/`verify`/`attach` and the page work with ZERO credentials; the not-provisioned path is reserved for an explicitly-configured-but-missing LIVE provider. (Realizes FR-018.)
10. **The legacy-union helper** — the BINDING `attachedDomainsOf(deploy) = deploy.domain ∪ deploy.domains` (de-duplicated), so a legacy single-domain entry is never lost; coordinate with platform 032's read-merge. (Realizes FR-012/FR-021.)

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design.

## Phase 1 — Design

- **`data-model.md`** — the `Domain`/challenge/status entities; the `DomainsProvider`/`DnsResolver` runtime seams; the widened `ProjectDeployBlock`; validation rules (normalize-before-compare, verified-gated attach, registry-holds-names-only, secrets-never-in-YAML); relationship summary + cross-cutting invariants.
- **`contracts/`**:
  - `domain.ts` — the `Domain` entity, `DomainVerificationChallenge`, the method/status unions.
  - `domains-provider.ts` — the `DomainsProvider` interface, `DnsResolver`, `DomainsProviderRef` (token `ever.domains`), the additive `DomainsOpsExtension`.
  - `registry-domains.ts` — the additive `ProjectDeployBlock` widening + the BINDING `attachedDomainsOf` legacy-union helper type (FR-021).
  - `domains-page.ts` — the Domains `DashboardPage` descriptor + its `UiSurfaceContribution` (the ever-048 contribution shape: id/route/pattern/tier/`nav`/`project(ctx)`), referencing the 048 `UiSurfacePoint` + `PageContext.resolve` / `PageDataResolver` seam VERBATIM, and the creds-free default-provider binding.
- **`quickstart.md`** — `0 domains add careers.acme.com` → see the DNS record → publish it → `verify` (fake resolver match) → `attach` to a project → confirm `deploy.domains` appears as a Git diff and NO edge write occurs → confirm the legacy `deploy.domain` string is still honored (via `attachedDomainsOf`) → open the Domains page under `0 ui` (it ROUTES, appears in the nav, and is listed by `GET /_ever/api/v1/pages`), rendered through the existing ever-048 kit (`table` + `status-badge` cell + `key-value`), populated by the creds-free default provider or showing the honest empty state.

## Complexity & Risks

- **Honesty of verification (the load-bearing one).** `verify` must gate `verified` strictly on a real `DnsResolver` match and must distinguish a resolver FAULT (network/SERVFAIL) from a clean no-record (NXDOMAIN/empty) — reporting a fault as `failed` would be a false negative; fabricating a match would be a false positive (a security issue: it lets an unverified user attach a domain). Mitigation: the resolver reports raw records only; the provider owns the compare; contract tests drive a fake resolver through match / no-record / fault paths (FR-006, FR-014, NFR-002).
- **Add-existing-only must be structural, not just documented.** The risk is a future contributor adding a `purchase`/`register` method. Mitigation: the `DomainsProvider` interface itself encodes the guarantee (no such method), and a contract test asserts the interface exposes none (FR-017).
- **Additive registry widening without breaking the legacy field.** The risk is dropping `deploy.domain?: string` (as the hosted platform's registry writer already did). Mitigation: keep the legacy field valid and honored; the BINDING `attachedDomainsOf` union (FR-021) makes the union normative (not a clarification); a schema test asserts a legacy-only entry still round-trips AND is counted in the union (FR-012, FR-021, NFR-004). Coordinate with platform 032's read-merge so the platform mirror also preserves a pre-existing `deploy.domain`.
- **Contributing the page, not just building IR.** The risk (the alignment-audit defect) is shipping a bare `render-domains.ts` projection that never registers as a `DashboardPage`, so `0 ui` does not route `/domains`. Mitigation: the page is CONTRIBUTED through the ever-048 `UiSurfacePoint` from `plugin.ts`'s `register(reg)` with `nav` metadata after the built-ins; a test asserts `0 ui` routes the page and `GET /_ever/api/v1/pages` lists it (FR-019, 048 FR-024/FR-033).
- **Creds-free default vs. honest not-provisioned.** The risk is the page/CLI showing a hard "not provisioned" error with no credentials, or fabricating data. Mitigation: a creds-free in-memory DEFAULT `DomainsProvider` over `nodeDnsResolver()` is bound as `provides[DomainsProviderRef]` (FR-018), `verify` stays gated on a real DNS match, the page resolves via the 048 `PageDataResolver` and degrades to `table.emptyText` on an unbound ref — the not-provisioned path is reserved ONLY for an explicitly-configured-but-missing LIVE provider (FR-020, 048 FR-032).
- **Reusing node kinds, not inventing them.** The risk (audit defect) is reintroducing `status-badge`/`detail-list` as if 052-new kinds, or redefining the real `status-badge` (`{ status; label }`). Mitigation: 052 adds NO kind — it reuses the ever-048 `table` + the pre-existing `status-badge` `{status;label}` cell + the `key-value` (masked-capable) kind for the DNS record; a render test asserts the surface derives only from existing kinds (FR-022).
- **Backing the verbs without re-adding them.** The risk is duplicating the `0 domains` command or changing the `DeployTargetOps.domains` signature. Mitigation: keep the existing signature callable; add the status-bearing return as `DomainsOpsExtension`; route through `DomainsProviderRef` when resolved, else the existing not-provisioned path (FR-009).
- **Not leaking the routing leg into scope.** The risk is implementing the CF zone / k8s Ingress write under "attach". Mitigation: `attach` is metadata-only by contract (I5 of domains-provider.ts); the edge leg is explicitly out of scope.
- **Six genuine `[NEEDS CLARIFICATION]` items (routed to Governance; each has a shipped provisional default behind a seam — see spec.md Clarifications):** domain↔workspace vs ↔project ownership; many-projects-per-domain; legacy `deploy.domain` reconciliation; default verification method; wildcard domains; verified-downgrade behavior.

## Progress

- [x] Spec read; all FR/NFR traced to the design (§32/§37/§45/§62/§67)
- [x] Phase 0 research complete (`research.md`) — 9 decisions with rationale + alternatives (incl. D8 contributed-page + D9 creds-free default)
- [x] Constitution Check passed (Principles 1, 5, 8, 9, 10 explicitly honored; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `DomainsProvider` + `DomainsProviderRef` (token `ever.domains`) contracted in `@ever-zero/core` / `@ever-zero/plugin` — IMPLEMENTED: `packages/core/src/domains/` (domain/errors/normalize/dns-resolver/verify/domains-provider/local-provider) + `DomainsProviderRef` in `packages/plugin/src/tokens.ts`; contract tests `packages/core/test/domains-contract.test.ts`
- [x] `DnsResolver` seam contracted; verify gated on a real match; fault distinguished from no-record — `nodeDnsResolver()` (NXDOMAIN/ENODATA ⇒ clean empty; anything else ⇒ typed `DnsResolutionFault` that verify RETHROWS, leaving status untouched)
- [x] Registry `deploy` block widened additively (`domains?: string[]`); legacy `domain?: string` honored; BINDING `attachedDomainsOf` union (FR-021) — legacy-only entry survives (tested in `packages/plugins/ui/test/registry-domains.test.ts`)
- [x] Existing `0 domains`/`0 alias` verbs BACKED (not re-added); the not-provisioned path is reserved for an explicitly-configured-but-missing LIVE provider (FR-009) — `DeployOps.domainsEx` + `DomainsOpsExtension` (additive; legacy `domains()`/`alias()` signatures + their typed error path unchanged); `0 domains` gains the additive `verify|attach|detach` actions; typed `DomainsProviderNotProvisionedError` fires ONLY on a failed explicit `domains.provider:` selection
- [x] Creds-free DEFAULT `DomainsProvider` (in-memory/local-file over `nodeDnsResolver()`) bound as `provides[DomainsProviderRef]`; `add`/`verify`/`attach` + the page work with ZERO credentials (FR-018) — `createDefaultDomainsProvider` (`packages/plugins/ui/src/surface/default-domains-provider.ts`, bound in `plugin.ts`; CLI fallback `.ever/domains.json`)
- [x] Domains page CONTRIBUTED through the ever-048 `UiSurfacePoint` with `nav` metadata (after built-ins); `0 ui` routes it + `GET /_ever/api/v1/pages` lists it; resolves via `PageContext.resolve` / `PageDataResolver`; degrades to `table.emptyText` (FR-019/FR-020) — `domains-page.ts`; tested in `domains-page-contribution.test.ts` (note: the synchronous request path reads the provider's sync `listSnapshot()`; an async-only provider degrades to the honest empty state — the documented `projectPageView` async seam)
- [x] Domains page reuses EXISTING ever-048 node kinds only (`table` + `status-badge` cell + `key-value`); no kind invented/redefined; no UI code in any data repo (FR-010/FR-022) — `render-domains.ts` maps the verification lifecycle onto the CLOSED `status-badge` enum (verified→active, pending/verifying→provisioning, failed→dangling) with the verification word as the LABEL (NFR-010)
- [x] Five remaining `[NEEDS CLARIFICATION]` items each carry a shipped provisional default behind a seam; routed to Governance (the legacy-UNION is now binding, not a clarification — only the writer migrate-and-drop policy stays open). Encoded defaults: wildcards REJECTED (`normalize.ts`), default method `dns-txt` (`local-provider.ts`), workspace-owned + many-projects fan-out (`Domain.attachedProjectIds`), no background downgrade (verify re-checks on demand only), writer KEEPS the legacy `deploy.domain` (the registry mirror never touches it)
- [ ] **DEFERRED (see tasks.md, reconciled):** T011 quickstart-e2e, T027 acceptance-trace, and T024/T026 (the optional `domains-dns` provider plugin + its README/`docs/` note) were NOT shipped. Coverage for the quickstart/trace legs is folded into the per-module suites (`domains-contract`/`normalize`/`verify`/`registry-domains`/`render-domains`/`domains-backed`/`domains-page-contribution`/`default-domains-mirror-wiring`.test.ts); the creds-free default provider (T023a) makes the `domains-dns` plugin optional.
