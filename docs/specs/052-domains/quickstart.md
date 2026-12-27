# Quickstart — Domains: add existing domains, verify ownership, attach to projects

**Feature**: `052-domains` · **Plan**: ./plan.md · **Spec**: ./spec.md

How a developer exercises and verifies the Domains surface once it is built. Every step maps to an
acceptance scenario in the spec and a requirement that traces to the design doc (§32/§37/§45/§62/§67). **Add-existing-only**: nothing here registers or buys a domain — every
step proves the user already controls one.

> Prereq: a local Ever Zero install (the `0` binary) and an `ever-workspace` repo with at least one project
> (the sample at `packages/plugins/ui/fixtures/ever-workspace/`). NO cloud credentials are needed: the
> creds-free DEFAULT `DomainsProvider` (an in-memory store over `nodeDnsResolver()`, bound as
> `provides[DomainsProviderRef]` by `@ever-zero/plugin-ui`, FR-018) backs every step below for a single
> project. A LIVE backend (e.g. a `domains-dns` plugin) swaps in behind the same ref; in tests a fake
> provider with a programmable `DnsResolver` is injected. You control a domain whose DNS you can edit
> (e.g. `careers.acme.com`).

---

## 1. Add an existing domain → get the DNS record to publish (FR-002/FR-003 · scenario 1)

```bash
0 domains add careers.acme.com
#  + tracking careers.acme.com  (status: pending)
#  Publish this DNS record to prove ownership:
#    TYPE   TXT
#    NAME   _ever-challenge.careers.acme.com
#    VALUE  ever-verify=Vp3k…  (a one-time token)
```

**Verify:**
- The domain is recorded with `status: pending` and a `DomainVerificationChallenge` is shown
  (method `dns-txt` by default — pass nothing for TXT, or a `--method dns-cname` for CNAME).
- **No registration, billing, or registrar call happened** — Ever Zero only began tracking an EXISTING
  domain (FR-003, FR-017).

> Edge: with the creds-free DEFAULT provider bound (FR-018), `0 domains add` works with ZERO
> credentials. The not-provisioned path (the typed `DomainsProviderNotProvisionedError`, code
> `domains-provider-not-provisioned` — the shipped domains-specific error, distinct from the deploy
> `DeployTargetNotProvisionedError`) fires ONLY for an EXPLICITLY-configured-but-missing LIVE provider
> (a `domains.provider:` selection that did not resolve) — never the default, and never a fabricated
> success (FR-009, FR-018, NFR-006).
> Edge: `0 domains add *.acme.com` (wildcard) is rejected with a typed `invalid-name`.
> [NEEDS CLARIFICATION — wildcards in scope? Shipped default: rejected. Routed to Governance.]

---

## 2. Verify BEFORE publishing the record → honest failure (FR-006 · scenario 2)

```bash
0 domains ls
#  careers.acme.com   pending
0 domains add careers.acme.com   # idempotent — same claim (scenario 10)
# run verify before publishing the record:
0 domains verify careers.acme.com
#  careers.acme.com   failed   (no matching DNS record found)
```

**Verify:** the `DnsResolver` finds no matching TXT token, so the domain becomes `failed` — re-checkable,
**never `verified`** (FR-006, NFR-002). A second `0 domains add careers.acme.com` returns the SAME
claim (idempotent, one row), because the FQDN is normalized lowercase before comparison (FR-001).

---

## 3. Publish the record, then verify → real ownership proof (FR-006 · scenario 3)

Add the shown TXT record at your DNS host, wait for propagation, then:

```bash
0 domains verify careers.acme.com
#  careers.acme.com   verified   (verifiedAt 2026-06-29T…Z)
```

**Verify:**
- The `DnsResolver` returns a real match for the issued token; the domain flips to `verified` with
  `verifiedAt` set, and becomes attachable.
- `verify` is **idempotent and pollable** — running it again is safe and re-confirms (NFR-008).

> Edge: a transient DNS/network FAULT (SERVFAIL) is surfaced distinctly from a clean no-record — a
> fault is NOT reported as a successful `failed` verification (FR-014).

---

## 4. Attach the verified domain to a project → reviewable Git diff, no edge write (FR-004/FR-008 · scenarios 4, 6)

```bash
0 domains attach careers.acme.com acme-careers
#  attached careers.acme.com → acme-careers
git -C ./fixtures/ever-workspace diff projects/acme-careers.yml
#  + deploy:
#  +   domains:
#  +     - careers.acme.com
```

**Verify:**
- The attachment is recorded (`attachedProjectIds` includes `acme-careers`) and the verified NAME is
  mirrored into the project's `deploy.domains` registry list as a **reviewable Git diff** (FR-008,
  NFR-007).
- The registry holds the **name only** — no challenge, no status, no token (NFR-001, Principle 9).
- **No edge/router/zone write occurred** — attach is metadata-only; routing the domain to live traffic
  is the out-of-scope leg (NFR-002).
- Attach the same verified domain to a SECOND project — both attachments are recorded (many projects
  per domain, FR-011).

> Edge: attaching an UNVERIFIED domain is rejected with a typed `not-verified` error and writes
> nothing (FR-004, scenario 5).

---

