# Tasks: Domains — add existing domains, verify ownership, attach to projects

**Plan**: ./plan.md

> Scope = the new, swappable **Domains** capability in the `ever` repo: the `@ever-zero/core`
> `DomainsProvider`/`Domain`/`DnsResolver` contract, the `DomainsProviderRef` token (`ever.domains`)
> in `@ever-zero/plugin`, the additive registry widening (`deploy.domains?: string[]`) in
> `@ever-zero/plugin-ui`, the verb-backing in `apps/cli` (BACK `0 domains`/`0 alias`, do NOT re-add), the
> Domains dashboard page projection, and an optional first `domains-dns` provider plugin. All paths
> are real, from the plan's **Project Structure**. OUT of scope (do not create here): the platform
> `model Domain` + server-action, the edge-attach/routing leg (k8s Ingress + CF zone writes), and
> domain registration/purchase.
>
> Five `[NEEDS CLARIFICATION]` items (ownership scope; many-projects-per-domain; legacy
> `deploy.domain` WRITER migrate-and-drop policy; default verification method; wildcards;
> verified-downgrade) are routed to Governance. The legacy-domain UNION is now BINDING (FR-021), not a
> clarification. Tasks implement the contract/structure regardless; where a task encodes a decided
> answer it is marked `(clarification: …)`, with a shipped provisional default behind a seam.
>
> Audit-fix tasks added: page CONTRIBUTED via the ever-048 `UiSurfacePoint` with `nav` metadata
> (T011a/T023b/T023c); creds-free DEFAULT `DomainsProvider` bound as `provides[DomainsProviderRef]`
> (T011b/T023a); page resolves via 048's `PageContext.resolve` / `PageDataResolver` seam + honest
> empty state (T011b/T023b); REUSE existing ever-048 node kinds only — no invented/redefined kind
> (T009/T019/T020); BINDING `attachedDomainsOf` legacy union (T008/T018).

(Conventions: tasks numbered T001, T002, …; append `[P]` when a task can run in parallel with its
siblings — different files, no shared state; every task names the concrete file path it touches.)

---

## Phase A — Setup

- **T001** `[x]` [P] **RECONCILED — the core `domain.ts`/`domains-provider.ts` contracts vendored into `packages/core/src/domains/`; the registry `registry-domains.ts` widening was NOT vendored as a sibling file under `packages/plugins/ui/src/workspace/`** — it went directly into the existing `model.ts` (`deploy.domains?`) + `registry-schema.ts` (allow-list + `attachedDomainsOf`). `src/**` imports no `docs/specs/` path. (FR-001..FR-013).
- **T002** `[x]` [P] Add the `@ever-zero/core` `domains/` module skeleton with stub exports so imports resolve for the test phase: `packages/core/src/domains/index.ts`, `dns-resolver.ts` (the `DnsResolver` interface + a `nodeDnsResolver()` default factory stub that `throw new Error('not implemented')`). (FR-013).
- **T003** `[x]` [P] Build golden fixtures: a programmable fake `DnsResolver` (TXT/CNAME maps: match / no-record / fault), the offline driver for every verify test. (FR-013, FR-014).
- **T004** `[x]` [P] Extend the UI test fixture workspace: add a `projects/legacy-domain.yml` (with the LEGACY `deploy.domain: "old.example.com"` string) and a `projects/multi-domain.yml` (with `deploy.domains: ["a.example.com","b.example.com"]`) under `packages/plugins/ui/fixtures/ever-workspace/projects/` — for the additive-widening + reconciliation tests. (FR-012).

## Phase B — Tests first (written to FAIL before impl — TDD)

