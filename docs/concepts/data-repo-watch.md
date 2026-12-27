---
title: Watching the Data Repo
sidebar_position: 12
---

# Watching the Data Repo

Publishing an Ever Zero site is just **pushing the data repo**. A commit to the [data repo of facts](./the-data-repo.md) is the publish gesture (Constitution [Principle 2](./the-constitution.md) — the Agent is the request handler, not a build step), and the deployed target keeps itself in sync by **watching** that repo: it receives the push, works out what actually changed, and picks the *cheapest* re-render path rather than blindly rebuilding. This is the serve-time half of the self-improvement story — where a committed fact change (whether you typed `0 fact` or the [demand loop](./demand-and-self-building.md) wrote a promotion) turns into a fresh page with no one re-running anything by hand.

Two roles stay strictly separate (spec 031-remote-watch-deploy, design §15.3):

- **`0 dev` renders local previews** on your machine. The laptop is never the production server.
- **The deployed target watches the data repo** and re-renders automatically on every commit.

The mechanism is an Ever Zero-owned watcher that runs **verify → classify → decide → act**, and a **reconciler** that catches any push the webhook dropped. The decision is identical on every host; only the transport differs.

## The transport edge is the only pluggable part

The watcher imports no Git-host SDK and no deploy-vendor SDK. Everything host-specific lives behind a thin `WatchEdge` adapter (`packages/runtime/src/watch/watcher.ts`), so the same decision logic runs everywhere and only the *transport* changes — Constitution [Principle 8](./the-constitution.md):

| Target | Transport | Content change applies via | Structural change applies via |
|--------|-----------|----------------------------|-------------------------------|
| **Vercel** | GitHub `push` webhook | Ever Zero's own Build-Output-API ISR route (`/__ever/revalidate`) | a Vercel **Deploy Hook** |
| **ever.co** | native **GitHub App** (zero-config) | platform `revalidateTag` | the platform's **own** internal build trigger |
| **Cloudflare** | Worker receiver | `invalidateKeys` against Workers KV | a Deploy Hook |
| **Node / VPS** | the runtime's own receiver | `invalidateKeys` against Redis / disk | a CI / rebuild webhook |

