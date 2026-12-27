# Quickstart — Local preview + remote watches the data repo

**Feature**: `031-remote-watch-deploy` · **Plan**: ./plan.md

How a developer exercises and verifies the watch-and-re-render loop once the watcher, its per-target
adapters, the revalidation route, and the reconciler are built. Everything here maps to an acceptance
scenario in `./spec.md` and a design-doc section (§15.3, §15.4 Table 39, §8.1, §62, §24.5, §10, §35).
The whole point: **`0 dev` is local; the deployed target watches the data repo** — and it picks the
cheapest correct re-render path per change.

---

## 0. Prerequisites

- Node ≥ 24 — Appendix L.
- A **data repo** (facts only — content + `ever.yml` + `.ever/`; Principle 1) and a deploy target
  selected in `ever.yml` (e.g. `deploy: vercel`).
- A resolved `GitProvider` with the **`webhooks`** capability (§35) and a resolved `DeployTarget`
  (§15.3) — both already wired by the kernel.
- The two watch secrets resolvable **by name** via the secrets provider, **outside** the data repo:
  `EVER_REVALIDATE_TOKEN` (the `BYPASS_TOKEN`) and `VERCEL_DEPLOY_HOOK_URL` (FR-014, §15.4).

---

## 1. Local preview stays local (FR-001, §15.3, §24.5)

```bash
0 dev
# footer:
#   local preview → http://localhost:3000        ← you watch this hot-update as you edit
```