- **T005** `[x]` [P] Contract test `packages/core/test/domains-contract.test.ts` — assert the `DomainsProvider` shape and invariants against a fake impl: `add` is idempotent on a normalized name (I1); `verify` returns `verified` ONLY on a fake-resolver match and `failed` otherwise (I2, never fabricated); `verify` is idempotent/pollable (I3); `attach` rejects `not-verified` and fans out to many projects when verified (I4, I-FR-011); `attach`/`detach` are metadata-only (I5); the interface exposes NO `register`/`purchase`/`transfer` (I6/FR-017). (FR-003..FR-007, FR-011, FR-017).
- **T006** `[x]` [P] Normalize test `packages/core/test/normalize.test.ts` — `Example.com` and `example.com` resolve to one domain; IDN → punycode; reject IP literal, wildcard (`*.example.com`), malformed name with a typed `invalid-name` (FR-001, FR-016). (clarification: wildcards rejected — provisional default.)
- **T007** `[x]` [P] Verify-logic test `packages/core/test/verify.test.ts` — drive the fake resolver through THREE paths: (a) published TXT token matches the challenge → `verified` + `verifiedAt`; (b) no record (NXDOMAIN/empty) → `failed`; (c) resolver FAULT (throws/SERVFAIL) → surfaced distinctly, NOT a clean `failed` (FR-006, FR-014, NFR-002, NFR-006).
- **T008** `[x]` [P] Schema test `packages/plugins/ui/test/registry-domains.test.ts` — a legacy-only `deploy.domain` entry still parses and round-trips (FR-012/NFR-004); a `deploy.domains: string[]` entry parses; a `deploy` block with an unknown/`content` key is strict-rejected (registry-not-vault); a non-FQDN in `domains` is a validation issue; the BINDING `attachedDomainsOf(deploy)` union of (legacy `domain` ∪ `domains`) is de-duplicated AND a legacy-only entry SURVIVES the union (asserted, not optional) (FR-008, FR-012, FR-021).
- **T009** `[x]` [P] Render test `packages/plugins/ui/test/render-domains.test.ts` — `renderDomains(Domain[])` projects an ever-048 `table` with one row per domain whose verification-status cell is the PRE-EXISTING `status-badge` kind (`{ status; label }`, the closed lifecycle enum mapped from `pending|verifying|verified|failed`), the DNS record to publish in an ever-048 `key-value` (masked-capable) detail, a verify action, and an attach action; an empty `Domain[]` renders the `table.emptyText` honest empty state; asserts no `<iframe>`, that the surface derives only from data + the package kit, and that NO new/redefined node kind is introduced (only existing ever-048 kinds) (FR-010, FR-022, NFR-001).
- **T010** `[x]` [P] Verb-backing test (shipped at `apps/cli/test/ops/domains-backed.test.ts`) — with a fake `DomainsProvider` resolved, `0 domains add example.com` returns the challenge, `0 domains ls` lists with status, `0 domains rm` removes; with NO provider resolved, the verb fails on the EXISTING not-provisioned path (not a fabricated success), and the existing `DeployTargetOps.domains` signature stays callable (FR-009, NFR-004, NFR-006).
- **T011** `[ ]` **DEFERRED (no standalone quickstart-e2e shipped).** No `apps/cli/test/domains-quickstart.e2e.test.ts` was built; the add→verify→attach→registry-diff coverage is folded into `apps/cli/test/ops/domains-backed.test.ts` (verb backing) + `packages/plugins/ui/test/registry-domains.test.ts` (the `deploy.domains` diff + `attachedDomainsOf` legacy union) + `default-domains-mirror-wiring.test.ts` (the mirror leg). A true CLI e2e that walks the whole quickstart (and would also have caught the mirror-wiring gap earlier) remains a recommended add. (FR-003..FR-008, FR-012, FR-021).
- **T011a** `[x]` [P] Page-contribution test `packages/plugins/ui/test/domains-page-contribution.test.ts` — assert the Domains `DashboardPage` is CONTRIBUTED through the ever-048 `UiSurfacePoint` (a `UiSurfaceContribution { plugin, pages: [domainsPage] }`), registered into the `DashboardPageRegistry` AFTER the built-ins, with `route: '/domains'` (+ a pattern route `/domains/<name>`), `tier: 'cached'`, and `nav: { group: 'Project', label: 'Domains' }`; that under `0 ui` `serve.ts` ROUTES the page and composes its `nav` chrome region (048 FR-033); and that `GET /_ever/api/v1/pages` LISTS it with its `plugin` attribution (048 FR-024) — proving it is a contributed, navigable surface, not a bare IR builder. Written to fail. (FR-019).
- **T011b** `[x]` [P] Creds-free-default + provider-resolution test (shipped at `packages/plugins/ui/test/default-domains-mirror-wiring.test.ts`) — with ZERO credentials and no `domains.provider:` selection, the DEFAULT `DomainsProvider` (in-memory over `nodeDnsResolver()`) is bound as `provides[DomainsProviderRef]`; `add`/`verify` (real fake-resolver match)/`attach` for a single project all succeed; the page, resolving via 048's `PageContext.resolve(DomainsProviderRef)` / `PageDataResolver` seam, renders the real `Domain[]` pool; with the ref UNBOUND/ungranted (an explicitly-configured-but-missing live provider) the page renders the `table.emptyText` HONEST EMPTY STATE — never a hard "not provisioned" error (FR-018, FR-020, 048 FR-032). Written to fail.

