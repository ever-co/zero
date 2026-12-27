# Phase 0 — Research: Deployments control surface (a persisted Deployment entity + history page)

**Feature**: `049-deployments` · **Plan**: ./plan.md · **Spec**: ./spec.md

Decisions are grounded in the design doc (§62 immutable renders / promote-rollback / the environment model, §32 Table 15 one-target-per-env, §37/§48 boot-time resolution, §15.2 provenance traces, §70.1 inspect, §67/§71.5 the dashboard rendered as an Ever Zero app, §72.8 the optional dashboard plugin) and the design — the dense reads over the real `packages/core/src/deploy/deploy-target.ts`, `apps/cli/src/ops/contracts.ts`, `apps/cli/src/ops/artifact.ts`, `apps/cli/src/ops/deploy-ops.ts`, and `packages/plugins/ui/src/server/serve.ts`. Nothing is invented. Genuine gaps are marked `[NEEDS CLARIFICATION]` and routed to Governance rather than guessed.

Each decision: **Decision / Rationale / Alternatives considered.**

---

## D1. The Deployment union shape (and why `status` is a separate axis)

**Decision:** Define a single canonical `Deployment` as the additive UNION of three fragments: the shipped `ImmutableRender` (`render: { id, env, commit, output, pinnedBy }`, from `apps/cli/src/ops/contracts.ts:25`), the per-deploy `DeployResult` (`target`, optional `url`, optional `DeployProvisioning`, from `deploy-target.ts:148`), and NEW fields — a build-lifecycle `status`, `createdAt`, optional `readyAt`, `source: 'cli'|'console'`, and optional `aliasedAs`. Keep `DeployProvisioning`/`NotProvisionedReason` verbatim for URL knowledge; the new `status` is a SEPARATE axis.

**Rationale:** The design spells out exactly this union ("It should be the *union* of the existing fragments") and GAP 3 establishes the missing piece ("There is no `queued|building|ready|error|canceled` deployment-lifecycle status anywhere"). SEAMS 7 is explicit that the two must not be merged: "`DeployProvisioning` + `NotProvisionedReason` … are the existing typed vocabulary for 'URL not known yet' — reuse them verbatim … add the *separate* lifecycle `status` for build progress (don't overload provisioning)." `ImmutableRender` is "the richest existing 'deployment-shaped' entity" but is a render artifact, not a deploy event — hence the union. Principle 3: `render.pinnedBy` keeps the deployment reproducible.

