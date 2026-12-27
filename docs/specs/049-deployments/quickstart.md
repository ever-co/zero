# Quickstart — Deployments control surface (a persisted Deployment entity + history page)

**Feature**: `049-deployments` · **Plan**: ./plan.md · **Spec**: ./spec.md

How a developer exercises and verifies the Deployments surface once it is built. Every step maps to
an acceptance scenario in the spec and a requirement that traces to the design finding or the design §.

> Prereq: a local Ever Zero install (the `0` binary) over a project that can build (`0 build` produces an
> immutable render under `ever.output/`). For the page steps, the dashboard plugin is installed
> (`0 add ui`) and the spec-048 UI surface is present. The golden Deployment rows used by the tests
> live at `packages/plugins/ui/fixtures/deployments/`.

---

## 1. Deploy → a Deployment row is recorded (FR-005 · scenario 3)

```bash
0 build
0 deploy --target=preview      # or `0 deploy --prod`; also the `/deploy` console action
#  ✓ shipped render r_… to preview
```

**Verify:**
- A `Deployment` row is recorded at the deploy chokepoint — inspect `ever.output/deployments.json`
  (the local default store) and see one row with `id` (distinct from `render.id`), `env: preview`,
  `target`, `source: cli`, `status: ready` (or `error` on failure), `createdAt`, and `readyAt`.
- The `DeployTarget.deploy()` socket was NOT changed — recording is an additive wrap around
  `DeployOps.deploy()`; a `deploy-*` plugin needs no edit.

> **As shipped:** recording is best-effort — if the store write fails, the deploy still reports its
> real outcome (the unrecorded deploy is logged, not faked). (NFR-006.)

---

## 2. List deployments from the CLI (FR-011/FR-023 · scenario 5)

```bash
0 deployments                      # alias: `0 list`
0 deployments --env production
0 deployments --json | jq '.[0]'
```

**Verify:**
- Deployments print newest-first, each showing env · commit · status · url (or `pending (<reason>)`)
  · age. `--env` filters; `--limit` caps; `--json` emits machine-readable rows.
- Exit code is `0`; the one-shot path prompts for nothing (deterministic, scriptable — Principle 3).
- This closes the spec-034 `[NEEDS CLARIFICATION: 0 redeploy/0 list parity]` (034 data-model:71).

---

## 3. Empty + not-configured states are clean (FR-004/FR-007/FR-016 · scenarios 2, 6)

```bash
0 deployments                      # in a project that has never deployed
#  No deployments yet.

# with no deploy provider/plugin wired:
0 deployments
#  Deployments are not configured for this project (no deploy target/provider resolved).
```

**Verify:** an empty history exits `0` with a usable "none yet" message (NOT an error); a
not-configured project reports a clear message (NOT an opaque crash/stack trace). The dashboard
Deployments page shows the matching empty/not-configured state, never a blank/broken table.

---

## 4. Open the Deployments page (FR-014/FR-021 · scenarios 1, 4, 8)

```bash
0 ui ./workspace                   # then click "Deployments" in the chrome
#  → http://127.0.0.1:7017/deployments?t=<session-token>
```

**Verify:**
- The page appears in the dashboard nav (under `Project › Deployments`) and routes at `/deployments`
  — it is CONTRIBUTED through the spec-048 `UiSurfacePoint` from the plugin's `register(reg)`, after
  the built-ins, with `nav` metadata, so `0 ui` actually ROUTES to and SHOWS it (not just an IR
  builder); `curl …/_ever/api/v1/pages` lists it (048 FR-024). `serve.ts`'s `view(route)` router is NOT
  edited.
- The page lists deployments in a `table` (a spec-048-added IR node kind — no new kind invented), with
  per-environment `metric` summary tiles and a tone-coded `badge` (the PRE-EXISTING catalog kind
  `{ tone; text }`, NOT a redefined `status-badge`) for the current production state.
- The history is real because the page resolves a CREDS-FREE default `DeploymentsProvider` (bound
  `provides[DeploymentsProviderRef]` over the local `ever.output/deployments.json` store) through the
  048 `PageContext` seam `ctx.resolve(DeploymentsProviderRef)` — NOT from `ctx.data`. With zero cloud
  credentials, the deploys you recorded in step 1 are SHOWN; only a genuinely-empty store renders the
  honest `table.emptyText` state (FR-024, FR-007).
- Each row renders the lifecycle `status` AND the url `provisioning` state as TWO SEPARATE signals —
  a `ready` deployment with a not-yet-known url shows `ready` + `url: pending (<reason>)`, never one
  collapsed badge (FR-021).
- The per-env current pointer marks what is ACTUALLY serving: after a rollback, production shows the
  alias-target deployment with a "rolled back" indication, not the newest one (FR-018, scenario 8).
- The list view is `tier: 'cached'` (a deterministic derivation of the store — no model touched).

---

