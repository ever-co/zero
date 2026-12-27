# Implementation Plan: Deployments control surface (a persisted Deployment entity + history page)

**Spec**: ./spec.md · **Repo**: ever

> Scope: a persisted **Deployment** entity (the union of `ImmutableRender` + `DeployResult`/
> `DeployProvisioning` + a NEW build lifecycle), a swappable **DeployStore** that records a row at the
> single deploy chokepoint (`DeployOps.deploy()`) WITHOUT touching the `DeployTarget` socket, a
> read-first **DeploymentsProvider** (`DeploymentsProviderRef = defineToken('ever.deployments')`), an
> additive widening of `DeployTargetOps` with OPTIONAL `list`/`get`, a new `0 deployments` / `0 list`
> verb (closing the spec-034 open question), and a **Deployments dashboard page + detail view**
> contributed through the spec 048 `UiSurfacePoint` (from the plugin's `register(reg)`, with `nav`
> metadata, resolving its provider via the 048 `PageContext` seam) using the 048-added `table`/
> `metric`/`log-stream` node kinds PLUS the pre-existing tone-coded `badge` kind, backed by a creds-free
> default `DeploymentsProvider` over the local `DeployStore`. OUT of scope (separate work / separate
> repo): the host-side ship
> mechanics of each `DeployTarget` (spec 010 + the `deploy-*` plugins), the concrete per-host
> `DeployTargetOps`/provider implementation (ships with a hosted/self-host target), the platform
> Prisma `Deployment` model + cross-project page + relay ingestion (the hosted platform
> ), the 048 UI surface spine itself (spec 048), and the watch/`WatchInstallation`
> re-render path (spec 031). Everything traces to the design doc (§62, §32 Table 15, §37/§48, §15.2,
> §70.1, §67/§71.5, §72.8) and the design; nothing is
> invented. Genuine gaps are marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY (design doc / precedent) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pure ESM (`.js` type-only imports)** | Constitution Principle 12 (one TS runtime); CLAUDE.md code-style (NodeNext, ESM). The contracts are vendorable type-only `.ts` (the "vendored, not imported" discipline — CLAUDE.md Known Gotchas; precedent: `apps/cli/src/ops/contracts.ts` ← `034/contracts/ops-verbs.ts`). |
| The Deployment entity | **A union of existing fragments + a NEW lifecycle**, defined in `contracts/deployment.ts`, mirrored into the owning package's model | the canonical record is the union of `ImmutableRender` (contracts.ts:25) + `DeployResult`/`DeployProvisioning` (deploy-target.ts:127/148). The new `status` is a separate axis (SEAMS 7 — "don't overload provisioning"). |
| Build lifecycle status | **A NEW closed union `queued\|building\|ready\|error\|canceled\|unknown`, sticky once terminal** | no lifecycle status exists today. Kept ORTHOGONAL to `DeployProvisioning` (URL knowledge) per SEAMS 7. `unknown` + the no-fabricated-`building` rule honor NFR-006 / Principle 11 for fire-and-forget targets. |
| Persistence | **A swappable `DeployStore` seam** realizing the `TODO(M5)` render-store (artifact.ts:12); **local default = `ever.output/deployments.json`** | The design + the `TODO(M5)` marker. The local default is the additive sibling of the existing `ever.output/manifest.json` reader (artifact.ts:50) — dependency-free, host-independent, the conservative default. Provider-owned store is the swap. [NEEDS CLARIFICATION — FR-006.] |
| Recording site | **An additive WRAP around `DeployOps.deploy()`** (deploy-ops.ts:140) — never a change to `DeployTarget.deploy()` (deploy-target.ts:173) | the single chokepoint. The wrap writes `queued`→`ready\|error`; the socket + the `deploy` lifecycle hook stay byte-for-byte unchanged (improve additively, Principle 8, FR-005). |
| Read seam | **`DeploymentsProvider` behind `DeploymentsProviderRef = defineToken('ever.deployments')`** | The design; precedent `DeployTargetRef = defineToken('ever.deploy')` (tokens.ts:187), `DeployTargetOpsRef` (deploy-ops.ts:38). Read-first (list/get required) per the spec brief. Resolved once at boot (§37/§48, Principle 8/9). |
| Ops widening | **Widen `DeployTargetOps` (contracts.ts:65) with OPTIONAL `list`/`get`** | "the natural home, since promote/rollback/logs/inspect already live there". OPTIONAL so the existing eight members + `FakeDeployTarget` (deploy-ops.ts:93) stay assignable (improve additively, FR-012). |
| CLI verb | **`0 deployments` (alias `0 list`), mirroring `commands/inspect.ts`** | closes the `[NEEDS CLARIFICATION: 0 redeploy/0 list parity]` from 034 data-model:71. Promotes the internal-only `listRenders()` (artifact.ts:95) to a first-class verb. Deterministic/scriptable (`--json`, exit code) per 034 `OpsVerbResult` (contracts.ts:143, Principle 3). |
| Dashboard page | **A `DashboardPage` contributed via the spec 048 `UiSurfacePoint`** (`reg.get(UiSurfacePoint).add(...)` from `register(reg)`, after the built-ins, with `nav` metadata), NOT a `serve.ts` edit; it resolves its provider via `ctx.resolve(DeploymentsProviderRef)` | The design + GAP 1/8: today `serve.ts`'s `view(route)` is a hardcoded if/else and the plugin contributes only `ever.command`. Spec 048 added the page registry + `UiSurfacePoint` + the `PageContext` provider-resolution seam (FR-032) + nav composition (FR-033) so `0 ui` ROUTES the page and `/pages` lists it (FR-024); this feature is its first consumer. |
| Page data | **The page resolves a creds-free DEFAULT `DeploymentsProvider` via the 048 `ctx.resolve` seam** — NOT from `ctx.data` | 048 FR-032/`PageDataResolver`: `ctx.data` is the whole workspace and holds none of this feature's deployment history. A first-party plugin `provides[DeploymentsProviderRef]` a default over the local `DeployStore` (`ever.output/deployments.json`), so a zero-credential local project SEES its real history with an honest empty state only when the store is genuinely empty (cross-cutting creds-free rule, FR-024/FR-007). |
| IR node kinds | **Reuse the 048-added `table` / `metric` / `log-stream` kinds + the PRE-EXISTING `badge` kind — add NONE; redefine NONE** | the spec brief + the design: composing from existing kinds is the cheap, additive path. 048 added exactly five shared kinds (`nav`/`table`/`key-value`/`log-stream`/`metric`) so 049 invents none (048 §3). `badge` (`{ tone; text }`, catalog.ts:60) and `status-badge` (`{ status; label }` over a CLOSED enum, catalog.ts:105) are PRE-EXISTING — 049 reuses `badge` for the tone-coded lifecycle/url state and MUST NOT redefine `status-badge` as `{ tone; text }` (an incompatible third shape). The list is `table` (two-axis cells), summary is `metric`, state is `badge`, detail logs are `log-stream`. |
| Detail logs | **A `log-stream` DOM/WebSocket mount over a token-gated loopback socket** — drains/streams `DeployTargetOps.logs()` (contracts.ts:85) | The design (`logs`/`inspect` already model the drill-down). NEVER an iframe (Principle 6, NFR-007); reuses the 019 loopback-bind + per-session token pattern (019 FR-023). |
| Render tiers | **List = `cached` (deterministic store derivation); detail = `live` (log mount)** | §67/§71.5 (same tiers/cache as any site); Principle 4 (cache-first). 019 precedent: list/settings cached, console view live (019 FR-019). NFR-003. |
| Config / selection | **Declarative `ever.yml` — the provider token is selected like any provider** | Principle 1 (declarative YAML); §32 Table 15 (one target per env). No `ever.config.ts`. |
| Storage format | **JSON index (`ever.output/deployments.json`), parsed with `JSON.parse`** | mirrors the existing `manifest.json` reader (artifact.ts:50). `ever.output/` is NEVER committed to the data repo (Principle 1, contracts.ts:29). |
| Testing | **Vitest** — contract tests over the union/store/provider/verb/projectors; golden fixtures of Deployment rows | CLAUDE.md (vitest everywhere); creds-free, no live host (CLAUDE.md "tests must never require live credentials"). |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (the `DeployTarget`/`DeployResult`/`DeployProvisioning`/`BuildArtifact` contracts the Deployment union is built from — deploy-target.ts) — peer; the canonical fragment shapes live here.
- `ever-zero-cli`'s ops surface (`DeployTargetOps`, `ImmutableRender`, `RenderTrace`, `InspectReport`, the verb wiring + `DeployOps.deploy()` chokepoint) — the verb + the recording wrap land here; the contracts are vendored (contracts.ts).
- `@ever-zero/plugin` (`defineToken` for `DeploymentsProviderRef`; `definePoint`/`UiSurfacePoint` from spec 048) — the provider token + the page contribution mechanism (Principle 8/9).
- `@ever-zero/plugin-ui` (the `DashboardPage` registry + the `PageContext.resolve` seam + the `DashboardNode` catalog widened by 048 with `table`/`metric`/`log-stream` etc., plus the pre-existing `badge`/`status-badge` kinds) — the page + projectors register here, and `@ever-zero/plugin-ui` re-binds the creds-free default provider for the dashboard.
- `yaml`/`JSON` for the local store index; no new runtime dependency otherwise.