**Alternatives considered:**
- *Overload `DeployProvisioning` with lifecycle states* — rejected the design (don't overload provisioning); it would conflate "is the URL known?" with "did the build finish?", lying about one or the other.
- *Make `Deployment` just an alias of `ImmutableRender`* — rejected: a render has no url/status/timestamps/who; it cannot answer "is it live?".
- *Store the `DeployResult` as-is* — rejected: `DeployResult` is ephemeral (returned then discarded), has no id/timestamps, and is not a record.

---

## D2. Deployment id vs renderId identity

**Decision:** A `Deployment` carries its OWN opaque `id`, DISTINCT from `render.id` — a deploy event re-ships an immutable render, so the relationship is 1 render : N deployments. `render.id` stays separately addressable for promote/rollback. This is **[NEEDS CLARIFICATION — FR-002]**; the shipped provisional default is the own-opaque-id model, with a single-deploy-per-render store permitted to mint `id === render.id` as a degenerate case (never a contract guarantee).

**Rationale:** "promote/rollback operate on `renderId`, not on a deployment id. There is no notion of a deployment that *is* the union of (render + alias + url + status)." The union (D1) creates that notion, so it needs its own identity; otherwise two deploy events of the same render would be indistinguishable. §62: promote/rollback re-point at an existing *render*, so the renderId must remain addressable independently.

**Alternatives considered:**
- *`Deployment.id === render.id`* — rejected as the contract: collapses two deploy events of one render; but allowed as a degenerate store choice for a target that only ever deploys a render once.
- *No deployment id (key on env+timestamp)* — rejected: fragile, not stably addressable for `/deployments/<id>` (Principle 11).

---

## D3. DeployStore ownership + on-disk format

**Decision:** Persist through a swappable `DeployStore` interface (`record`/`update`/`list`/`get`) that realizes the `TODO(M5)` render-store (`apps/cli/src/ops/artifact.ts:12`). The shipped default is a dependency-free LOCAL store reading/writing `ever.output/deployments.json` — the additive sibling of the existing `ever.output/manifest.json` reader (`artifact.ts:50`). Where the store ultimately LIVES (core-owned local vs provider-owned durable host record) is **[NEEDS CLARIFICATION — FR-006]**; the local default is the conservative, host-independent baseline and the interface is the swap seam.

**Rationale:** "Promote `listRenders`/`latestRender`/`resolveRender` … from internal helpers to the backing read-path of `DeployTargetOps.list/get`, and replace the file-local `ever.output/manifest.json` reader with the durable `DeployStore` (the `TODO(M5)` deferral)." The `TODO(M5)` marker itself (`artifact.ts:12`) names "the live deploy store (infra, M5)" as the deferred backing. `ever.output/` is NEVER committed to the data repo (`contracts.ts:29`, Principle 1), so a JSON index there is content-free and safe. Mirroring the `manifest.json` reader keeps the default dependency-free.

**Alternatives considered:**
- *Only a provider-owned store* — rejected as the default: leaves the local/creds-free path (the `0` binary's offline mode, CLAUDE.md) with no history; the local default must work with no host.
- *A SQLite/DB cache* — rejected: heavier than needed; `ever.output/` JSON mirrors the existing manifest pattern and stays creds-free.

---

## D4. The recording chokepoint (additive wrap; honesty)

**Decision:** Record a `Deployment` row by an additive WRAP around `DeployOps.deploy()` (`apps/cli/src/ops/deploy-ops.ts:140`) — write a `queued` row, run the underlying deploy, then `update` to `ready` (with the learned url/provisioning) or `error`. The `DeployTarget.deploy()` socket (`deploy-target.ts:173`), the `deploy` lifecycle hook, and every provider's `deploy()` body stay byte-for-byte unchanged. A failed PERSIST MUST NOT fail the deploy — recording is best-effort and logged (NFR-006).

**Rationale:** "The single chokepoint is `DeployOps.deploy()` … Wrap `target.deploy(ctx)` to write a `Deployment` row (id, status transitions, url, commit, timestamps) — additive, no socket change." The design: "`DeployTargetRef` … + `DeployTarget.deploy()` stay the swap point for *how* a deploy ships; the new `DeployStore`/`DeployTargetOps.list` stay the swap point for *recording/enumerating*. Keep these orthogonal." The honesty rule (NFR-006, Principle 11, `deploy-target.ts:67` "a target never fabricates a URL") extends to recording: better an unrecorded deploy than a fabricated row.

**Alternatives considered:**
- *Have each `DeployTarget.deploy()` write its own row* — rejected: forces every `deploy-*` plugin to depend on the store; violates the orthogonality and the additive-only rule.
- *Record in the `deploy` lifecycle hook* — viable but the hook is shared infra (`lifecycle/index.ts:233`); the CLI-level `DeployOps.deploy()` is the narrower, CLI-owned chokepoint and keeps the change local.

---

## D5. Lifecycle status for fire-and-forget targets

**Decision:** The build lifecycle is `queued | building | ready | error | canceled | unknown`, sticky once terminal (`ready|error|canceled`). For a fire-and-forget target (every first-party target today — "Fire-and-forget, with NO persistence of deployment events"), the recording wrap maps `queued`→(`ready` on `deploy()` resolve | `error` on reject) and NEVER fabricates `building`; `unknown` exists for a genuinely undeterminable lifecycle. Whether `building` is ever surfaced for these targets (e.g. via a future progress channel) is **[NEEDS CLARIFICATION — FR-019]**.

**Rationale:** The design "What statuses exist?" enumerates only `provisioning` + `repointStatus` and states "There is **no** `queued | building | ready | error | canceled` deployment-lifecycle status anywhere." The design: all eight targets are "fire-and-forget packaging-and-ship", so there is no observable mid-flight state to truthfully show. NFR-006 / Principle 11: never fabricate. The CLI verb exit codes are the only outcome signal today, mapping cleanly to `ready`/`error`.

**Alternatives considered:**
- *Always show `building` between queued and ready* — rejected: a lie for a synchronous fire-and-forget `deploy()` that has no streaming progress (NFR-006).
- *Omit `building`/`canceled` entirely* — rejected: a future streaming/hosted provider can observe them; keeping the union complete (with `unknown`) avoids a later breaking widening.

---

## D6. The read seam — DeploymentsProvider vs the widened DeployTargetOps

**Decision:** Define a read-first `DeploymentsProvider` (`list(filter)` + `get(id)` REQUIRED; `current(env)` + `promote(id)` + `rollback(id?)` OPTIONAL) resolved via `DeploymentsProviderRef = defineToken<DeploymentsProvider>('ever.deployments')` — the dashboard page + the verb depend on THIS. ALSO widen `DeployTargetOps` (`apps/cli/src/ops/contracts.ts:65`) ADDITIVELY with OPTIONAL `list`/`get`, since promote/rollback/logs/inspect already live there and the CLI already resolves it via `DeployTargetOpsRef`. The provider is the dashboard-facing read interface; the widened ops is the CLI-facing one; both read through the same `DeployStore`.

**Rationale:** "Define a canonical `Deployment` entity … Back it with a `DeployStore` provider" and "Extend `DeployTargetOps` … with `list(env?)` and `get(id)` — the natural home, since promote/rollback/logs/inspect already live there and the CLI already resolves it via `DeployTargetOpsRef`." The spec brief fixes the token id `'ever.deployments'` and the read-first shape. Precedent: `DeployTargetRef = defineToken('ever.deploy')` (`tokens.ts:187`). OPTIONAL widening keeps `FakeDeployTarget` (`deploy-ops.ts:93`) + every existing impl assignable (improve additively).

**Alternatives considered:**
- *Put list/get ONLY on `DeployTargetOps`* — rejected: the dashboard shouldn't depend on the CLI ops interface; a dedicated read-first provider is cleaner for the page (Principle 8) and lets a read-only history exist without the full ops surface.
- *A required `promote`/`rollback` on the provider* — rejected: a read-only history provider must be valid (the spec brief: "read-first"); promote/rollback are control extras a target MAY supply.

---

## D7. The `0 deployments` / `0 list` verb

**Decision:** Add a `0 deployments` verb (alias `0 list`) that enumerates deployments newest-first via the resolved `DeploymentsProvider` (or `DeployTargetOps.list`), accepting `--env`, `--project`, `--limit`, `--json`, mirroring `apps/cli/src/commands/inspect.ts`. It exits 0 with an empty list when there are none, and reports a clear "deployments not configured" when no provider is wired. This closes the `[NEEDS CLARIFICATION: 0 redeploy/0 list parity]` flagged at `034 data-model:71`.

**Rationale:** "There is **no `0 list`/`0 deployments` verb** — `OpsVerbName` enumerates only `env|link|pull|promote|rollback|logs|inspect|domains|alias|deploy`. The spec even flags this gap." The design: "Add a `0 list`/`0 deployments` verb (closes 034 open-q 3) mirroring `commands/inspect.ts`." 034 `OpsVerbResult` (`contracts.ts:143`) fixes the deterministic/scriptable shape (exit code + `--json`), Principle 3. The `0 list`/`0 deployments` alias mirrors the existing `0 env pull`/`0 pull` thin-alias pattern (`contracts.ts:115`).

**Alternatives considered:**
- *Reuse `0 inspect` for listing* — rejected: `inspect` is single-id detail (`contracts.ts:88`); listing is a distinct verb.
- *Name it only `0 list`* — kept as an alias, but `0 deployments` is the canonical, unambiguous name (avoids overloading a generic "list").

---

## D8. The Deployments page via the 048 UI surface (and reusing node kinds)

**Decision:** Contribute a `DashboardPage` (`/deployments`) + a detail page (`/deployments/<id>`) through the spec 048 `UiSurfacePoint` (`reg.get(UiSurfacePoint).add({ plugin, pages })`) from the feature plugin's `register(reg)`, folded into 048's `DashboardPageRegistry` AFTER the built-ins WITH `nav: { group: 'Project', label: 'Deployments' }` metadata (so `0 ui` actually ROUTES the page and `GET /_ever/api/v1/pages` lists it — 048 FR-024/FR-033), NOT by editing `serve.ts`. The page resolves ITS history through the 048 `PageContext` provider-resolution seam — `ctx.resolve(DeploymentsProviderRef)` / the `PageDataResolver` step (048 FR-032) — NOT from the whole-workspace `ctx.data`; a first-party plugin `provides[DeploymentsProviderRef]` a creds-free default over the local `DeployStore` so a zero-credential local project SEES its real history (honest `table.emptyText` only when empty). Project the history into existing catalog node kinds — the 048-added `table` (the list, two-axis cells), `metric` (per-env summary tiles), `log-stream` (the detail logs mount), PLUS the PRE-EXISTING tone-coded `badge` (`{ tone; text }`, catalog.ts:60) for the lifecycle + url state — adding NO new node kind and NOT redefining the catalog's `status-badge`. The list page is `tier: 'cached'`; the detail page is `tier: 'live'`.

**Rationale:** "No page registry — pages are a hardcoded `if/else` chain … A new page ('Deployments', …) cannot be added without editing `serve.ts`. This is the single biggest extensibility gap." GAP 8: "The plugin contributes only `ever.command` … There is no `ever.dashboard-page` … extension point." Spec 048 closes both (the `DashboardPage` registry + `UiSurfacePoint` + the `PageContext` provider-resolution seam + the FIVE added kinds `nav`/`table`/`key-value`/`log-stream`/`metric`, "the common vocabulary 049–053 reuse"). `badge` and `status-badge` are NOT among the five — they PRE-DATE 048 in `catalog.ts` (`BadgeNode { tone; text }` at :60, `StatusBadgeNode { status; label }` over a closed lifecycle enum at :105); 049 reuses the tone-coded `badge` and must not redefine `status-badge`. composing from existing kinds "is the cheap, additive path." §67/§71.5: the dashboard is rendered as an Ever Zero app over the same tiers/cache; 019 precedent: cached list, live console (019 FR-019).

**Alternatives considered:**
- *Edit `serve.ts`'s `view(route)` to add the route* — rejected: the design / SEAMS-D say to use the registry; hardcoding is the anti-pattern 048 removed.
- *Add a bespoke `deployments-table` node kind* — rejected: 048 added `table` precisely so 049 reuses it (048 §3, "no feature reinvents a kind"); a new kind is the expensive FOUR-PLACE path.
- *Redefine `status-badge` as `{ tone; text }`* — rejected: the catalog's `status-badge` is `{ status; label }` over a CLOSED lifecycle enum (catalog.ts:105); a `{ tone; text }` redefinition is an incompatible third shape. 049 uses the pre-existing `badge` kind (`{ tone; text }`, catalog.ts:60) for its tone-coded lifecycle/url badges instead.
- *Read deployment history from `ctx.data`* — rejected: `ctx.data` is the whole resolved workspace and holds none of this feature's deployment rows (048 FR-032 note); the page reaches its own data via `ctx.resolve(DeploymentsProviderRef)`, bound to a creds-free default over the local store.
- *An iframe for the logs* — rejected absolutely (Principle 6); the `log-stream` DOM/WebSocket mount is the sanctioned pattern (048 LogStreamNode, 019 console relay).

---

## D9. Current-pointer semantics under rollback

**Decision:** Compute a per-environment `CurrentDeploymentPointer` exposing `current` (the deployment the env's alias actually points at) and `latest` (the newest-ready), plus a `rolledBack` flag when they differ. The shipped default treats `current` as the ALIAS target (what is serving); whether "current" should instead mean newest-ready is **[NEEDS CLARIFICATION — FR-010/FR-018]**.

**Rationale:** "Each `deploy()` returns its own result; nothing reconciles 'the current production URL' vs 'preview URLs' — there is no per-environment current-deployment pointer." §62: a rollback re-points the production alias at a PRIOR render, so after a rollback the newest deployment is NOT what is serving — the page must show the alias target to be honest (NFR-006). `repointStatus()` (`contracts.ts:82`) already exposes the pending re-point `from`/`to`, which the pointer can consult.

**Alternatives considered:**
- *"Current" = newest deployment always* — rejected: after a rollback it would falsely imply the newest is live (a hallucinated liveness claim, Principle 5/11).
- *No `latest`, only `current`* — rejected: the page should show "rolled back: production is serving an older deployment" distinctly (FR-018), which needs both.

---

## Boundary notes (explicitly out of scope, recorded so the seams are clean)

- **The host-side ship mechanics of `DeployTarget.deploy()`** and the per-target publish/upload gates — owned by spec 010 + each `deploy-*` plugin. This feature records the outcome, it does not change the ship.
- **A concrete per-host `DeployTargetOps`/`DeploymentsProvider` implementation** — "No concrete `DeployTargetOps` implementation ships in the first-party plugins — only the interface + the `FakeDeployTarget` test injection". This feature ships the interface + the local default store + the `FakeDeployTarget`-compatible read path; a hosted/self-host target supplies the durable provider.
- **The platform side** — a Prisma `Deployment` model, the cross-project Deployments page, and relay/`WatchInstallation` ingestion (§2) — owned by the hosted platform.
- **The 048 UI surface spine** (`DashboardPage` registry, `UiSurfacePoint`, the node kinds) — owned by spec 048; consumed here.
- **The watch / data-repo-change → re-render path** (`WatchInstallation`, spec 031) — "unrelated to deployment events".

---

## Known gaps / follow-ups

The five `[NEEDS CLARIFICATION]` items (D2 id-vs-renderId, D3 store ownership, D5 fire-and-forget lifecycle, D9 current-pointer-under-rollback, and the retention/rollback-depth window inherited from the `TODO(M5)` deferral) are open Governance questions, NOT defects. Each has a shipped provisional default behind a documented seam (see spec.md Clarifications) so a ruling changes the default without changing callers. Beyond those:

1. **No first-party `DeployTargetOps`/provider impl exists** — this feature delivers the contract + local default store + the verb/page that consume them; the concrete durable provider rides a hosted/self-host target (spec 010, M5). Until then, the local `ever.output/deployments.json` store is the read source and promote/rollback are surfaced only when a provider supplies them.
2. **`listRenders`/`latestRender`/`resolveRender` promotion** (`artifact.ts:95-105`) — these become the local store's read-path fallback; the existing `manifest.json` reader is KEPT (additive), not replaced, until the durable store lands (the `TODO(M5)` deferral).
3. **Retention window** — the local store retains all recorded rows until a rollback-depth window is ratified (`artifact.ts:12` "Rollback depth is still open"); `get` on a pruned id rejects typed-not-found (the existing `RenderNotFoundError` pattern, `artifact.ts:23`).
