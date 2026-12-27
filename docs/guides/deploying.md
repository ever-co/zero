---
title: Deploying
sidebar_position: 3
---

# Deploying

An Ever Zero site builds to a **portable, web-standard server bundle** via Nitro, then deploys to whatever target you select by token. Because the deploy target is a [seam](../concepts/plugins-and-the-kernel.md) (Constitution [Principle 8](../concepts/the-constitution.md)), switching from Node to Cloudflare to Vercel is a one-line `ever.yml` edit — your data, content, and teaching are untouched.

## Build first

`0 build` snapshots the data repo into deployable artifacts — it prebakes the static tiers and emits a standalone Nitro server entry:

```bash
0 build
# → ever.output/server/index.mjs   (a web-standard `fetch` handler)
#   routes discovered from your content; baked from the committed artifact alone — no DB, no network
```

`node ever.output/server/index.mjs` runs it: it listens on `PORT` (or `NITRO_PORT`; default 3000) and
`HOST`. With `@ever-zero/deploy-node` and `nitropack` installed, the bundle is Nitro's `node-server` output,
moved into `ever.output/` (only its own entries are replaced there; the local log store stays). Without
them, the dependency-free entry serves each prebaked head's HTML from `ever.output/public/` and hands
the agent surfaces to its `fetch` handler; imported instead of run, it only exports that handler.

The build is deterministic and creds-free: with no model key it bakes the offline plan, so you always get a valid bundle. The output reports its routes, the Nitro preset, and the bundle size:

```jsonc
{ "phase": "build", "routeCount": 1, "bundle": { "nitroPreset": "node-server", "runtimeBundleRef": "…/ever.output/server/index.mjs" } }
```

## Select a deploy target