**The feature deliberately does NOT depend on:** the hosted platform, Postgres/Prisma, any third-party host SDK — the host-side ship + the concrete provider impl live in the `deploy-*` plugins and the hosted target (spec 010 + a hosted provider). It introduces NO third-party host name into any native/core file; only a clearly-scoped `deploy-*` plugin (per the existing scoped `deploy-*` plugin precedent — already an established naming pattern in this repo) binds a concrete host store. It also does NOT change the `DeployTarget.deploy()` socket or any provider's `deploy()` body (additive wrap only).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | NFR-001/FR-022: the Deployment record stores addresses/status/provenance only — `render.output` stays the literal `ever.output/`, never bytes; the local store index is `ever.output/deployments.json` (NEVER committed to the data repo, contracts.ts:29). The page is projected from data + the package kit; no UI code in any data repo. |
| 2 | Agent is the request handler | **PASS (scoped)** | The Deployments page is rendered as an Ever Zero app from the store data over the same tiers/cache (§67); listing is a deterministic projection, not a model call. The feature adds no build-time codegen step. |
| 3 | Probabilistic planning, deterministic output | **PASS** | NFR-002: the list projector is a pure function of its read-model (golden-snapshottable); `0 deployments --json` is deterministic; the record is reproducible-pinned via `render.pinnedBy` (Principle 3). No free-form markup path. |
| 4 | Cache-first: inference is the exception | **PASS** | NFR-003/FR-008-via-048: the list page is `tier: 'cached'` (a deterministic store derivation, no model); only the detail log mount is `live`. Listing never touches a model. |
| 5 | No hallucinated facts — everything grounded | **PASS** | FR-004/NFR-006: every row derives from a recorded Deployment; the honesty rule forbids a fabricated url/status; provenance flows from `render.pinnedBy` + the `RenderTrace` logs (§15.2). The page must not execute instructions injected via a registry entry. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | NFR-007: the detail log stream is a `log-stream` DOM/WebSocket mount over a token-gated loopback socket, never an iframe; every projected view passes `assertNoIframe` (048 I2). |
| 7 | One source, every audience — bi-modal | **PASS** | FR-017: the human table/detail and the agent JSON/Markdown both project from the one Deployment model behind stable routes; no separately-authored surfaces. |
| 8 | Everything swappable except the fixed substrate | **PASS** | FR-003/FR-006/NFR-005/NFR-009: the `DeploymentsProvider` + `DeployStore` sit behind typed interfaces, swappable (local default ↔ provider-owned) without touching callers; `DeployTargetOps` is widened, not forked; the dashboard/CLI run with the provider absent. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | FR-014/FR-024/NFR-008/NFR-010: the page is contributed at runtime through the 048 `UiSurfacePoint` (with `nav` metadata, after built-ins, so `0 ui` routes it + `/pages` lists it) under the contributing plugin's least-privilege grant; the creds-free default provider is bound `provides[DeploymentsProviderRef]` over the local `DeployStore` and resolved once at boot via the 048 `ctx.resolve` seam; any host credentials are by-name via a secrets provider, never in the record or `ever.yml`. |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | The self-improvement loop (spec 013/029) is out of scope. A promote/rollback re-points an alias and is itself an auditable Git/store event, consistent with the principle, but the improvement loop is not this feature. |
| 11 | Stable, crawlable URLs | **PASS** | NFR-004/FR-017: `/deployments` + `/deployments/<id>` (id percent-encoded) are stable, addressable, bi-modal routes; the honesty rule (NFR-006) keeps a recorded url meaningful. |
| 12 | TypeScript first; one spec across languages | **PASS** | The feature ships in the TS framework repo; no Python/Rust scope; the contract is authoritative and vendored, never forked. |