## 5. Confirm the legacy single-domain field is still honored (FR-012 · scenario 7)

The fixture project `projects/legacy-domain.yml` carries the LEGACY single string
`deploy.domain: "old.example.com"`. After this feature:

```ts
// The per-project attached SET is the framework reader, NOT `0 domains ls` (which returns the
// provider POOL). See packages/plugins/ui/test/registry-domains.test.ts.
import { attachedDomainsOf } from '@ever-zero/plugin-ui';
attachedDomainsOf(project.deploy);
//  → ["old.example.com", …deploy.domains[]]  (de-duplicated union)
```

**Verify:** the legacy `deploy.domain?: string` still parses, round-trips, and is BINDINGLY counted
among the project's attached domains alongside `deploy.domains` — the framework `attachedDomainsOf(deploy)`
helper returns the de-duplicated union `deploy.domain ∪ deploy.domains` (FR-021), so nothing is lost.
`0 domains ls` reports the provider POOL only; the per-project attached union is read through
`attachedDomainsOf(deploy)`, asserted in `packages/plugins/ui/test/registry-domains.test.ts` (a
legacy-only entry survives — FR-012, FR-021, NFR-004).

> The UNION is BINDING (FR-021), not a clarification. [NEEDS CLARIFICATION — FR-012: only the WRITER
> policy is open — migrate-and-drop the legacy field on next write, or keep both? Shipped default: keep
> both, migrate opportunistically on next write. Routed to Governance.]

---

## 6. Open the Domains dashboard page (FR-010/FR-019/FR-020/FR-022 · scenarios 10, 11, 12)

Run `0 ui` and navigate to `/domains`. The page is CONTRIBUTED through the ever-048 `UiSurfacePoint`
(a `UiSurfaceContribution` carrying a `DashboardPage` with `nav: { group: 'Project', label: 'Domains' }`,
registered after the built-ins) — so it ROUTES and appears in the nav, it is not a bare IR builder.

```bash
curl -s "$DASHBOARD/_ever/api/v1/pages" | jq '.data.pages[] | select(.id=="domains")'
#  { "id":"domains", "route":"/domains", "title":"Domains", "plugin":"@ever-zero/plugin-ui", "nav":{...} }
```

**Verify:**
- `0 ui` ROUTES the page at `/domains` and composes its `nav` chrome region (048 FR-033) so it is SEEN
  in the navigation; `GET /_ever/api/v1/pages` LISTS it with its `plugin` attribution (048 FR-024) —
  proving it is a real contributed, navigable surface (scenario 11).
- The page resolves ITS provider through 048's `PageContext.resolve(DomainsProviderRef)` /
  `PageDataResolver` seam (NOT `ctx.data`). With the creds-free default provider it renders the real
  `Domain[]` pool; with an unbound/ungranted ref it renders the HONEST EMPTY STATE (`table.emptyText`
  "no domains tracked — run `0 domains add <name>`"), never a hard "not provisioned" error (scenario
  12, 048 FR-032).
- A `table` lists the tracked domains, one row each, where the verification status is the PRE-EXISTING
  `status-badge` kind (`{ status; label }`, the closed lifecycle enum mapped from
  `pending`/`verifying`/`verified`/`failed`) — REUSED, not redefined.
- Selecting a domain (`/domains/<name>`, name percent-encoded) shows the DNS record to publish in a
  ever-048 `key-value` (masked-capable) detail, a **Verify** action, and an **Attach to project**
  action (scenario 10).
- The page is produced **from data through the kit** reusing only existing ever-048 node kinds —
  inspect the workspace repo: it holds no domains UI code, only YAML facts (Principle 1, NFR-001). No
  `<iframe>` anywhere (Principle 6).

---

## 7. Detach / remove (FR-007)

```bash
0 domains detach careers.acme.com acme-careers   # metadata write only; idempotent
0 domains rm careers.acme.com                     # detaches from all projects (or rejects if still attached)
```

**Verify:** detach removes the attachment + the `deploy.domains` entry (reviewable diff); `remove` stops
tracking the domain entirely and leaves no orphaned `deploy.domains` entry in any project (FR-007). The
user's own DNS records are theirs to clean up — Ever Zero never touched them.

---

## Acceptance trace

| Step | Scenario | Requirement(s) |
|---|---|---|
| 1 | 1, 8, 9, 13 | FR-001, FR-002, FR-003, FR-009, FR-016, FR-017, FR-018, NFR-006 |
| 2 | 2, 13 | FR-001, FR-005, FR-006, NFR-002 |
| 3 | 3 | FR-006, FR-014, NFR-002, NFR-006, NFR-008 |
| 4 | 4, 5, 6 | FR-004, FR-008, FR-011, NFR-001, NFR-002, NFR-007 |
| 5 | 7 | FR-012, FR-021, NFR-004 |
| 6 | 10, 11, 12 | FR-010, FR-019, FR-020, FR-022, NFR-001, NFR-009 (Principles 1, 6); 048 FR-024/FR-032/FR-033 |
| 7 | — | FR-007, NFR-007 |

> Built creds-free: every verify step in tests runs against a programmable fake `DnsResolver` (no live
> DNS, no credentials — CLAUDE.md). The `node:dns/promises` default binds only the real run.