In [`ever.yml`](./configuration.md#provider-selection-by-token), the flat top-level `deploy:` token picks the adapter (there is no `providers:` wrapper — see [configuration](./configuration.md#provider-selection-by-token)):

```yaml
deploy: node        # or vercel · cloudflare · edge — the OSS default is node
```

| Token | Package | Nitro preset | Best for |
|-------|---------|--------------|----------|
| `deploy:node` | `@ever-zero/deploy-node` | `node-server` | containers, VMs, **k8s**, self-host |
| `deploy:vercel` | `@ever-zero/deploy-vercel` | `vercel` | Vercel's edge + functions |
| `deploy:cloudflare` | `@ever-zero/deploy-cloudflare` | `cloudflare-module` | Workers at the edge |
| `deploy:edge` | (generic edge) | portable edge | any web-standard runtime |

Then:

```bash
0 deploy                  # deploy via the configured target (default: a preview deployment)
0 deploy --prod           # promote to production
0 inspect <deployment>    # render, routes, tier mix, resolved providers
0 rollback                # instant revert to a prior deployment
0 alias <deployment> <domain>   # attach a custom/preview URL
```

`0 deploy` produces a **preview** by default; `0 deploy --prod` runs a production deploy via the configured adapter; `0 promote <id>` instantly re-points the production alias to an existing artifact (no rebuild). Rollback is instant because deployments are immutable artifacts.

## The four deploy-target classes

Ever Zero defines four classes of deploy target (§15.3). One app — the same data repo, component kit, and protocol — runs on any of them through thin adapter packages that are Nitro presets under the hood. The `0` CLI serves **local previews** (`0 dev`), but the deployed target **watches the data repo** and re-renders automatically on every commit — local preview and remote serving are distinct roles.

### a) Ever Zero (ever.co) — managed, zero-config

The first-party platform is the zero-ops path. Push the data repo and get edge-served Tier-0/1, a hosted or bring-your-own model, the self-improvement loop, and traffic capture wired in by default.

- **Watch transport:** ever.co acts as a **GitHub App** on the data repo. A commit triggers on-demand revalidation of affected routes or re-bakes the Tier-0 head — **no Deploy-Hook URL to wire by hand.**
- Nitro preset: managed internally (the platform's internal preset is not user-configurable).
- Every loop (self-improvement, demand-aware prebake, eval) is on out of the box. The only target where this is true.

### b) Vercel — Build Output API + Fluid Compute

Ever Zero emits a Build Output API bundle (`ever.output/`) and runs its server on Vercel Functions using **Fluid Compute** — full Node runtime, reused instances, low cold-start. Prebaked routes ship as static output; Tier-1 uses ISR / the data cache.

- **Watch transport (content change):** the separate data repo fires a GitHub `push` webhook → Ever Zero's revalidation route (`revalidatePath` / `revalidateTag`, on-demand ISR) — re-render, no rebuild.
- **Watch transport (structural change):** a **Vercel Deploy Hook** (`POST` to the project's hook URL) triggers a new build when routes, `ever.yml`, the kit, or the traffic summary change.
- Nitro preset: `vercel`.
- Traffic signal: Vercel Analytics or Ever Zero's own request log.

```yaml
deploy: vercel
```

### c) Cloudflare — Workers + Static Assets + KV

Ever Zero runs as a **Cloudflare Worker** (via the `cloudflare-module` Nitro preset). Static Assets serve Tier-0 prebaked routes; **Workers KV** holds the Tier-1 / ISR cache and the semantic (L2) cache (§10).

- **Watch transport:** the Worker's own webhook receiver catches the data-repo `push` and invalidates the KV cache keys for affected routes, re-rendering in place.
- Tier-0 prebake can read **Cloudflare Zone Analytics** at deploy time to build the traffic-aware hot set (§8.1) — this requires a custom domain and a Zone-Analytics token; `*.workers.dev` domains have no zone analytics.
- Nitro preset: `cloudflare-module`.

```yaml
deploy: cloudflare
```

:::note
The traffic-aware prebake decision belongs to the Ever Zero runtime, not the Cloudflare platform. When a custom zone is unavailable, Ever Zero falls back to its own runtime request log — the prebake logic is identical on every target.
:::

### d) Node / Bun / Deno / Docker / Kubernetes — self-hosted

A plain long-running process behind any reverse proxy — the Nginx/Apache analogy of §15. The `node-server` Nitro preset produces a standard `fetch`-handler entry point with no platform lock-in.

- **Watch transport:** the runtime's own webhook receiver catches the data-repo `push` and invalidates the Redis / disk cache for the affected keys, re-rendering in place.
- Cache backends: Redis, SQLite, or disk — configured via **unstorage** (§43), the same interface used on every other target.
- Traffic signal: the runtime's own request log.
- Nitro preset: `node-server`.

Full target-to-cache-to-watch summary (§15.3, §37):

| Target | Nitro preset | Tier-0 storage | Tier-1 / semantic cache | Watch transport |
|--------|-------------|----------------|------------------------|-----------------|
| Ever Zero (ever.co) | managed | edge prebake | edge KV | GitHub App (native) |
| Vercel | `vercel` | Static Output | ISR / data cache | `push` webhook → revalidate; Deploy Hook for builds |
| Cloudflare | `cloudflare-module` | Static Assets | Workers KV | Worker webhook receiver |
| Node / Docker / k8s | `node-server` | disk / Redis | Redis / disk | Runtime webhook receiver |

:::tip
Because Ever Zero emits its own Build Output API bundle, the Vercel revalidation endpoint is owned by Ever Zero via the Build Output API's ISR support — not a Next.js app. This is the same custom-solution path Vercel documents for non-Next frameworks.
:::

## Tier mapping per target

The render tier model (Tier 0 prebake → Tier 1 cached gen → Tier 2 template-fill → Tier 3 synthesis) maps onto target capabilities as follows (§37, Table 19):

| Target | Tier-0 / Tier-1 mapping |
|--------|------------------------|
| Ever Zero (ever.co) | edge prebake + edge cache; every loop on by default |
| Vercel | Static Output (Tier-0) + ISR / data cache (Tier-1) |
| Cloudflare | Static Assets (Tier-0) + Workers KV (Tier-1 + semantic) |
| Node / Bun / Deno | disk / Redis cache for both tiers |
| Docker / k8s | Redis / disk; any reverse proxy in front |

The traffic signal and prebake decision (§8.1) belong to the **runtime**, not the platform — they travel with the data repo. Traffic-aware pre-rendering is portable across all targets.

## Environments and secrets

Model keys and provider secrets are referenced **by name** and scoped per environment — never committed:

```bash
0 env add AI_GATEWAY_API_KEY --env production    # store a secret reference for an environment
0 env ls                                          # list env-var references (names, never values)
0 link                                            # bind the local repo to a hosted project
```

A secret is resolved through the secrets provider at boot (Constitution [Principle 9](../concepts/the-constitution.md)); `ever.yml` only ever holds the **name**.

:::warning
Two secrets require special handling on Vercel and Cloudflare targets. The revalidation route is guarded by a secret / `BYPASS_TOKEN` so only an authenticated push can purge a cache tag. The Deploy-Hook URL is itself a secret (treat it as a revocable token). Both live outside the data repo and must never be committed alongside the content they protect (§15.4).
:::

## Self-hosting (Node / containers / Kubernetes)

The `node-server` preset is a standard Node server — no platform lock-in. A minimal container:

```dockerfile
FROM node:24-slim
WORKDIR /app
COPY ever.output ./ever.output
EXPOSE 3000
CMD ["node", "ever.output/server/index.mjs"]
```

```bash
0 build                                  # produce ever.output/
docker build -t my-site . && docker run -p 3000:3000 my-site
```

From there it deploys like any container image — to a VM, a PaaS, or a Kubernetes cluster behind your own ingress. Because the bundle is self-contained and serves from the **committed artifact alone** (no DB, no network at request time for the baked tiers), it is a clean fit for horizontally-scaled, stateless replicas.

> Ever Zero is open-core: you can self-host the entire framework, including the `@ever-zero/plugin-ui` dashboard, with no hosted dependency. The hosted **[Ever One](https://one-app.ever.co)** (`one-app.ever.co`) adds multi-team, billing, and managed execution on top — you never need it, but it removes the ops work. The Platform has its **own** docs (the Next.js-vs-Vercel split).

## Data-repo watch and tier-aware re-render

The deployed target watches the data repo and chooses the **cheapest re-render path per change** — it does not blindly rebuild (§15.4). The trigger is the data repo's GitHub `push` webhook; the watcher classifies the diff and picks a tier-aware action:

| Change class | Action | Tier |
|---|---|---|
| Content-only change to existing routes | on-demand revalidation (`revalidateTag` / `revalidatePath`); re-render only affected routes on next request, no rebuild | Tier-1 / ISR |
| Structural change (new routes, kit / `ever.yml` / instructions / skills, or a hot-set shift in the traffic summary) | fire a Deploy Hook or ever.co's equivalent to re-run the build and re-bake the Tier-0 head | Tier-0 |

Invalidation keys off the `dataVersion` already in the cache key (§10), so a stale tag is precise, not a blanket purge. The watch transport differs per target (GitHub App / Deploy Hook / webhook receiver) but the decision logic is identical everywhere.

## Cross-cutting extensions

Auth, rate limiting, and observability are all `0 add`-installable extensions that the delivery layer hosts — none live in the core (§37):

| Extension | Default adapter | Note |
|---|---|---|
| Auth | Better Auth (self-hosted) | Clerk and WorkOS as managed adapters behind one session/RBAC contract |
| Rate limiting | token-bucket / sliding-window | attached per route or per tool by the model |
| Observability | OpenTelemetry auto-instrumentation | covers HTTP and data layers |

## Verify a deployment

```bash
0 inspect <deployment>    # tier mix + route table + providers
0 logs                    # stream deployment logs
0 why <url>               # which facts, skills, and data source produced a given render
```

`0 why` is unique to Ever Zero: because every render is grounded with provenance ([Principle 5](../concepts/the-constitution.md)), you can ask *why* any page says what it says and get back the exact facts behind it.

## Learn more

- [Part III · Architecture From First Principles](../design/03-architecture.md) — §15.3 Deployment targets, §15.4 Data-repo change → re-render, §8.1 Demand-aware rendering and the traffic signal
- [Part VIII · The Swappable Layers](../design/08-swappable-layers.md) — §37 The delivery layer: deploy targets, Nitro presets, cache mapping, and cross-cutting extensions (auth, rate limiting, observability)