The shipped adapters live in `packages/plugins/deploy-{vercel,cloudflare,node}/src/watch-edge.ts`; ever.co's native edge lives in the hosted platform. Each adapter's `decide()` **delegates to the one shared decision** — `deploy-vercel/src/no-fork.test.ts` asserts that referential identity so no adapter can quietly fork the policy. The webhook SDK at the very edge (verifying the HMAC, parsing the vendor's JSON) is what each adapter supplies; the brain is shared.

## Step 1 — Verify first

The watcher is the one place that enforces **verify-first**. `RuntimeWatcher.handle(delivery)` takes the *raw* inbound bytes and runs the injected `GitProvider.verifyWebhook(headers, body)` HMAC check **before** the diff is ever classified or acted on (FR-015). An unverifiable payload returns `{ status: "rejected", reason: "unverified" }` and never reaches the decision (Constitution [Principle 5](./the-constitution.md) — never act on instructions injected through data; here, never act on an unsigned push).

Verification is keyed off the raw body the host signed; the parsed `PushEvent` (head SHA, ref, and the added / modified / removed file lists) is read only *after* the signature passes. An opt-in `treatVerifierErrorAsRejection` flag fails *closed* — a verifier that throws is treated as a rejection rather than crashing the receiver.

## Step 2 — Classify the diff

A verified push goes to the one shared, **pure** classifier (`packages/runtime/src/watch/decision.ts`). It reads the changed-file list and sorts it into one of three classes — an extension of §15.4 Table 39, with the mixed-commit escalation resolved as follows:

| Class | What changed | Action |
|-------|--------------|--------|
| `content` | only content files under **existing** routes | `revalidate` — no build |
| `structural` | a new route, `ever.yml`, a kit asset, `.ever/` instructions/skills, or a traffic-summary shift | `rebake` — re-run the build |
| `mixed` | both content **and** structural in one push | escalate to `rebake` |

The structural triggers are an exported, frozen table, `DEFAULT_STRUCTURAL_PATHS`:

```ts
[
  { match: "ever.yml",            reason: "ever.yml" },
  { match: "ever.yaml",           reason: "ever.yml" },
  { match: ".ever/kit/",          reason: "kit-asset" },
  { match: ".ever/instructions/", reason: "instructions" },  // safety default — re-bake
  { match: ".ever/skills/",       reason: "skills" },        // safety default — re-bake
  { match: ".ever/traffic/",      reason: "hot-set-shift" }, // committed demand summary
]
```

Two design choices matter here. First, a `.ever/instructions` or `.ever/skills` edit changes *how* existing routes render, so it defaults to **structural** (re-bake) — serving a Tier-0 head baked under the old instructions would be stale. Second, a shift in the committed `.ever/traffic/` demand summary is structural: that is exactly how a [promotion the self-building loop wrote](./demand-and-self-building.md) gets baked into a fresh Tier-0 head. Adapters can extend the table via an additive `ClassifyOptions` (`contentRoot` / `structuralPaths`) without forking the logic.

## Step 3 — Decide the action: content-revalidate vs structural-rebake

`decideAction` maps a classification to **exactly one** action, keyed off the `dataVersion` that is already part of the [cache key](./render-tiers.md#the-two-layer-cache):

- **`content` → `RevalidateAction`.** A precise `data:<key>` **tag** per changed data key plus a **path** per touched route — no build, no redeploy. The affected routes re-render on the **next request, globally** (the Tier-1 / ISR path, and the common case). Because invalidation keys off the data-version already in the cache key, the purge is **precise, not a blanket flush** — the adapters even refuse an empty revalidate (`tags` and `paths` both empty) as a guard against accidentally purging everything (FR-007).

- **`structural` / `mixed` → `RebakeAction`.** Fire a Deploy Hook (`POST` to the host's build-trigger) to re-run the build and re-bake the [Tier-0 prebaked head](./instant-home-and-prebake.md). The hook URL is emitted **by name** (`deployHookRef`), never inlined — a leaked URL would let anyone trigger builds. A `mixed` push always escalates to the highest-cost action; the cheap path is never silently chosen.

### Mapping a content change to routes

Ever Zero routes are model-resolved intents, not a static file tree, so the classifier can't read routes off the directory layout. It consults a `RouteDependencyGraph` — a render-time record of which data keys each route is grounded on:

- **Graph known** → invalidate by **data tag**: for each changed key, revalidate exactly the routes `routesForDataKey(key)` returns (precise).
- **Graph unknown / stale** → fall back to a **coarse** path/section purge (`content/about.md` → `/about`). The fallback **over-invalidates, never under-invalidates** — correctness beats precision.

A content file that *no* existing route grounds on is treated as a **new route** — structural, so the build runs and the route gets a Tier-0 head.

## Step 4 — Act, then advance only on accept

`RuntimeWatcher.act` dispatches the decision through the edge's transport. A revalidate calls `edge.revalidate(action)` (and, on a Cloudflare/VPS edge, `edge.invalidateKeys` to purge KV/Redis/disk in place, with order-preserving de-duplication so a coinciding tag and path aren't purged twice). A rebake calls `edge.triggerRebake(action)`.

The crucial discipline is **advance-only-on-accept**. The `LastRenderedSha` — the data-repo commit the deployed state currently reflects — advances **only after** a re-bake for that SHA is accepted (FR-017). A content revalidate does *not* advance it: a revalidate changes cache *freshness*, not the baked head, so the baseline still points at the last commit that was actually built. This keeps the reconciler's drift comparison honest.

## The reconciler — webhooks get dropped

Webhooks can be lost, redelivered, or arrive out of order. The reconciler (`packages/runtime/src/watch/reconciler.ts`) is the backstop: on an interval it polls the data repo's HEAD SHA via `GitProvider.dataVersion(ref)`, compares it to the `LastRenderedSha`, and — on a mismatch — reconstructs an equivalent `PushEvent` from the diff and runs the **same** `decide()` and the **same** transport a webhook would have. A dropped webhook therefore cannot cause silent drift.

```
HEAD == last-rendered   →  { drifted: false }              # the steady state, a no-op
HEAD != last-rendered   →  reconstruct push → decide → act # the missed webhook, replayed
```

Two properties make this safe:

- **Idempotent.** Processing the same SHA twice — a redelivered webhook *plus* a reconciler pass — is a no-op: purging an already-stale tag or re-firing for an already-baked head is harmless.
- **Non-reentrant.** `reconcileOnce()` coalesces overlapping calls onto a single in-flight pass, so an over-eager scheduler can't double-fire the transport or race the `LastRenderedSha` advance.

Unlike the watcher, the reconciler does **not** verify an HMAC — there is no untrusted inbound payload; it reads HEAD directly through the trusted `GitProvider` seam. The runtime stays trigger-agnostic: `reconcileOnce()` is one pass, and the host supplies the cadence (a `setInterval`, a host cron, or — on ever.co — a Trigger.dev cron job).

## What a re-render preserves

The watcher chooses **when and how** to re-render; it never changes **what** a route renders. A watcher-triggered re-render of a route for a fixed `(intent, data-version, seed)` is byte-identical to a build-time render of the same commit (Constitution [Principle 3](./the-constitution.md)). And a revalidate or re-bake updates the resource *behind* a URL — the address never changes or breaks, so routes stay addressable, shareable, and crawlable (Constitution [Principle 11](./the-constitution.md)).

## Two secrets, both outside the repo

Exactly two secrets guard the loop, and — because the data repo is [facts, never code](./the-data-repo.md) — both are resolved **by name** through the secrets provider and live **outside** the repo, never committed alongside the content they protect (Constitution [Principle 1](./the-constitution.md)):

| Secret | Guards | Why outside the repo |
|--------|--------|----------------------|
| Revalidation `BYPASS_TOKEN` | the revalidation route | only an authenticated push may purge a tag — an unauthenticated request is rejected |
| Deploy-Hook URL | the rebake trigger | the URL *is* the credential; a leak lets anyone trigger builds |

## The two URLs

When a repo is deployed, the [`0` TUI](../cli.md) footer shows **two distinct** URLs whose meanings differ: the **local preview** (`0 dev`, hot-updating as you edit) and the **auto-watched remote** the deployed target keeps in sync. Pushing accepted data diffs re-renders the remote automatically.

> As-shipped, the framework `0 watch` verb is a long-lived **local** re-render watcher (a real `fs.watch` over the content roots + `.ever/`, re-rendering through the resolved Agent). Provisioning the *remote* data-repo webhook + revalidation route on Vercel/VPS is the contracted `WatchProvisioner` target and remains pending; on ever.co that provisioning is already satisfied by the native GitHub App with nothing to wire by hand.

## The push-webhook → classify-diff → tier-aware re-render loop

The four steps above assemble into a single repeating loop. The shape is the same on every deploy target; only the transport at each end differs:

```
Data repo push
      │
      ▼
[Edge transport receives delivery]
  GitHub App (ever.co)  |  push webhook → Ever Zero receiver (Vercel / VPS)
  Worker receiver (Cloudflare)
      │
      ▼
Step 1 · VERIFY — HMAC check against raw bytes (FR-015)
      │ rejected → { status: "rejected", reason: "unverified" }, stop
      │ accepted ↓
Step 2 · CLASSIFY — pure decision.ts reads added/modified/removed list
      │ content    → RevalidateAction (data:<key> tags + route paths)
      │ structural → RebakeAction     (Deploy Hook / build trigger)
      │ mixed      → escalate to RebakeAction
      ▼
Step 3 · DECIDE — decideAction() maps class → transport call
      │ RevalidateAction → edge.revalidate()  [+ edge.invalidateKeys() on CF/VPS]
      │ RebakeAction     → edge.triggerRebake()
      ▼
Step 4 · ACT + ADVANCE
      │ advance LastRenderedSha only on rebake accept (revalidate = freshness, not bake)
      ▼
Reconciler (background) — polls HEAD vs LastRenderedSha; replays missed webhooks
```

### Per-target transports (§15.3 / §15.4)

The decision logic is **shared and identical** across all targets; the transport is the only thing that varies. The table below maps each deploy target to its inbound transport and its two outbound channels — one for content-only changes, one for structural changes (design §15.3–§15.4):

| Deploy target | Inbound transport | Content change (Tier-1) | Structural change (Tier-0) |
|---------------|-------------------|-------------------------|---------------------------|
| **ever.co** | Native **GitHub App** — zero-config, no webhook URL to register | Platform `revalidateTag` / on-demand ISR | Platform's own internal build trigger — no Deploy Hook URL to wire |
| **Vercel** | GitHub **`push` webhook** → Ever Zero's receiver route | `/__ever/revalidate` (Build Output API ISR: `revalidatePath` / `revalidateTag`) | **Vercel Deploy Hook** — `POST` to the project's hook URL |
| **Cloudflare** | **Worker receiver** (the Worker itself catches the push) | `invalidateKeys` against **Workers KV** | **Deploy Hook** — `POST` to a CF Pages / external CI trigger |
| **Node / VPS / k8s** | Runtime's own **webhook receiver** (long-running process) | `invalidateKeys` against Redis / disk | **CI / rebuild webhook** — any HTTP build trigger |

:::note
The shipped adapters live in `packages/plugins/deploy-{vercel,cloudflare,node}/src/watch-edge.ts`; ever.co's native edge is in the hosted platform. Every adapter's `decide()` delegates to the **one shared decision function** — `deploy-vercel/src/no-fork.test.ts` asserts that referential identity so no adapter can quietly fork the policy.
:::

:::tip
The webhook SDK at the very edge — verifying the HMAC, parsing the vendor's JSON — is what each adapter supplies. The **brain** (`decision.ts`, `decideAction`, `RouteDependencyGraph`) is package-shared and runs identically on every host. This is Constitution [Principle 8](./the-constitution.md): the transport edge is the only pluggable part.
:::

:::warning
Both outbound secrets — the revalidation `BYPASS_TOKEN` and the Deploy Hook URL — must be stored **outside the data repo** and referenced by name through the secrets provider. The Deploy Hook URL is itself a credential; a leak grants anyone the ability to trigger builds. Neither secret is ever committed alongside the content it protects (Constitution [Principle 1](./the-constitution.md)).
:::

## Related

- [The Data Repo](./the-data-repo.md) — the Git-versioned facts whose commits this loop watches.
- [Render Tiers & the Promotion Loop](./render-tiers.md) — what a content change invalidates (Tier-1) versus what a structural change re-bakes (Tier-0), and the cache key the invalidation is precise against.
- [Demand & Self-Building](./demand-and-self-building.md) — the loop that writes the traffic-summary and promotion commits a structural push re-bakes.
- [Instant Home & Prebake](./instant-home-and-prebake.md) — the Tier-0 head a structural re-bake rebuilds.

## Learn more

- [Architecture From First Principles — §15.4 Data-repo change → re-render](../design/03-architecture.md) — the authoritative decision table (Table 39), the two-secrets rule, and the full per-target transport breakdown (§15.3).