## Phase C — Core implementation

- **T012** `[x]` Implement `packages/core/src/domains/domain.ts` + `domains-provider.ts` — finalize the `Domain`/`DomainVerificationChallenge`/`DomainVerification{Method,Status}` types and the `DomainsProvider`/`DomainsProviderOptions`/`DomainOperationError` interfaces (verbatim from the contracts), exposing NO register/purchase/transfer. (makes T005 pass) (FR-003, FR-017).
- **T013** `[x]` Implement `packages/core/src/domains/dns-resolver.ts` — the `DnsResolver` interface + `nodeDnsResolver()` default over `node:dns/promises` (`resolveTxt`/`resolveCname`), reached only behind the seam; the fault path surfaces distinctly from no-record. (backs T007/T015) (FR-013, FR-014).
- **T014** `[x]` Implement a domain `normalize(name)` helper in `packages/core/src/domains/normalize.ts` — lowercase, IDN → punycode, FQDN validation, reject IP/wildcard/malformed with typed `invalid-name`. (makes T006 pass) (FR-001, FR-016).
- **T015** `[x]` Implement the reference verify logic in `packages/core/src/domains/verify.ts` — compare the issued challenge against the resolver's records (TXT token match / CNAME target match); never fabricate; distinguish fault from no-record; idempotent. (makes T007 pass) Depends on T013, T014. (FR-006, FR-014, NFR-002).
- **T016** `[x]` Add `DomainsProviderRef = defineToken<DomainsProvider>('ever.domains')` to `packages/plugin/src/tokens.ts` (mirroring `DeployTargetRef`); export `DOMAINS_PROVIDER_TOKEN_ID`. (FR-015, NFR-003). Depends on T012.
- **T017** `[x]` Widen the registry model `packages/plugins/ui/src/workspace/model.ts` — `ProjectRegistryEntry.deploy` from `{ target?; domain? }` to `{ target?; domain?; domains? }` (ADDITIVE — legacy `domain?: string` stays). (FR-012, NFR-004).
- **T018** `[x]` Widen the validator `packages/plugins/ui/src/workspace/registry-schema.ts` — change the `deploy` allow-list at line 280 from `['target','domain']` to `['target','domain','domains']`, validate `domains` as a unique `string[]` of normalized FQDNs (strict-reject other keys; registry-not-vault), and add the BINDING legacy-union helper `attachedDomainsOf(deploy) → ReadonlyArray<string>` (the de-duplicated union `deploy.domain ∪ deploy.domains` — normative per FR-021, NOT optional; a legacy-only entry MUST survive). (makes T008 pass) Depends on T014, T017. (FR-008, FR-012, FR-021).
- **T019** `[x]` Implement the Domains page projection `packages/plugins/ui/src/render/render-domains.ts` — project `Domain[]` into a `RenderedView` using the EXISTING ever-048 kit kinds ONLY: a `table` (with `emptyText` honest empty state) whose verification-status cell is the pre-existing `status-badge` kind (`{ status; label }`), the DNS record to publish in a `key-value` (masked-capable) detail; a verify action and an attach action; per-name detail route `/domains/<name>` (percent-encoded); cached tier (deterministic from data). Introduce/redefine NO node kind. (makes T009 pass) Depends on the ever-048 kit nodes (T020). (FR-010, FR-022, NFR-001, NFR-009).
- **T020** `[x]` Confirm REUSE of the ever-048 kit nodes in `packages/plugins/ui/src/render/kit/catalog.ts` — the `table`, `status-badge` (`{ status; label }`), `key-value`, and `nav` `DashboardNode` kinds are OWNED by ever-048; 052 REUSES them and adds NO node kind. If a needed kind is genuinely absent from the catalog, that is an ever-048 gap to be filled in 048 — NOT a 052-invented/redefined kind. Verify alignment with `docs/specs/048-ui-surface-contributions/spec.md` FR-012/FR-013. (FR-022). Depends on ever-048 alignment.

