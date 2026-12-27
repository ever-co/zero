# Contract: the Ever Zero revalidation route

**Feature**: `031-remote-watch-deploy` · **Design**: §15.4 (on-demand revalidation; "Two secrets to
guard"), §62 (`ever.output/` — Ever Zero's own Build-Output-API bundle), §10 (cache key / data-version) ·
**Spec FRs**: FR-005, FR-007, FR-012, FR-013, FR-021 · **NFRs**: NFR-002, NFR-004, NFR-005, NFR-006

The revalidation route is **Ever Zero's own HTTP endpoint** that, on an **authenticated** request,
purges the **precise** cache tags/paths for a content change so the **next request** re-renders the
affected routes globally — **with no build and no redeploy** (Tier-1 / ISR; §15.4 Table 39 row 1).
On Vercel it is owned by Ever Zero via the **Build Output API's ISR support** in `ever.output/`, **not** a
Next.js app (§15.4, FR-012). This is the transport half of `WatchEdge.revalidate()`; the *decision*
to revalidate is made host-independently by `WatchEdge.decide()` (see `watch-edge.ts`).

---

## Endpoint

```
POST /__ever/revalidate
```

- The path is Ever Zero-owned and ships in the build output (`ever.output/`, §62). It is **not** a
  user-authored route and does **not** occupy the site's stable URL space (NFR-006).
- The same logical endpoint exists on every target; only the host mechanism behind it differs
  (Vercel BO-API ISR / Cloudflare KV / Redis / disk) — `WatchEdge.revalidate` / `invalidateKeys`.

## Authentication (FR-013, §15.4 "Two secrets to guard")

- The request MUST carry the **`BYPASS_TOKEN`** secret (header `x-ever-revalidate-token` or the
  host's standard bypass mechanism). The token is referenced **by name** via the secrets provider and
  lives **outside the data repo** (NFR-005, Principle 1).
- A request **without** the correct token MUST be rejected with **`401`** before any purge — "only an
  authenticated push can purge a tag" (§15.4).
- The token MUST NOT be logged or echoed in the response.

## Request body

The body is a `RevalidateAction` (see `watch-edge.ts`):

```jsonc
{
  "kind": "revalidate",
  "tags":  ["data:content/about.md", "data:source/acme-shop"], // revalidateTag, by data key (FR-007)
  "paths": ["/about"],                                          // revalidatePath, by route (fallback)
  "dataVersion": "9f2a…c1"                                      // the §10 cache-key hash — precise (FR-007)
}
```

- `tags` and `paths` MUST be **precise** — derived from the changed data keys / touched routes and
  keyed off `dataVersion`. A single-route content edit MUST NOT purge the whole cache (FR-007, §15.4
  "a stale tag is precise, not a blanket purge").
- At least one of `tags` / `paths` MUST be non-empty (an empty purge is a no-op error).

## Effect (FR-005, §15.4)

1. Mark the given tags/paths **stale in every region** (no regeneration happens *now*).
2. On the **next request** to an affected route, the runtime regenerates it (Tier-1 / ISR) and
   updates the cache **globally**. There is **no build and no redeploy** (NFR-002).
3. The re-rendered output for a fixed `(intent, data-version, seed)` is **identical** to the original
   (FR-021, NFR-004, Principle 3) — the route changes *freshness*, never *content* or its *URL*
   (NFR-006).

## Response

| Status | When |
|---|---|
| `200` | Token valid; tags/paths marked stale. Body: `{ "revalidated": true, "count": <n> }`. |
| `401` | Missing/invalid `BYPASS_TOKEN` — rejected before any purge (FR-013). |
| `400` | Body is not a valid `RevalidateAction`, or both `tags` and `paths` are empty. |

## Idempotency (NFR-007)

- Re-posting the **same** `RevalidateAction` (e.g. a redelivered webhook plus a reconciler pass for
  the same `dataVersion`) MUST be a **no-op** beyond the first — purging an already-stale tag is
  harmless and MUST NOT cascade a rebuild.

## What this route MUST NOT do

- MUST NOT trigger a build or redeploy (that is the **structural** path — a Deploy Hook, separate;
  §15.4 Table 39 row 2).
- MUST NOT read or accept any secret from `ever.yml` or the data repo (NFR-005, Principle 1).
- MUST NOT regenerate routes synchronously inside the request — it only marks stale; the next
  *user* request regenerates (the cache-first ordering of Principle 4 is preserved).

## Cross-target note

- **Vercel:** Ever Zero's own Build-Output-API ISR endpoint (`ever.output/`); `revalidateTag` /
  `revalidatePath` semantics (FR-012).
- **Cloudflare:** the Worker receiver invalidates **Workers KV** keys (`WatchEdge.invalidateKeys`,
  §15.3 c).
- **VPS / container:** the runtime receiver invalidates **Redis / disk** keys (§15.3 d).
- **ever.co:** reached natively by the platform GitHub App; the operator wires nothing (FR-009).

## As-shipped alignment note (additive; verified against the `ever` monorepo — research D10)

This endpoint contract is realized **today on the hosted platform**,
not yet as a framework-owned HTTP module in `@ever-zero/runtime`:

- The hosted GitHub-App push endpoint
  verifies → resolves the tenant → decides → acts; on a **content** change it calls
  its revalidate dispatcher, which uses Next.js `revalidateTag(tag, "max")` to mark the precise
  `data:<…>` tags stale so the next request re-renders (Tier-1 / ISR) with no build — the §15.4 row-1
  effect. (Note: the hosted GitHub-App route rejects an **unverified** delivery with **`400`**, and
  acknowledges non-push / unmapped deliveries with **`200`**, per feature 026; the **`401`** in this
  contract is the per-target *revalidation-route* `BYPASS_TOKEN` rejection, which the deploy-* edges
  enforce when they POST to their own `/__ever/revalidate` route — see each plugin's
  `REVALIDATE_TOKEN_HEADER` + `assertPrecise`.)
- On **Vercel** the ISR substrate is emitted by `packages/plugins/deploy-vercel/src/build-output.ts`
  (`.vercel/output/` Build Output API v3 + an ISR/data-cache route rule), not a Next.js app (FR-012).
- The `/__ever/revalidate` **path** is a per-plugin constant (`VERCEL_REVALIDATE_ROUTE`,
  `CLOUDFLARE_REVALIDATE_ROUTE`, `NODE_REVALIDATE_ROUTE`); the `RevalidateAction` body shape is the
  shared `@ever-zero/runtime` type. A single framework-owned 401/400/200 handler module remains a
  follow-up (tasks T026/T049). Nothing here is removed — this stays the target contract.