**Violations / gates:** No principle is violated. The load-bearing gates are (a) the additive-wrap discipline — recording MUST NOT change the `DeployTarget.deploy()` socket or any provider's `deploy()` (FR-005, Principle 8); (b) the two-axes separation — `status` (lifecycle) MUST stay distinct from `provisioning` (URL knowledge) (FR-008); and (c) the honesty rule — never fabricate a url/status, and a failed persist never fails the deploy nor writes a fabricated row (NFR-006, Principle 11). Five genuine `[NEEDS CLARIFICATION]` items (below) are open questions routed to Governance, not constitutional conflicts.

## Project Structure

Real paths this feature creates/edits in the `ever` monorepo. The Deployment model + store + verb land in `ever-zero-cli` (where the ops surface + the `DeployOps.deploy()` chokepoint already live); the page + projectors land in `@ever-zero/plugin-ui` (registered via the 048 surface); the provider token lands in `@ever-zero/plugin` (next to the other deploy tokens). The contracts are authored here and vendored into the packages.

```
docs/specs/049-deployments/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    deployment.ts              # the canonical Deployment entity (union + new lifecycle) + CurrentDeploymentPointer
    deployments-provider.ts    # DeploymentsProvider + DeploymentsProviderRef('ever.deployments') + DeployStore + widened DeployTargetOps + the verb
    deployments-page.ts        # the Deployments DashboardPage (nav metadata; resolves DeploymentsProviderRef via ctx.resolve) + detail page + projectors (over 048 table/metric/log-stream + pre-existing badge)

packages/plugin/src/
  tokens.ts                    # ADD: DeploymentsProviderRef = defineToken<DeploymentsProvider>('ever.deployments')  (next to DeployTargetRef:187)

apps/cli/src/ops/
  contracts.ts                 # WIDEN (vendored): DeployTargetOps += OPTIONAL list/get; ADD the Deployment/DeploymentStatus/DeployStore mirrors
  deployment.ts                # NEW: the Deployment model (mirror of contracts/deployment.ts) + the local DeployStore (ever.output/deployments.json)
  deploy-store.ts              # NEW: the dependency-free local DeployStore default (record/update/list/get) — the TODO(M5) render-store realized
  deploy-ops.ts                # EDIT (additive wrap): RecordedDeployWrap around DeployOps.deploy() — queued→ready|error; no socket change
  artifact.ts                  # EDIT (additive): promote listRenders/latestRender/resolveRender as the store's read-path fallback (keep the manifest.json reader)
apps/cli/src/commands/
  deployments.ts               # NEW: the `0 deployments` (alias `0 list`) verb — mirrors commands/inspect.ts; resolves the provider; --env/--project/--limit/--json
apps/cli/test/
  deployment-model.test.ts     # NEW: the union/sticky-terminal/honesty invariants
  deploy-store.test.ts         # NEW: record/update/list/get + sticky terminal + empty-is-ok
  deploy-ops-record.test.ts    # NEW: the chokepoint wrap records queued→ready|error; a failed persist does NOT fail the deploy
  deployments-verb.test.ts     # NEW: newest-first, --json, empty/ not-configured states, exit codes

packages/plugins/ui/
  contracts/
    deployment.ts              # in-package re-export of the Deployment contract (source of truth: contracts/deployment.ts)
  src/render/
    render-deployments.ts      # NEW: projectDeploymentsList + projectDeploymentDetail (pure data → 048 IR nodes)
    deployment-badges.ts       # NEW: the single lifecycle/url tone mapping (DeploymentBadges)
  src/surface/
    deployments-page.ts        # NEW: the DeploymentsPage + DeploymentDetailPage descriptors + the UiSurfaceContribution
  src/plugin.ts                # EDIT (additive): register the deployments UiSurfaceContribution via reg.get(UiSurfacePoint)  (no serve.ts router edit)
  test/
    render-deployments.test.ts # NEW: IR projection (table/metric/badge/log-stream — existing kinds only, no redefined status-badge); empty-state; two-axes; no-iframe; cached vs live tier
    deployments-page.test.ts   # NEW: the page is contributed (not hardcoded); routes; nav metadata; assertNoIframe
  fixtures/
    deployments/               # NEW: golden Deployment rows (ready+provisioned, ready+pending-url, error, canceled, rolled-back) for tests + quickstart

# NOT created here (separate repo / separate feature — boundary made explicit):
#   the concrete per-host DeployTargetOps/DeploymentsProvider impl                 — ships with a hosted/self-host deploy-* target (spec 010), OUT OF SCOPE
#   the host-side ship mechanics of DeployTarget.deploy()                          — packages/plugins/deploy-* (spec 010), OUT OF SCOPE
#   the 048 UI surface spine (DashboardPage registry, UiSurfacePoint, the node kinds) — spec 048, CONSUMED not created
#   the platform Prisma Deployment model + cross-project page + relay ingestion    — the hosted platform, OUT OF SCOPE
```