## Phase D — Integration (wire into CLI/ops)

- **T021** `[x]` Add the additive `DomainsOpsExtension` to `apps/cli/src/ops/contracts.ts` — `domains(action, domain?) → Promise<readonly Domain[]>` (the status-bearing widening) ALONGSIDE the unchanged `DeployTargetOps` (do NOT narrow the existing `string[]` signature). (FR-009, NFR-004). Depends on T012.
- **T022** `[x]` Route the verbs through the provider in `apps/cli/src/ops/deploy-ops.ts` — when `DomainsProviderRef` resolves, back `domains(...)`/`alias(...)` with the `DomainsProvider`; else keep the existing `DeployTargetNotProvisionedError` path. The command files `commands/domains.ts`/`alias.ts` stay UNCHANGED (BACKED, not re-added). (makes T010 pass) Depends on T016, T021. (FR-009, NFR-006).
- **T023** `[x]` Wire `attach` to mirror verified names into the registry — on `DomainsProvider.attach`, write the verified NAME into each project's `projects/<name>.yml` `deploy.domains` via the UI registry writer, as a reviewable Git diff; never write the challenge/token/status (registry holds names only). Depends on T018. (FR-008, NFR-001, NFR-007).
- **T023a** `[x]` Implement the creds-free DEFAULT provider `packages/plugins/ui/src/surface/default-domains-provider.ts` — an in-memory `Domain` store implementing `DomainsProvider` over the injected `nodeDnsResolver()` default + the reference verify/normalize logic; `verify` stays gated on a real DNS match (creds-free ≠ fabricated); `list` returns the real pool. Reused by the page + the verbs so a single project works with ZERO cloud credentials. (makes T011b pass) Depends on T012, T013, T014, T015. (FR-018).
- **T023b** `[x]` Implement the Domains `DashboardPage` + contribution `packages/plugins/ui/src/surface/domains-page.ts` — a `DashboardPage { id:'domains', route:'/domains' (+ pattern '/domains/<name>'), title, tier:'cached', nav:{ group:'Project', label:'Domains' }, project(ctx) }`, where `project(ctx)` resolves the provider via 048's `ctx.resolve(DomainsProviderRef)` / `PageDataResolver` seam then calls `renderDomains(...)`, degrading to `table.emptyText` when the ref is unbound/ungranted; bundle it in a `UiSurfaceContribution { plugin, pages: [domainsPage] }`. Reuses the T019 projector + existing ever-048 kinds only. (makes T011a pass) Depends on T019, T023a. (FR-019, FR-020, FR-022).
- **T023c** `[x]` Edit `packages/plugins/ui/src/plugin.ts` — in `register(reg)` contribute the domains `UiSurfaceContribution` via `reg.get(UiSurfacePoint).add(...)` (registered AFTER the built-ins) AND bind `provides[DomainsProviderRef] = createDefaultDomainsProvider(...)` (the creds-free default, FR-018); do NOT edit `serve.ts`'s router. This is the only dashboard-facing wiring. Depends on T016, T023a, T023b. (FR-018, FR-019).
- **T024** `[ ]` **DEFERRED (optional provider plugin — not shipped).** `packages/plugins/domains-dns/` was NOT scaffolded; the creds-free DEFAULT `DomainsProvider` (T023a, `default-domains-provider.ts`) covers the OSS path over `nodeDnsResolver()`, so a separate `domains-dns` plugin is not required for the feature to work. A live/managed DNS-backed provider plugin remains an optional future add behind the same `DomainsProviderRef`. Scaffold the optional first provider plugin `packages/plugins/domains-dns/` — `package.json` (`ever.provides: ["ever.domains"]`, `ever.needs: { net }` — DNS only, least privilege), `src/provider.ts` implementing `DomainsProvider` over the injected `DnsResolver` + the reference verify/normalize logic, `README.md`. No registrar/credential dep. (FR-003, FR-015, NFR-005). Depends on T012, T013, T014, T015.

## Phase E — Polish