## 5. Open a deployment detail → inspect + live logs, no iframe (FR-015 · scenario 7)

In the dashboard, click a deployment row → `/deployments/<id>`.

**Verify:**
- A `detail-list` shows the deployment's fields (id, env, target, commit, created/ready timestamps,
  source, aliases). An unknown url renders honestly as `pending (<reason>)`, never a fabricated link.
- **Inspect metadata (routes, tier mix, resolved providers).** The detail page reads this off the
  resolved provider's OPTIONAL `inspect(id)` seam (`DeployTargetOps.inspect`, §70.1) when the bound
  provider exposes it (a host that binds a `DeployTargetOps`-backed port). The creds-free LOCAL port
  (`list`/`get`/`current` only) does NOT expose `inspect`, so with the default binding the Inspect
  section is **omitted honestly** rather than fabricated — it appears once a richer provider is bound.
- A `log-stream` mounts over a token-gated loopback WebSocket — a DOM/WebSocket terminal mount,
  **NEVER an `<iframe>`** (Constitution Principle 6; `assertNoIframe` passes). The mount is SEEDED
  with the deployment's recorded provenance traces via the provider's OPTIONAL one-shot `logSeed(id)`
  drain (`DeployTargetOps.logs`, §15.2) when available. **Status of the LIVE tail:** the seed-on-open
  drain seam is wired in the page; the continuous server-side WebSocket producer (`/deploy-logs/<id>`
  draining `DeployTargetOps.logs` frame-by-frame) is a HOST wiring that lands with the hosted platform
  wrap — until then the local dashboard shows the seeded/one-shot traces, not a continuous live tail.
- The detail view is `tier: 'live'`.

---

## 6. Promote / rollback where supported (FR-009 · scenario 9)

```bash
0 promote <deployment-id>          # or from the page, where the provider supplies promote()
0 rollback                         # bare → previous production deployment
```

**Verify:**
- The production alias re-points at the chosen deployment's EXISTING render — there is **no rebuild
  and no re-render** (`rebuilt: false`; §62). The Deployments list then shows the new
  current pointer + a `rolledBack` flag where applicable.
- If the resolved provider does NOT supply `promote`/`rollback`, the surface reports it gracefully
  rather than failing (FR-013).

---

## 7. Bi-modal — same history for agents (FR-017 · scenario 10)

```bash
curl -s 'http://127.0.0.1:7017/deployments?t=<token>' -H 'Accept: application/json' | jq '.'
```

**Verify:** an agent negotiating JSON/Markdown receives the SAME deployment history the human table
shows, projected from the one `Deployment` model behind the stable route `/deployments` (and
`/deployments/<id>` for detail). Human and agent surfaces do not diverge (Principle 7); the routes are
stable, addressable, and crawlable (Principle 11).

---

## 8. Boundary checks (additive + content-free — NFR-006/NFR-009/Principle 1)

**Verify:**
- The `DeployTarget.deploy()` socket signature is unchanged and `FakeDeployTarget` still satisfies
  `DeployTargetOps` after the `list`/`get` widening (the new methods are OPTIONAL) — additive only.
- `ever.output/deployments.json` records addresses/status/provenance only; `render.output` is the
  literal `ever.output/` — no rendered content, and nothing is written into the data repo (Principle
  1, FR-022).
- Two axes never conflate: grep a `ready` + `pending`-url fixture row and confirm the page renders
  both states distinctly.

---

## Acceptance trace

| Step | Scenario(s) | Requirement(s) | Verifies |
|---|---|---|---|
| 1 | 3 | FR-005, FR-008, FR-020, NFR-006 | record at chokepoint via additive wrap; queued→ready/error; honesty |
| 2 | 5 | FR-011, FR-012, FR-023, NFR-002 | `0 deployments`/`0 list` newest-first, `--json`, scriptable; widened ops; closes 034 open-q |
| 3 | 2, 6 | FR-004, FR-007, FR-013, FR-016, NFR-005 | empty + not-configured states clean (page + verb) |
| 4 | 1, 4, 8, 12, 13 | FR-014, FR-018, FR-021, FR-024, NFR-003, NFR-005 | page via 048 UiSurfacePoint (nav metadata → `0 ui` routes it + `/pages` lists it); creds-free default provider resolved via `ctx.resolve`; table/metric/badge (pre-existing kind, no redefined status-badge); two-axes; current pointer; cached tier |
| 5 | 7 | FR-015, NFR-007 (Principle 6) | detail inspect + live log-stream mount; no iframe; live tier |
| 6 | 9 | FR-009, FR-013 | promote/rollback re-point an EXISTING render, no rebuild; graceful when unsupported |
| 7 | 10 | FR-017, NFR-004 (Principles 7, 11) | bi-modal JSON/Markdown behind stable routes |
| 8 | — | FR-001, FR-012, FR-022, NFR-006, NFR-009 (Principle 1) | additive/content-free; socket unchanged; two-axes |
