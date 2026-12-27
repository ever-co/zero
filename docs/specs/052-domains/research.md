# Phase 0 — Research: Domains — add existing domains, verify ownership, attach to projects

**Feature**: `052-domains` · **Plan**: ./plan.md · **Spec**: ./spec.md

Decisions are grounded in the design doc (§32/§37 provider tokens, §45/§67 registry-not-vault, §62
the deploy/ops verb surface, CLI table) and the design which surveyed the real code. The verdict from the design is load-bearing
and quoted where used: **"there is no Domain entity, no verification, and no working domain attachment
anywhere."** Nothing is invented. Genuine gaps are marked `[NEEDS CLARIFICATION]` and routed to
Governance rather than guessed.

Each decision: **Decision / Rationale / Alternatives considered.**

---

## D1. Where the contract lives — a new `@ever-zero/core/domains/` module + a new token

**Decision:** Add a new, orthogonal capability seam in `@ever-zero/core` (`packages/core/src/domains/`):
the `DomainsProvider` interface + the `Domain`/challenge shapes, selected by a new
`DomainsProviderRef = defineToken<DomainsProvider>('ever.domains')` in `@ever-zero/plugin`. Do NOT overload
the host-packaging `DeployTarget` with domain ownership.

**Rationale:** The design is explicit: *"add `DomainsProviderRef =
providerRef<DomainsProvider>(...)` and `interface DomainsProvider` in `@ever-zero/core` … This is the
missing analogue of `DeployTargetRef`/`DeployTarget` in `packages/core/src/deploy/deploy-target.ts`.
Do NOT overload `DeployTarget` (host-packaging) with domain ownership; keep them orthogonal."* The design shows the exact token pattern to mirror: `export const DeployTargetRef:
ProviderRef<DeployTarget> = defineToken<DeployTarget>('ever.deploy')` (`packages/plugin/src/tokens.ts:
186-187`). §32/§37: provider tokens resolve one impl per scope, once at boot. Constitution Principle 8
(everything swappable behind a typed interface; the core owns interfaces, plugins own choices).

**Alternatives considered:**
- *Put the contract in `apps/cli/src/ops/contracts.ts` (next to `DeployTargetOps`)* — rejected: that
  file is CLI-owned and `DeployTargetOps` is the wrong home for a core capability (the design: the `DeployTargetOps.domains/alias` surface *"lives in `apps/cli`, not `@ever-zero/core`"*,
  returns bare `string[]`, and no plugin provides it). The core seam belongs in `@ever-zero/core`.
- *Add `domains()`/`alias()` methods to the `DeployTarget` socket* — rejected: the design
  confirms `DeployTarget`'s capability surface is *"`deploy()` ONLY"*; overloading it conflates host
  packaging with domain ownership (keep them orthogonal).

---

## D2. The `DomainsProvider` surface (add-existing-only, structural guarantee)

**Decision:** `DomainsProvider` has exactly six operations — `add`, `list`, `verify`, `attach`,
`detach`, `remove` — and EXPOSES NO `register`/`purchase`/`transfer`. The add-existing-only guarantee
is encoded in the interface itself (there is no acquisition method to call), not merely documented.
`add` begins tracking + returns the challenge; `verify` re-checks DNS (idempotent/pollable); `attach`
is gated on `verified` and is a metadata write only.

**Rationale:** The design prints this exact surface under *"DomainsProvider interface
(the missing capability seam) … Scoped to add + verify only"* with the note *"Add-only guarantee: the
provider exposes no `register`/`purchase`/`transfer` — verification proves the user already controls
the domain."* The constraints it lists — *"add EXISTING only — no registration/purchase, OSS-default/
least-privilege, secrets-by-name (Principle 9), registry-is-facts-not-content (Principle 1), honesty
over fabrication (NFR-006)"* — map 1:1 to FR-003/FR-004/FR-006/FR-017 and NFR-002/NFR-005/NFR-006.

**Alternatives considered:**
- *A single `domains(action, ...)` method (mirroring the CLI verb)* — rejected: the design's
  proposed shape is method-per-operation, which is clearer and lets `attach`/`detach` take a
  `projectIds[]` for fan-out (FR-011). The CLI verb is BACKED by adapting this surface (D5).
- *Including a `register`/`buy` method for completeness* — rejected outright: contradicts the
  add-existing-only scope and would invite a registrar dependency (out of scope).

---

## D3. Verification method + challenge shape

**Decision:** Two methods, `dns-txt` (default) and `dns-cname`, each a record the user publishes to
their OWN DNS. The challenge carries `{ method, recordName, recordValue }`: for `dns-txt`, a
challenge sub-name (e.g. `_ever-challenge.example.com`) + an unguessable token (≥128 bits); for
`dns-cname`, the apex/challenge name + an Ever Zero-provided CNAME target. The default method is `dns-txt`.

**Rationale:** The design's proposed `DomainVerificationChallenge` is exactly `{ method; recordName;
recordValue }` with the example *"`_ever-challenge.example.com` (TXT) or `example.com` (CNAME)"*, and
the flow step 1 *"normalize FQDN, generate a TXT token (or CNAME target), persist `Domain{status:
'pending', challenge}`. Show the record (this is exactly what `deployments.mdx:40` promises)."* The
platform deployments doc (`deployments.mdx:30-40`) is the product-intent statement:
*"Follow the DNS records shown in the dashboard … to verify the domain."* `dns-txt` is the default
because TXT works at the apex without the CNAME-flattening caveat.

**Alternatives considered:**
- *HTTP file challenge (`/.well-known/...`)* — rejected for the MVP: requires the domain to already
  serve HTTP somewhere, which add-existing (pre-routing) cannot assume. DNS proves control without a
  live host. The method union MAY be widened additively later.
- *Default to `dns-cname`* — rejected: CNAME at the apex is constrained on many DNS hosts; `dns-txt`
  is the safer default. [NEEDS CLARIFICATION — FR-002: routed to Governance; the default is a seam.]

---

## D4. The `DnsResolver` seam (creds-free core + env-gated edge)

**Decision:** The DNS lookup sits behind a small injectable `DnsResolver` interface
(`resolveTxt(name)`, `resolveCname(name)`), with a `node:dns/promises` default factory and a fake for
tests. The resolver returns RAW records only and makes NO verification decision; the provider owns the
compare. A resolver FAULT (network error / SERVFAIL) is distinguished from a clean no-record
(NXDOMAIN/empty) so a fault is never reported as a successful `failed` verification.

**Rationale:** The design states it directly: *"The DNS check itself is a small `DnsResolver` seam
(`resolveTxt(name)`, `resolveCname(name)`) so the verify leg is testable creds-free and swappable
(Node `dns/promises` default; a fake in tests). This keeps the live DNS lookup out of the pure
verification logic, matching the codebase's 'creds-free core + env-gated edge' pattern (cf.
`*_DEPLOY_URL_ENV` gating in every deploy target)."* The design confirms the pattern: every
target gates its live host behind a `*_DEPLOY_URL` env and *"never fabricates a URL"*. CLAUDE.md:
*"Tests must never require live credentials."* The fault/no-record distinction realizes FR-014 / the
honesty rule.

**Alternatives considered:**
- *Resolve DNS inline in the provider* — rejected: couples verify to the network, defeats offline
  tests, and bakes a resolver choice into the core (Principle 8).
- *Let the resolver decide verification (return a boolean)* — rejected: that hides the compare and
  invites a fabrication path; the resolver reports facts, the provider judges (Principle 5).

---

## D5. Backing the existing `0 domains`/`0 alias` verbs (additive, not re-added)

**Decision:** BACK the existing verbs — `apps/cli/src/commands/domains.ts` and `alias.ts` stay
UNCHANGED. Route their `DeployTargetOps.domains`/`alias` calls (`ops/deploy-ops.ts:210-218`) through a
resolved `DomainsProvider` when `DomainsProviderRef` is present; otherwise keep the existing
`DeployTargetNotProvisionedError` path. Offer the richer, status-bearing return as an ADDITIVE
`DomainsOpsExtension` (`domains(action, domain?) → Promise<readonly Domain[]>`) WITHOUT narrowing the
existing `domains(...) → readonly string[]` signature.

**Rationale:** The design is explicit: *"CLI verbs already exist — back them, don't re-add …
Either (a) widen `DeployTargetOps.domains` return from `readonly string[]` to a `Domain[]` with status
and provide a real `DeployTargetOpsRef`, or (b) re-route these verbs to the new `DomainsProviderRef`.
The verb/command/test scaffolding is the reusable seam."* The real `commands/domains.ts` shows the
delegation chain (`ops.domains(action, args.domain)`); the real `contracts.ts:90-94` shows the current
`readonly string[]` signature. The design confirms the verbs are *"honest stubs … tested
for the not-provisioned error path"* — so preserving that path is the contract. Improve-never-remove
(CLAUDE.md) forbids narrowing the existing signature.

**Alternatives considered:**
- *Re-write `commands/domains.ts` to call `DomainsProvider` directly* — rejected: the command should
  stay thin and delegate through the ops facade; the seam is the ops layer, not the command.
- *Change `DeployTargetOps.domains` return type in place* — rejected: that narrows/breaks a public
  contract; the additive `DomainsOpsExtension` is the improve-never-remove path.

---

## D6. Registry widening + legacy reconciliation

**Decision:** Widen the project registry `deploy` block ADDITIVELY from `{ target?; domain? }` to
`{ target?; domain?; domains? }`. Keep `domain?: string` (legacy single, NOT removed); add
`domains?: string[]` (verified names). The validator's `deploy` allow-list goes from
`['target','domain']` (registry-schema.ts:280) to `['target','domain','domains']`, still strict-
rejecting any other key (registry-not-vault). Readers treat the de-duplicated union of `domain` ∪
`domains` as the attached set; writers migrate the legacy value into `domains` opportunistically on
next write, never losing it.

**Rationale:** The design: today `deploy?: { target?: string; domain?: string }`
(`ui/model.ts:76`) validated by `parseOptionalStringObject(input['deploy'], ['target','domain'], …)`
(`registry-schema.ts:280`); the design prescribes extending these *"from `domain?: string` to a
`domains?: string[]` (verified names only) … Reconcile the existing single-string field additively
(improve-never-remove)."* The design flags the existing inconsistency (the hosted platform's
registry writer already DROPPED `domain`), which this widening must NOT
repeat. Constitution Principle 1 (names are facts, declarative YAML), CLAUDE.md improve-never-remove.

The legacy/new UNION is made BINDING via an `attachedDomainsOf(deploy)` helper (FR-021): a reader ALWAYS
treats `deploy.domain ∪ deploy.domains` (de-duplicated) as the attached set, so a legacy single-domain
entry is never lost — a test asserts it survives. This is normative, NOT a clarification; only the
WRITER policy (migrate-and-drop the legacy `domain` on next write, or keep both indefinitely) stays
open. Platform 032's read-merge MUST coordinate — it must likewise preserve a pre-existing
`deploy.domain` (the hosted platform's registry writer previously dropped it,
the regression this union prevents).

**Alternatives considered:**
- *Replace `domain?: string` with `domains?: string[]`* — rejected: breaks the legacy field (NFR-004)
  and would silently lose existing single-domain entries.
- *Leave the union as a [NEEDS CLARIFICATION]* — rejected (audit fix): the union is the safety
  guarantee against losing a legacy entry, so it is made BINDING (FR-021); only the writer
  migrate-and-drop policy remains [NEEDS CLARIFICATION — FR-012: routed to Governance].

---

## D7. Ownership scope + fan-out (the two clarifications)

**Decision (provisional default):** A `Domain` is WORKSPACE-owned — unique per workspace, attachable
to MANY projects (`attachedProjectIds` is a list; `attach` takes `projectIds[]`). Both
domain↔workspace-vs-↔project ownership and many-projects-per-domain remain **[NEEDS CLARIFICATION]**,
routed to Governance; the defaults are encoded behind seams (the `Domain.attachedProjectIds` fan-out
list and the workspace-scoped uniqueness) so a ruling changes the default without changing callers.

**Rationale:** The design's proposed `Domain` shape carries `workspaceId` (*"owns the domain (mirrors
`Project.workspaceId`)"*), `name` (*"unique per workspace"*), and `attachedProjectIds:
ReadonlyArray<string>` (*"many projects per domain"*) — establishing the workspace-owned, fan-out
default. The design notes the platform `Project` already carries `workspaceId`, so a
workspace-scoped Domain mirrors the existing relationship cleanly. But the design doc does not
adjudicate workspace-vs-project ownership, so it stays a clarification.

**Alternatives considered:**
- *Project-scoped Domain (one domain belongs to one project)* — plausible but loses the natural
  fan-out (one verified domain → many projects) and duplicates verification per project. Deferred to
  Governance.

---

## D8. The Domains page — CONTRIBUTED via the ever-048 `UiSurfacePoint`, existing kinds only

**Decision:** The Domains dashboard page is a `DashboardPage` CONTRIBUTED through the ever-048
`UiSurfacePoint` (`definePoint<UiSurfaceContribution>('ever.ui-surface')`) from `@ever-zero/plugin-ui`'s
`register(reg)` — a `UiSurfaceContribution { plugin, pages: [domainsPage] }` registered into 048's
`DashboardPageRegistry` AFTER the built-ins — NOT a bare `render-domains` projection nor a `serve.ts`
router edit. `domainsPage` carries `{ id:'domains', route:'/domains' (+ pattern '/domains/<name>'),
tier:'cached', nav:{ group:'Project', label:'Domains' }, project(ctx) }`, so a user running `0 ui`
ROUTES to and SEES the page in the nav (048 FR-033) and `GET /_ever/api/v1/pages` lists it (048
FR-024). `project(ctx)` resolves ITS provider through 048's `PageContext.resolve(DomainsProviderRef)` /
`PageDataResolver` seam (a page resolves its own provider, NOT `ctx.data`), degrading to
`table.emptyText` on an unbound ref. It projects `Domain[]` through EXISTING ever-048 kinds ONLY — a
`table` (with `emptyText`) whose verification-status cell is the PRE-EXISTING `status-badge` kind
(`{ status; label }`, a closed lifecycle enum) and the DNS record in a `key-value` (masked-capable)
detail — plus a verify action and an attach-to-project action, over stable internal routes. No UI code
in any data repo; no node kind invented or redefined.

**Rationale:** spec FR-010/FR-019/FR-020/FR-022 + the cross-cutting framework-feature rules (the page
must be CONTRIBUTED through 048's `UiSurfacePoint` with `nav` metadata so it actually routes/is-seen,
must resolve its provider through the 048 `PageDataResolver` seam, and must reuse only the 048-added /
pre-existing node kinds). The ever-048 spec OWNS the `UiSurfacePoint`, the `PageContext.resolve` /
`PageDataResolver` seam, and the `nav`/`table`/`key-value`/`status-badge` node kinds (048
FR-003/FR-012/FR-032/FR-033) — 052 consumes them and adds none. The real `status-badge` is
`{ status; label }` (a closed lifecycle enum), so the DNS-record detail goes through `key-value`, NOT a
bespoke `detail-list` redefinition. Constitution Principles 1, 2, 6, 11.

**Alternatives considered:**
- *A bare `render-domains.ts` projection that never registers as a `DashboardPage`* — rejected (the
  alignment-audit defect): `0 ui` would not route `/domains`; the page MUST be contributed through the
  048 `UiSurfacePoint` with `nav` metadata.
- *Reading the domain pool from `ctx.data`* — rejected: `ctx.data` is the resolved workspace model, not
  the domain pool; the page resolves its own provider via `ctx.resolve(DomainsProviderRef)` (048
  FR-032).
- *Inventing/redefining `status-badge`/`detail-list` kinds* — rejected (audit defect): 052 adds no
  kind; it reuses the existing 048 `table` + `status-badge` (`{ status; label }`) + `key-value` kinds.
- *A bespoke domains UI component* — rejected: violates Principle 1 (no UI code in the data repo) and
  the dashboard's render-from-data path; the page is data projected through the kit.

---

## D9. The creds-free DEFAULT `DomainsProvider` (the local default binding)

**Decision:** Ship a creds-free DEFAULT `DomainsProvider` — an in-memory `Domain` store layered over
the `nodeDnsResolver()` default `DnsResolver` — bound as `provides[DomainsProviderRef]` from
`@ever-zero/plugin-ui`'s `register(reg)`. With ZERO cloud credentials and no `domains.provider:` selection,
a single project can `0 domains add`/`verify`/`attach` and the Domains page renders a real pool or the
honest empty state (`table.emptyText`). The typed not-provisioned path (FR-009) is reserved ONLY for an
EXPLICITLY-configured-but-missing LIVE provider; the default itself is never the not-provisioned path.
`verify` stays gated on a real `nodeDnsResolver()` match — creds-free does NOT mean fabricated.

**Rationale:** the cross-cutting framework-feature rule (every feature page must bind a creds-free
default provider so the LOCAL page shows real data or an honest empty state, never a hard "not
provisioned" error) — mirroring 051's creds-free `provider-secrets-ever` default. The `DnsResolver`
seam (D4) already gives a creds-free `nodeDnsResolver()`; the only addition is the in-memory store that
holds the full `Domain` state locally (the durable platform store is the sibling spec). Constitution
Principle 8 (the OSS default never forks the core; a LIVE backend swaps in behind the same ref) +
Principle 5 (verify still grounded on a real DNS match).

**Alternatives considered:**
- *No default — leave `DomainsProviderRef` unbound until a plugin provides it* — rejected: the page and
  verbs would hit the not-provisioned path with no credentials, contradicting the creds-free-default
  rule. The default makes the local experience honest and populated.
- *A fabricating default that fakes `verified`* — rejected outright: violates Principle 5 / the honesty
  rule; the default's `verify` is gated on a real DNS match like any provider.

---

## Boundary notes (explicitly out of scope, recorded so the seams are clean)

- **The edge-attach / routing leg** — wiring a verified domain to live traffic. The design: the termination point is the k8s Ingress host (`KUBERNETES_DEPLOY_URL_ENV`,
  `deploy-kubernetes/src/target.ts`) fronted by Cloudflare; a CF zone/record write would be a NEW
  module in `deploy-cloudflare` (today `zone-analytics.ts` is read-only analytics). This feature's
  `attach` is metadata-only; the routing leg is later work owned by the deploy targets.
- **Domain registration/purchase/transfer + DNS hosting** — never in scope; the user uses their own
  registrar. The provider proves control, it does not acquire.
- **The platform DB persistence** — `model Domain` + `model DomainAttachment` in
  the hosted platform's schema, the `serializeProjectEntry` extension, and a
  domains server-action — owned by a sibling PLATFORM spec that consumes this framework contract.
- **The Deployments page / deployment-lifecycle status** — a separate feature;
  this spec uses none of its `queued|building|ready|…` vocabulary (NFR-010).
- **The ever-048 UI surface spine** — the `DashboardPage` registry, the `UiSurfacePoint`
  (`definePoint<UiSurfaceContribution>('ever.ui-surface')`), the `PageContext.resolve` /
  `PageDataResolver` provider-resolution seam, and the `nav`/`table`/`key-value`/`status-badge` node
  kinds — owned by spec 048-ui-surface-contributions; this feature CONSUMES it (contributes the Domains
  page, resolves through its seam, reuses its node kinds) and adds none of the spine.

---

## Known gaps / follow-ups

1. **Five Governance rulings owed** — domain↔workspace vs ↔project ownership; many-projects-per-domain;
   legacy `deploy.domain` WRITER migrate-and-drop policy; default verification method; wildcard
   domains; verified-downgrade. Each has a shipped provisional default behind a seam (spec.md
   Clarifications). The legacy-domain UNION is now BINDING (FR-021), NOT a ruling — only the writer
   policy stays open.
2. **The durable `Domain` store is impl-owned.** The framework contract leaves where the full `Domain`
   state (challenge/status) is persisted to the impl — in-memory locally, the platform DB in the
   sibling spec. Only the verified NAME lands in the registry (the facts boundary).
3. **The `domains-dns` provider plugin is the first impl, not the contract.** The contract works with
   any impl (the fake resolver in tests is one); the plugin makes the runtime-install boundary
   explicit (Principle 9) but is optional/additive.
4. **The legacy/platform inconsistency must not be repeated.** The hosted
   platform's registry writer already dropped the `domain` field; the widening here keeps the
   legacy field, and a follow-up should reconcile the platform mirror in the sibling spec.