- **T025** `[x]` [P] Edge-case hardening pass across `normalize.ts` / `verify.ts` / `dns-resolver.ts` / `render-domains.ts`: wildcard rejection, IDN, propagation-in-progress (no-record reads as re-checkable, not error), resolver fault vs NXDOMAIN, verified-record-later-removed (re-verify may set `failed`, no background downgrade), legacy/`domains` reconciliation — each surfaced distinctly; extend the matching `test/*.test.ts`. (FR-001, FR-006, FR-012, FR-014, FR-016).
- **T026** `[ ]` **DEFERRED with T024 (the `domains-dns` plugin + its README were not shipped).** No non-spec `docs/` page documents `0 domains add` separately; the shipped author-facing surface lives in `apps/cli/README.md` (the `0 domains` verb row) + `docs/specs/052-domains/quickstart.md`. A standalone `docs/` Domains page (and the `domains-dns/README.md`) lands with the optional provider plugin. Author `packages/plugins/domains-dns/README.md` + a `docs/` note: what the Domains surface is, `0 domains add/ls/rm`, the DNS challenge → publish → verify → attach flow, add-existing-only (no purchase), the `deploy.domains` registry change, and the out-of-scope routing leg. Link `../../../docs/specs/052-domains/quickstart.md`.
- **T027** `[ ]` **DEFERRED (no standalone acceptance-trace test shipped).** No `apps/cli/test/domains-acceptance-trace.test.ts`; the quickstart→scenario→FR/NFR coverage is distributed across `domains-contract`/`normalize`/`verify`/`registry-domains`/`render-domains`/`domains-backed`/`domains-page-contribution`/`default-domains-mirror-wiring`.test.ts, each asserting the FR its step maps to. Add the acceptance-trace test `apps/cli/test/domains-acceptance-trace.test.ts` — mechanically map each quickstart step → scenario → FR/NFR (the quickstart Acceptance-trace table), flagging any clarification-gated assertion as pending until Governance rules. Depends on the full Phase C+D stack.
- **T028** `[x]` Update `docs/specs/052-domains/plan.md` **Progress** checkboxes + record the `[NEEDS CLARIFICATION]` resolutions (or that they remain routed to Governance) next to the tasks that encoded a provisional answer (T006/wildcards, T008/legacy-WRITER-migrate-policy, T012/method default, ownership scope, fan-out, verified-downgrade). Note that the legacy-domain UNION is now BINDING (FR-021, T008/T018) — not a clarification; only the writer migrate-and-drop policy remains open. Confirm the page-contribution (T011a/T023b/T023c), creds-free-default (T011b/T023a), and node-kind-reuse (T009/T019/T020) audit fixes are landed. *(Done in this reconciliation pass — see plan.md Progress.)*

---

## Dependencies

- **Setup before everything:** T001 (vendored contracts) → T002 (core skeleton) → {T012, T013}. T003 (fake resolver) blocks T005/T007. T004 (fixtures) blocks T008.
- **TDD gate:** all Phase B tests (T005–T011, T011a, T011b) are written and failing BEFORE the Phase C/D impl that makes them pass.
- **Core impl chains:**
  - T012 (types) → {T015, T016, T021}
  - T013 (resolver) → T015 (verify) → {T024 (provider plugin), T023a (default provider)}
  - T014 (normalize) → {T015, T018}
  - T017 (model widen) → T018 (validator widen + BINDING `attachedDomainsOf`) → T023 (attach mirror)
  - T020 (kit-node REUSE confirmed) → T019 (page projection) → T023b (DashboardPage + contribution)
- **Integration chain:** T016 + T021 → T022 (verb backing) → T010 passes; T018 → T023; {T012,T013,T014,T015} → {T024, T023a}.
- **Dashboard-surface chain:** T019 + T023a → T023b (page + UiSurfaceContribution) → T023c (`plugin.ts` registers via `UiSurfacePoint` + binds the default provider) → T011a/T011b pass.
- **Polish (T025–T028)** runs after the modules they harden exist; T028 last.

## Parallel Execution Examples

- **Batch 1 — Setup (after T001):** run T002, T003, T004 in parallel — distinct files, no shared state.
- **Batch 2 — Tests first (after T002/T003/T004):** run T005, T006, T007, T008, T009, T010, T011a, T011b in parallel — each its own `test/*.test.ts` (T011 follows, gated on Phase C; T011a/T011b gated on Phase D dashboard wiring).
- **Batch 3 — Independent core modules:** run T013 (`dns-resolver.ts`), T014 (`normalize.ts`), and T017 (`model.ts` widen) in parallel — different subtrees; converge at T015/T018.
- **Batch 4 — Polish:** run T025, T026, T027 in parallel (edge/docs/trace, separate files); then T028 alone.