Notes:
- The Deployment model + store + verb live in `ever-zero-cli` because the ops surface (`DeployTargetOps`), the immutable-render contract, and the `DeployOps.deploy()` chokepoint already live there; putting the record next to them keeps the recording wrap local and the verb a thin sibling of `commands/inspect.ts`.
- The contracts are **vendored, not imported** (CLAUDE.md Known Gotchas): `apps/cli/src/ops/contracts.ts` is widened to mirror `contracts/deployments-provider.ts`, exactly as it already mirrors `034/contracts/ops-verbs.ts`. When a contract changes, update both the spec and the vendored copy.
- The page registers through the 048 `UiSurfacePoint` so **`serve.ts`'s `view(route)` router is NOT edited** — the design the right way (a contribution, not a hardcoded route).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded + §62/§32/§37/§15.2/§67):

1. **The Deployment union shape** — exactly which fields come from `ImmutableRender` vs `DeployResult`/`DeployProvisioning` vs are NEW; why `status` is a separate axis from `provisioning` (GAP 3). (Resolves FR-001/FR-008.)
2. **Deployment id vs renderId identity** — own opaque id (1 render : N deployments) vs aliasing the renderId. (Resolves/records FR-002 — [NEEDS CLARIFICATION].)
3. **DeployStore ownership + format** — provider-owned vs core-owned local `ever.output/deployments.json`; the `TODO(M5)` render-store seam (artifact.ts:12). (Records FR-006 — [NEEDS CLARIFICATION].)
4. **The recording chokepoint** — wrapping `DeployOps.deploy()` (deploy-ops.ts:140) additively vs touching the `deploy` lifecycle hook; the queued→ready|error transitions; failed-persist-never-fails-deploy. (Resolves FR-005/NFR-006.)
5. **Lifecycle for fire-and-forget targets** — what `status` a target with no observable mid-flight state may report; never a fabricated `building`. (Records FR-019 — [NEEDS CLARIFICATION].)
6. **Read seam shape** — `DeploymentsProvider` read-first (list/get required; current/promote/rollback optional) vs putting everything on the widened `DeployTargetOps`; how the two relate. (Resolves FR-003/FR-012.)
7. **The `0 deployments` / `0 list` verb** — mirroring `commands/inspect.ts`; the alias; the empty / not-configured states; closing the 034 open-q (034 data-model:71). (Resolves FR-011/FR-013/FR-023.)
8. **The page via the 048 surface** — contributing a `DashboardPage` through `UiSurfacePoint` (with `nav` metadata, after built-ins, so `0 ui` routes it + `/pages` lists it), resolving its data via the 048 `PageContext` seam (`ctx.resolve(DeploymentsProviderRef)`) backed by a creds-free default provider over the local `DeployStore`, and reusing the 048-added `table`/`metric`/`log-stream` + the pre-existing `badge` kinds (never redefining `status-badge`) vs adding a new kind or editing `serve.ts` (GAP 1; 048 FR-024/FR-032). (Resolves FR-014/FR-015/FR-024.)
9. **Current-pointer semantics under rollback** — alias target vs newest-ready; the `rolledBack` flag. (Records FR-010/FR-018 — [NEEDS CLARIFICATION].)

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design finding.