**Verify (acceptance #1).** Editing content hot-updates the **local** preview. The laptop is **not**
the production server — `0 dev` renders previews only. There is no remote effect yet; publishing is a
push (next step).

---

## 2. Provision the watch on the deployed target (FR-018, §62)

```bash
0 watch                      # or: 0 link --watch-data-repo
# provisions, on the chosen target:
#   - a GitHub push webhook on the DATA repo (via GitProvider.manageWebhook, §35)
#   - Ever Zero's own revalidation route (/__ever/revalidate) in ever.output/ (§62, FR-012)
#   - registers the Deploy Hook (structural path) where applicable
```

**Verify (acceptance #13).** `WatchProvisioner.provision()` returns a `webhookId` (Vercel/VPS) and a
`revalidationRoutePath`. On **ever.co** it returns `nativeGithubApp: true` and **no** webhook/Deploy
-Hook to wire — the platform is already the GitHub App (FR-009, acceptance #5).

```ts
const res = await provisioner.provision({ target, dataRepo, receiverUrl }, git);
// vercel:   { webhookId: 'wh_…', nativeGithubApp: false, revalidationRoutePath: '/__ever/revalidate' }
// ever.co: { nativeGithubApp: true,  revalidationRoutePath: '/__ever/revalidate' }
```

---

## 3. Push a CONTENT change → revalidate, no build (FR-005, FR-007, §15.4 Table 39 row 1)

Edit `content/about.md` (an existing route) and push the data repo.

```ts
// the verified push reaches the WatchEdge:
const action = edge.decide(push);            // host-independent decision (FR-008)
expect(action).toEqual({
  kind: 'revalidate',
  tags: ['data:content/about.md'],           // precise, by data key (FR-007)
  paths: ['/about'],
  dataVersion: push.headSha___dataVersionHash // keyed off §10 cache key
});
await edge.revalidate(action);               // marks stale; NO build, NO redeploy (NFR-002)
```

**Verify (acceptance #2, #4).** Only `/about` is marked stale; the **next request** to it re-renders
globally (Tier-1 / ISR). The cache is **not** blanket-purged — a stale tag is precise (§15.4 caption).
On Cloudflare/VPS the same `decide()` runs and `invalidateKeys()` purges KV/Redis/disk (acceptance #7).

---

## 4. Push a STRUCTURAL change → Deploy Hook, re-bake Tier-0 (FR-006, §15.4 Table 39 row 2)

Add a brand-new section (a new route), or edit `ever.yml` / a kit asset / `.ever/instructions`.

```ts
const action = edge.decide(push);
expect(action).toEqual({
  kind: 'rebake',
  deployHookRef: 'VERCEL_DEPLOY_HOOK_URL',   // BY NAME — URL never inlined (FR-014)
  forSha: push.headSha
});
await edge.triggerRebake(action);            // POST the Deploy Hook → build re-runs → new Tier-0 head
```

**Verify (acceptance #3).** A Deploy Hook fires; the build re-runs from the **committed repo alone**
(no production DB at build — NFR-003); the Tier-0 head is re-baked. On success `LastRenderedSha`
advances to `forSha` (FR-017).

**Mixed commit (acceptance edge, FR-020).** A push that changes *both* `content/about.md` *and*
`ever.yml` classifies as `mixed` → escalates to `rebake` — the highest-cost action wins; the cheap
path is never silently chosen.

---

## 5. The revalidation route rejects unauthenticated requests (FR-013, §15.4)

```bash
curl -X POST https://acme.example/__ever/revalidate -d '{"kind":"revalidate","tags":["data:x"]}'
# → 401  (no BYPASS_TOKEN)

curl -X POST https://acme.example/__ever/revalidate \
  -H "x-ever-revalidate-token: $EVER_REVALIDATE_TOKEN" \
  -d '{"kind":"revalidate","tags":["data:content/about.md"],"paths":["/about"],"dataVersion":"9f2a"}'
# → 200 { "revalidated": true, "count": 1 }
```

**Verify (acceptance #9, #10).** Only a request carrying the correct `BYPASS_TOKEN` purges a tag. The
token and the Deploy-Hook URL both live **outside** the data repo and never appear in `ever.yml`
(NFR-005, Principle 1).

---

## 6. Drop a webhook → the reconciler self-heals (FR-016/FR-017, §15.4 open question)

Simulate a dropped delivery: push the data repo but block/lose the webhook.

```ts
const head = await reconciler.pollHead('refs/heads/main');   // GitProvider.dataVersion (§35)
const { drifted, action } = await reconciler.reconcile(edge);
expect(drifted).toBe(true);                  // HEAD !== LastRenderedSha
// reconcile ran the SAME classify-and-act path the missed webhook would have (FR-016)
```

> **As-shipped (additive; research D10):** the runtime ships this as `Reconciler.reconcileOnce()`
> (the `WatchEdge` is bound at construction via `ReconcilerDeps.edge`, so no `edge` arg), returning
> `{ drifted: false } | { drifted: true, action, to }`; `reconcileOnce()` is non-reentrant. On
> ever.co the per-pass `reconcile()` is driven by a Trigger.dev cron. Same behavior — the API shape
> differs only in where the edge is supplied.

**Verify (acceptance #8).** The remote **cannot silently drift** from the data repo. Re-running the
reconciler for the **same** SHA is a **no-op** (idempotent — NFR-007); after it acts, `LastRenderedSha`
equals HEAD.

---

## 7. Same decision, every target (FR-008, §15.3 closing paragraph)

Run the same content push through four edges and assert `decide()` returns the **same** action shape:

```ts
for (const edge of [vercelEdge, everComEdge, cloudflareEdge, nodeEdge]) {
  expect(edge.decide(push)).toMatchObject({ kind: 'revalidate' });   // identical decision
}
// only the transport differs:
//   vercel:    revalidate() → Ever Zero's BO-API ISR route (FR-012)
//   ever.co:  native GitHub App (no wiring)            (FR-009)
//   cloudflare: invalidateKeys() → Workers KV           (FR-011)
//   node:       invalidateKeys() → Redis/disk           (FR-011)
```

**Verify (acceptance #11).** The decision of which tier to re-run is identical everywhere; only the
transport changes.

---

## 8. The footer shows two distinct URLs (FR-019, §24.5)

```
local preview  → http://localhost:3000            ← 0 dev, hot-updates as you chat
deployed       → https://acme.ever.co            ← the auto-watched remote; pushing re-renders it
```

**Verify (acceptance #12).** The two URLs mean different things: **local preview** (your laptop) vs the
**auto-watched remote** the remote keeps in sync by watching the data repo. Pushing accepted data diffs
re-renders the remote automatically (§24.5, §15.4).

---

## 9. Determinism & stable URLs hold across re-renders (FR-021, NFR-004, NFR-006)

```ts
// the re-rendered /about for a fixed (intent, data-version, seed) equals the original render
expect(reRender('/about', { intent, dataVersion, seed }))
  .toEqual(buildTimeRender('/about', { intent, dataVersion, seed }));
// and the URL never changed — only the resource behind it refreshed
```

**Verify.** The watch loop changes **freshness**, never **content** or the **address** — the route
stays addressable, shareable, and crawlable (Principle 3, Principle 11).

---

## Done — what you have proven

- `0 dev` renders **local** previews; the deployed target **watches the data repo** — distinct roles
  (§1, §8).
- A **content** push → **revalidate** (no build); a **structural** push → **Deploy Hook** (re-bake);
  a **mixed** push escalates to re-bake (§3, §4) — matching §15.4 Table 39.
- Invalidation is **precise** (keyed off `dataVersion`), not a blanket purge (§3).
- The watch edge is **portable**: one `decide()`, a thin transport per target, **identical decisions**
  everywhere — ever.co is zero-config (§7).
- Both **secrets** are guarded and outside the repo; webhooks are verified before any action (§5).
- A **reconciler** self-heals dropped webhooks so the remote can't drift (§6).
- The footer conveys **two distinct URLs** (§8); re-render is **deterministic** and **URL-stable** (§9).

These collectively satisfy the spec's Review & Acceptance Checklist for `031-remote-watch-deploy`.