## Phase 1 — Design

- **`data-model.md`** — the entities as TS-ish interfaces + their validation/relationships: `Deployment` (the union), `DeploymentStatus` (the new axis), `DeployProvisioning`/`NotProvisionedReason` (kept), `CurrentDeploymentPointer`, `DeploymentsProvider`/`DeployStore`, the widened `DeployTargetOps`, the page read-models, and the on-disk `ever.output/deployments.json` index shape — with the cross-cutting invariants (two-axes, sticky-terminal, honesty, content-free, additive-only).
- **`contracts/`**:
  - `deployment.ts` — the canonical `Deployment` entity (union + new lifecycle) + `CurrentDeploymentPointer`, with the kept `DeployProvisioning`/`NotProvisionedReason`.
  - `deployments-provider.ts` — `DeploymentsProvider` + `DeploymentsProviderRef('ever.deployments')` + `DeployStore` + the additively-widened `DeployTargetOps` + the `0 deployments` verb shape.
  - `deployments-page.ts` — the Deployments `DashboardPage` (with `nav` metadata, resolving its provider via the 048 `ctx.resolve` seam) + detail page (satisfying 048's `DashboardPage`) + the projectors over the 048-added `table`/`metric`/`log-stream` kinds plus the pre-existing tone-coded `badge` (no redefined `status-badge`).
- **`quickstart.md`** — how a developer exercises the feature once built: deploy to record a row, `0 deployments`/`0 deployments --json`, open the Deployments page (list with two-axis states + per-env current pointer), open a deployment detail (inspect + live log stream, no iframe), promote/rollback where supported, confirm the not-configured/empty states, and confirm bi-modal JSON.

## Complexity & Risks

- **The additive-wrap discipline (the load-bearing one).** Recording MUST be a wrap around `DeployOps.deploy()`, NOT a change to the `DeployTarget.deploy()` socket or any provider's `deploy()` body. The risk is leaking a store dependency into the socket (every `deploy-*` plugin would then have to know about recording). Mitigation: the wrap lives entirely in `apps/cli/src/ops/deploy-ops.ts`; the `DeployTarget` interface is untouched; a contract test asserts the socket signature is byte-for-byte unchanged and `FakeDeployTarget` still satisfies it.
- **Two-axes conflation.** The new `status` (lifecycle) and the existing `provisioning` (URL knowledge) are easy to collapse into one field, which would lie about either the build or the URL. Mitigation: they are separate fields with separate badges; a fixture with `status: 'ready'` + `provisioning: pending` is a first-class valid case and a test asserts both render distinctly (FR-021).
- **The honesty rule under fire-and-forget targets.** Every first-party target is fire-and-forget; there is no truthful `building` to show. Mitigation: the lifecycle maps `queued`→`ready|error` with an `unknown` escape hatch, and the recording wrap never emits a fabricated `building`. A failed persist must not fail the deploy — recording is best-effort (NFR-006).
- **`0 list` naming collision.** `0 list` is an intuitive alias but must not shadow another verb. Mitigation: `0 deployments` is the canonical verb; `0 list` is a thin alias delegating to it (mirrors the `0 env pull`/`0 pull` alias pattern, 034 contracts.ts:115); a wiring test asserts no collision with the existing `OpsVerbName` set.
- **Reusing the 048 surface correctly.** The page must be CONTRIBUTED through `UiSurfacePoint`, not hardcoded into `serve.ts`. Mitigation: a test asserts `serve.ts`'s router is unedited and the page arrives via a `UiSurfaceContribution`; the projectors emit only existing 048 node kinds (`assertNoIframe` + a catalog-kind allowlist test).
- **Five genuine `[NEEDS CLARIFICATION]` items (routed to Governance; each has a shipped provisional default behind a seam — see spec.md Clarifications):**
  - *FR-002* — deployment id vs renderId identity. **Shipped: own opaque id** (1 render : N deployments); `id === render.id` only as a degenerate store choice.
  - *FR-006* — DeployStore ownership. **Shipped: local `ever.output/deployments.json` default** behind the `DeployStore` swap seam.
  - *FR-019* — fire-and-forget lifecycle. **Shipped: `queued`→`ready|error`, never a fabricated `building`** (+ `unknown`).
  - *FR-010/FR-018* — current-pointer under rollback. **Shipped: `current` = alias target, `latest` = newest-ready, `rolledBack` flag.**
  - *Retention/rollback-depth window* — inherited from the `TODO(M5)` render-store deferral (artifact.ts:12). **Shipped: retain all rows pending a ratified window.**

## Progress

- [ ] Spec read; all FR/NFR traced to the design + design §§ (§62/§32/§37/§15.2/§67/§70.1)
- [ ] Phase 0 research complete (`research.md`) — 9 decisions with rationale + alternatives
- [ ] Constitution Check passed (Principles 1, 3, 4, 6, 8, 9, 11 explicitly honored; no unjustified violation)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [ ] `Deployment` defined as the additive union (no existing field dropped) with `status` separate from `provisioning`
- [ ] `DeployStore` records at the chokepoint via an additive wrap; `DeployTarget.deploy()` socket proven unchanged; failed-persist-never-fails-deploy
- [ ] `DeploymentsProviderRef = defineToken('ever.deployments')` read-first; `DeployTargetOps` widened with OPTIONAL `list`/`get` (existing impls + `FakeDeployTarget` assignable)
- [ ] `0 deployments` / `0 list` verb closes the 034 open question; scriptable (`--json`, exit codes); empty + not-configured states clean
- [ ] Deployments page CONTRIBUTED through the 048 `UiSurfacePoint` (from `register(reg)`, after built-ins, with `nav` metadata, no `serve.ts` router edit) so `0 ui` ROUTES it + `/pages` lists it; reuses existing kinds only (048-added `table`/`metric`/`log-stream` + pre-existing `badge`; `status-badge` NOT redefined); list `cached`, detail `live`; two-axes distinct; no iframe
- [ ] A creds-free DEFAULT `DeploymentsProvider` is `provides[DeploymentsProviderRef]` over the local `DeployStore`; the page resolves it via the 048 `ctx.resolve` seam (not `ctx.data`) — local history SHOWN with zero credentials, honest `table.emptyText` only when empty (FR-024)
- [ ] Surfaces bi-modal behind stable routes `/deployments`, `/deployments/<id>`
- [ ] Five `[NEEDS CLARIFICATION]` items each have a shipped provisional default behind a documented seam; routed to Governance
