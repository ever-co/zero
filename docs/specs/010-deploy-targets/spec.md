# Feature Specification: Deploy targets (Nitro presets)

**Feature Key**: `010-deploy-targets` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §15.3 ("Deployment targets: run Ever Zero anywhere"); §37 / Table 19 ("The delivery layer: deploy targets"); §72.6 / DeployTargetRef table; §65.3 / Listing 15 monorepo layout; Table 21 MVP reference stack; §44 milestone M3; §32 / Table 15 providers-vs-contributions; Listing 14 plugin lifecycle; Appendix N.2 "Deploy time"; Appendix L.1 & L.5; §8.1 traffic-aware prebake portability; References 22 (OpenNext Cloudflare) & 23 (Vercel Build Output API).

## Summary

Ever Zero must run the same data repo, protocol, and component kit on any of several hosts without architectural change, because "where it runs is a packaging concern, not an architectural one" (§15.3). This feature defines the **DeployTarget** capability: a swappable provider, selected once per environment in `ever.yml`, that packages an Ever Zero build and maps its render tiers and cache onto a specific host's primitives. The MVP ships first-party targets for **Node** (standalone server), **Vercel** (Build Output API + Fluid Compute, with ISR), and **Cloudflare** (Workers + Static Assets + Workers KV); **Bun** and **Deno** are reachable as deploy presets rather than separate packages. Developers author and build on Node and may deploy to any supported target unchanged (§L.5, Table 21).

## User Scenarios & Testing

### Primary user story

As a developer who has built an Ever Zero site on Node, I want to choose a deploy target by name in my configuration and ship the exact same repo to Vercel, Cloudflare, or a plain Node host, so that my hosting decision is a one-line packaging choice rather than a rewrite, and the site behaves identically — same routes, same tier mix, same self-improvement and traffic signal — wherever it runs.

### Acceptance Scenarios

1. **Given** a built Ever Zero site and `ever.yml` that selects no deploy target, **When** the operator runs the deploy command, **Then** the system reports that no target is configured and names the available first-party targets (node, vercel, cloudflare) rather than failing silently.

2. **Given** `ever.yml` selects the `vercel` target, **When** the operator deploys, **Then** the system emits a Build Output API bundle in which prebaked Tier-0 routes are static output, the request pipeline runs on Fluid Compute, and the Tier-1 cache is mapped to ISR / the data cache (§15.3 b, §37 Table 19).

3. **Given** `ever.yml` selects the `cloudflare` target, **When** the operator deploys, **Then** the system packages the app as a Worker with Tier-0 served from Static Assets and the Tier-1 / semantic cache held in Workers KV (§15.3 c, §37 Table 19).

4. **Given** `ever.yml` selects the `node` target, **When** the operator deploys, **Then** the system produces a standalone long-running server runnable behind any reverse proxy, with the cache on a disk/Redis driver (§37 Table 19, §72.6).

5. **Given** a single committed data repo and a fixed `(intent, data-version, seed)`, **When** the site is deployed to two different targets, **Then** the same request produces the same projected response on both, differing only in how the host serves it (§15.3 "Portable along two axes").

6. **Given** a repo whose committed traffic summary ranks a hot set of routes, **When** the site is deployed to any supported target, **Then** the same hot set is prebaked into Tier-0, because the traffic signal and prebake decision belong to the runtime and travel with the repo, not the host (§8.1, §15.3, N.2).

7. **Given** an `ever.yml` that names `bun` or `deno` as the deploy runtime, **When** the operator deploys, **Then** the site is packaged via the corresponding Nitro preset (no separate target package is required) and runs natively on that runtime (§L.5, §72.6, Listing 15).

8. **Given** an authoring workstation, **When** the developer runs the local dev and build steps, **Then** those steps run on Node regardless of which runtime the chosen deploy target ships to (§L.5 "develop on Node, ship on any of the three").

9. **Given** a deploy target is selected, **When** the build references a secret (e.g. a host token), **Then** the secret is referenced by name and resolved through the secrets provider, never read from `ever.yml` (Constitution §9).

### Edge Cases

- **Cloudflare on `*.workers.dev`:** zone-analytics-driven prebake is unavailable on a `*.workers.dev` subdomain; a custom domain and a Zone-Analytics token are required for that enrichment. The runtime's own committed traffic log MUST remain the default and keep prebake working when zone analytics is absent (§15.3 c, §8.1).
- **Native-binary on edge/Workers:** a target that cannot load a NAPI binary (e.g. Workers) MUST be served by the WASM fallback of any native dependency rather than failing the deploy (§L.5 "Native-binary caveats").
- **Vercel + Bun:** the Bun deploy preset MUST NOT be used when deploying to Vercel; Vercel's own path is used instead (§L.5).
- **Switching targets:** moving a repo from one target to another MUST NOT require changes to data, protocol, or kit, and MUST NOT forfeit traffic-aware prebake or the self-improvement loop, since those are runtime features that travel with the repo (§15.3, N.2).
- **More than one target configured:** because exactly one DeployTarget wins per environment, the selection MUST resolve to a single target deterministically; an ambiguous or unknown token MUST surface a clear error [NEEDS CLARIFICATION: precise multi-environment selection semantics — how `ever.yml` distinguishes per-environment targets — is not specified in the design].

## Requirements

### Functional Requirements

- **FR-001:** The framework MUST expose a single **DeployTarget** capability that packages a built Ever Zero site for one host and maps that host onto the site's render tiers and cache.
- **FR-002:** The DeployTarget MUST be a swappable provider with cardinality "exactly one wins" per environment, selected by a token in `ever.yml` (and resolvable by the model), the same way Git host, model, and cache are chosen (§32 Table 15, §72.6).
- **FR-003:** The framework MUST ship three first-party deploy targets in the MVP — **node**, **vercel**, and **cloudflare** — each packaged as its own plugin under `packages/plugins/deploy-*` (§65.3 Listing 15).
- **FR-004:** The **vercel** target MUST produce a Build Output API bundle, run the request pipeline on Fluid Compute, ship prebaked Tier-0 routes as static output, and map the Tier-1 cache to ISR / the data cache (§15.3 b, §37 Table 19, §72.6, Ref 23).
- **FR-005:** The **cloudflare** target MUST package the app as a Worker, serve Tier-0 from Static Assets, and hold the Tier-1 and semantic cache in Workers KV (§15.3 c, §37 Table 19, §72.6, Ref 22).
- **FR-006:** The **node** target MUST produce a standalone, long-running web-standard server that runs behind any reverse proxy, with the cache backed by a disk or Redis driver (§37 Table 19, §72.6).
- **FR-007:** The framework MUST make **Bun** and **Deno** reachable as deploy presets rather than as separate target packages, so a site can ship natively on those runtimes without a dedicated `deploy-bun` / `deploy-deno` package being installed (§L.5, §72.6, Listing 15).
- **FR-008:** Authoring (local dev) and build MUST run on Node regardless of the selected deploy target; the deploy step is the only place the target-specific packaging is applied ("develop on Node, deploy on any") (§L.5, Table 21).
- **FR-009:** A single committed data repo deployed to any supported target MUST serve identical responses for the same `(intent, data-version, seed)`, with the host affecting only how the response is served, not its content (§15.3 "Portable along two axes", Constitution §3).
- **FR-010:** The traffic signal and the prebake (Tier-0 hot-set) decision MUST live in the runtime and travel with the repo, so traffic-aware prebake produces the same hot set on every target and is not lost when moving between hosts (§8.1, §15.3, N.2).
- **FR-011:** A deploy target MUST be able to ingest a host's native analytics where richer (e.g. Cloudflare zone analytics at deploy), normalised into the same in-repo traffic summary, while the runtime's own request log remains the default source (§8.1, §15.3 c).
- **FR-012:** The deploy step MUST run as a sequential lifecycle phase: the resolved DeployTarget ships the built artifact, and the same step is invoked by both the one-shot deploy verb and the agentic console's deploy action (Listing 14 `deploy` hook; §N.2 "Deploy"; §44).
- **FR-013:** The deploy build MUST read only committed data and committed traffic and MUST NOT reach into a production database at deploy/build time, so every deploy is reproducible from the repo alone (Constitution §4; §8.1 "No build-to-database coupling").
- **FR-014:** Each deploy target plugin MUST declare, under least privilege, the resources it needs (network hosts, secrets, filesystem), and any host secret MUST be referenced by name and resolved through the secrets provider — never stored in `ever.yml` (Constitution §9).
- **FR-015:** The set of MVP first-party deploy targets — node, vercel, cloudflare, plus Bun/Deno presets and a managed ever.co path — MUST be extensible: additional targets (e.g. Docker/k8s, other hosts) install later through the same provider seam without a core change (§37, §72.6, §65.3 "extra deploy-NAME ... install later").

> The following requirements (FR-016..FR-021) were added to keep the spec aligned with — and slightly ahead of — the shipped implementation (additive only; no prior requirement changed). See "Implementation Alignment" below for the exact symbols/paths they describe.

- **FR-016:** The `DeployTargetRef` provider token MUST be a phantom-typed `ProviderRef<DeployTarget>` minted by `@ever-zero/plugin`'s `defineToken` with a stable, lowercase, dotted id (`ever.deploy`), so a mistyped or non-existent token is a compile error rather than a silent runtime miss, and so the kernel keys "exactly one wins" selection on that id (§31, §32 Table 15; mirrors the seven sibling tokens). The token is the vendor-free core/plugin socket; the host-specific code stays in the `deploy-*` plugins (FR-002, NFR-007).
- **FR-017:** Each `deploy-*` plugin MUST be a `definePlugin(...)` whose applicability is scoped to the deploy mode (`apply: "deploy"`), that `provides` the `DeployTargetRef` token (one winner per environment), and that taps the sequential `deploy` lifecycle hook — so develop/build can never accidentally apply target-specific packaging (FR-008, FR-012, §31 Listing 14).
- **FR-018:** The `node` deploy plugin (the standalone-runtime package that also owns the Bun/Deno preset switch) MUST register a single shared `deploy` command/entrypoint that both the one-shot CLI verb and the agentic console action call, so the two surfaces resolve, package, and ship through one code path with no second implementation (FR-012; the shipped `runDeploy(...)` entrypoint + `deploy` CommandPoint registration).
- **FR-019:** Until the full rich `DeployTarget` capability surface (the `DeployTarget`/`TierMapping`/`DeployContext`/`DeployResult`/`BuildArtifact`/`TrafficSummary`/`TrafficIngestAdapter`/`DeployGuards` shapes in `contracts/deploy-target.ts`) is published from `@ever-zero/core`, each `deploy-*` plugin MUST carry that contract locally (a per-package mirror that imports no vendor SDK) and adapt it onto the loose structural `DeployTarget` placeholder at the `provides` seam, with a tracked TODO(M0/M3) to collapse the adapter once core owns the contract. The rich impl is the source of truth; the adapter only narrows the loose payload (NFR-007, plan "core ↔ plugin import direction").
- **FR-020:** Each deploy target MUST declare its least-privilege `HostResourceNeeds` (network hosts, secret NAMES, filesystem paths) so the kernel can grant only those; the shipped targets expose this as a frozen, exported constant (e.g. `VERCEL_NEEDS`, `CLOUDFLARE_NEEDS`, and the node target's constructed `needs`) and the cloudflare target's WASM-fallback selector MUST run before packaging so a NAPI-only dependency without a WASM build is refused loudly, never crashing the Worker at runtime (FR-014, NFR-005, NFR-008).
- **FR-021:** The cloudflare target MUST treat the host-analytics ingest as optional enrichment that falls back gracefully: on `*.workers.dev` (detected by a `*.workers.dev` host check) or when the `CF_ZONE_ANALYTICS_TOKEN` secret cannot be resolved, `ingest()` returns no enrichment rows and the in-repo committed log remains the authority; the vercel target's analytics ingest MUST likewise return no rows (never throw) when its token is absent or the API is unreachable (FR-010, FR-011, §8.1, edge case `*.workers.dev`).

### Non-Functional Requirements & Constraints

- **NFR-001 (Substrate fidelity):** Deploy MUST remain "the least interesting of the three times" — a packaging concern over the fixed Nitro/h3 substrate, introducing nothing architectural. No deploy target may alter the render, cache, grounding, or self-improvement behavior of the runtime (Constitution §8; §N.2; §15.3).
- **NFR-002 (Determinism preserved across hosts):** The determinism guarantee at the projection layer MUST hold on every target; a host's caching primitives (ISR, KV, disk) may change how a response is stored and served but MUST NOT make output probabilistic (Constitution §3; FR-009).
- **NFR-003 (Cache portability):** The cache store is an orthogonal provider; its driver (memory / FS / Redis / KV) is chosen per deploy, and the two-layer exact+semantic cache MUST be portable across all targets so swapping target does not change cache semantics (§72.6, §10).
- **NFR-004 (Performance posture per target):** Each target MUST map tiers to its host's fast path — Tier-0 to static output / Static Assets, Tier-1 to ISR / KV / Redis / disk — so most requests are served without inference, consistent with the cache-first pipeline (Constitution §4; §37 Table 19; N.2).
- **NFR-005 (Least-privilege & secrets):** Deploy targets MUST operate under the kernel's capability grants and MUST NOT broaden the plugin's declared resource scope at deploy time (Constitution §9; FR-014).
- **NFR-006 (Stable URLs across hosts):** The deployed site MUST preserve addressable, shareable, crawlable URLs and indexable HTML projection on every target; no target may degrade the URL contract (Constitution §11).
- **NFR-007 (No vendor in core):** The DeployTarget contract lives in the core as a typed interface; every host-specific choice lives in a `packages/plugins/deploy-*` plugin and carries no dependency into the core (Constitution §8; §65.3).
- **NFR-008 (Runtime caveats honored):** Targets that cannot load native NAPI binaries MUST use the documented WASM fallback, and incompatible preset/host combinations (e.g. Nitro Bun preset on Vercel) MUST be prevented (§L.5).

> NFR-009..NFR-010 added to keep the spec aligned with the shipped implementation (additive only).

- **NFR-009 (Vendor-free socket; rich contract mirrored):** The provider token (`DeployTargetRef`) and the structural `DeployTarget` placeholder it currently selects MUST carry zero vendor dependency (no Vercel/Cloudflare/Wrangler/Nitro/unstorage import on the socket side). The rich `DeployTarget` contract MAY be mirrored inside each `deploy-*` plugin as pure structural types until `@ever-zero/core` publishes it, provided the mirror imports no vendor SDK and an `// @ts-expect-error`/no-vendor guard locks conformance (NFR-007, Constitution §8).
- **NFR-010 (Graceful analytics fallback never breaks prebake):** Any host-analytics ingest MUST be non-fatal — a missing token, an unreachable API, an unexpected payload, or a `*.workers.dev` host MUST cause the target to fall back to the in-repo committed log (returning no enrichment rows) rather than throwing or failing the deploy, so traffic-aware prebake keeps working on every target (FR-010, FR-011, §8.1).

### Key Entities

- **DeployTarget (provider):** The single, swappable capability that packages a build for one host and maps tiers and cache onto that host. Exactly one is resolved per environment by `ever.yml` (token `DeployTargetRef`).
- **Deploy target plugin:** A first-party or third-party package (`deploy-node`, `deploy-vercel`, `deploy-cloudflare`, …) that provides a DeployTarget implementation and declares the host resources/secrets it needs.
- **Deploy preset:** A runtime packaging variant (Bun, Deno) reachable without a dedicated target package; selects how the build is bundled for that runtime.
- **Build artifact:** The deployable snapshot of the data repo (the prebaked Tier-0 head plus the runtime), produced by the build step and consumed by the deploy step; reproducible from the committed repo alone.
- **Tier-0 / Tier-1 mapping:** The correspondence between Ever Zero's render tiers and a host's primitives — Tier-0 → static output / Static Assets; Tier-1 (and semantic cache) → ISR / Workers KV / Redis / disk.
- **Traffic summary:** The in-repo, committed record of demand that drives the prebake decision; travels with the repo and is portable across targets, optionally enriched by a host's native analytics.
- **Cache provider (orthogonal):** The store whose driver (memory / FS / Redis / KV) is chosen per deploy and is portable across targets; not part of the DeployTarget but resolved alongside it.

## Implementation Alignment (as-shipped)

This section records, as documentation, where the capability actually lives in the `ever` monorepo as of this pass, so the spec stays accurate against the code. It adds nothing to the requirements above; it only resolves spec↔code drift. Nothing was removed.

- **Socket location (drift corrected):** The earlier design intent placed the `DeployTarget` interface + token in `@ever-zero/core/src/providers/deploy-target.ts`. As shipped, the token lives in `@ever-zero/plugin` (`packages/plugin/src/tokens.ts` → `export const DeployTargetRef = defineToken<DeployTarget>('ever.deploy')`) and the *structural placeholder* `DeployTarget` interface (`{ deploy?(artifact: unknown, opts?: unknown): Promise<void> | void }`) lives in `@ever-zero/plugin` (`packages/plugin/src/capabilities.ts`). Those capability interfaces are "conceptually owned by `@ever-zero/core`" with a tracked `TODO(M0)` to migrate; the design anchor (§65.3 Listing 15 "core owns interfaces") is satisfied by the vendor-free socket, just hosted in `@ever-zero/plugin` for now (see FR-016, FR-019, NFR-009).
- **Rich contract, per-plugin mirror:** the full `DeployTarget` contract from `contracts/deploy-target.ts` is mirrored in each plugin: `packages/plugins/deploy-node/src/deploy-target.ts`, `packages/plugins/deploy-vercel/src/contract.ts` (interface named `DeployTargetContract`), and `packages/plugins/deploy-cloudflare/src/contract.ts` (interface named `DeployTarget`). Each plugin's `index.ts` adapts the rich impl onto the loose token via a `toSocket(...)` / inline adapter (`TODO(M0/M3)`).
- **File layout (drift corrected):** plugin sources are flat under `src/` with co-located `*.test.ts` (e.g. `deploy-node/src/target.ts`, `target.test.ts`), not the `src/index.ts`+`target.ts`+`test/` subtree the plan/tasks originally sketched. Both layouts express the same modules; the as-shipped flat layout is authoritative.
- **Shipped modules per plugin:** `deploy-node`: `index.ts`, `target.ts`, `cache.ts`, `guard.ts`, `deploy-target.ts`, `presets/{node,bun,deno}.ts`. `deploy-vercel`: `index.ts`, `target.ts`, `build-output.ts`, `tiers.ts`, `analytics.ts`, `guard.ts`, `contract.ts`. `deploy-cloudflare`: `index.ts`, `target.ts`, `tiers.ts`, `cache-kv.ts`, `zone-analytics.ts`, `wasm-fallback.ts`, `contract.ts`. (The `watch-contract.ts` / `watch-edge.ts` / `classify.test.ts` / `no-fork.test.ts` files in these packages belong to feature **031-remote-watch-deploy**, not this feature.)
- **Shared deploy entrypoint:** `deploy-node/src/index.ts` exports `runDeploy(target, ctx)` and registers a `deploy` `CommandPoint`; `deploy-vercel/src/index.ts` exports `runVercelDeploy(ctx)`. Both surfaces (CLI `0 deploy` / console `/deploy`) flow through the single entrypoint (FR-012, FR-018).
- **Guards (as-shipped):** the bun-on-vercel guard is `assertPresetAllowed(target, preset)` (in both `deploy-node/src/guard.ts` as `deployGuards.assertPresetAllowed` and `deploy-vercel/src/guard.ts`); the unknown-target guard is `assertKnownTarget(...)`; the Workers WASM-fallback guard is `assertNativeBinaryServable(target, dep)` in `deploy-cloudflare/src/wasm-fallback.ts` (with `WASM_FALLBACKS`, `NoWasmFallbackError`, `selectWasmFallbacks`).
- **Least-privilege needs (as-shipped):** declared as exported constants — `VERCEL_NEEDS` (`network:["api.vercel.com"]`, `secrets:["VERCEL_TOKEN"]`, `filesystem:[".vercel/output"]`), `CLOUDFLARE_NEEDS` (`network:["api.cloudflare.com"]`, `secrets:["CF_API_TOKEN","CF_ZONE_ANALYTICS_TOKEN"]`, `filesystem:[".ever/output/cloudflare"]`), and the node target's constructed `needs` (fs + optional `redis` network when the cache driver is redis; empty `secrets`). NOTE/known gap: these are NOT yet mirrored into an `ever` manifest field in each `package.json` (unlike `git-*` plugins) — see research "Known gaps / follow-ups".
- **Nitro version (drift corrected):** the shipped `package.json` files depend on `nitropack ^2.x`, not Nitro v3. The plan/research/data-model still describe "Nitro v3" as the design target; treat the v3 references as forward-looking until the dependency is bumped (recorded in research "Known gaps / follow-ups"). The cloudflare preset constant is `cloudflare-module` (`CLOUDFLARE_NITRO_PRESET`).
- **Runtime deploy seam (drift corrected):** there is no `packages/runtime/src/deploy/` directory as shipped. `BuildArtifact` lives only in the plugin contract mirrors; the host-analytics normaliser is implemented locally per plugin (`normalizeVercelPoint`, `normalizeZoneRow`) with a `TODO(M3)` to centralise it in `@ever-zero/runtime`. The runtime's traffic seam that exists today is `packages/runtime/src/traffic/{record.ts,rollup.ts}`, and the shared watch decision (feature 031) is `packages/runtime/src/watch/decision.ts`.

## Out of Scope

- The mechanics, file shapes, command-line flags, build pipeline, and Nitro-preset internals that implement any target (all HOW — deferred to the plan).
- Deployment-lifecycle operations beyond shipping the artifact — promote, rollback, alias, inspect, logs, env, link — which are separate CLI verbs (§N.2, §44) and not part of this feature's scope.
- The first-party managed **ever.co** target, including its always-on loops and zero-config path — referenced for completeness but specified elsewhere (§15.3 a, §22).
- **Docker / Kubernetes** packaging as a distinct target — acknowledged as a later/extra `deploy-docker` plugin through the same seam, not part of the MVP three (§37 Table 19, §65.3).
- The cache store's internal design and driver implementations (the orthogonal CacheProvider, §10) — referenced only where the target maps tiers onto it.
- Cross-language runtimes (Python, Rust); the MVP is TypeScript-first and these are deferred (Constitution §12; §15.3 "Portable along two axes").

## Review & Acceptance Checklist

- [ ] DeployTarget is defined as a single swappable provider, one per environment, selected by `ever.yml` token.
- [ ] First-party MVP targets node, vercel, and cloudflare are each specified with their tier/cache mapping.
- [ ] Vercel mapping covers Build Output API, Fluid Compute, and ISR / data cache.
- [ ] Cloudflare mapping covers Workers, Static Assets (Tier-0), and Workers KV (Tier-1 / semantic cache).
- [ ] Node mapping covers a standalone server with disk/Redis cache behind any reverse proxy.
- [ ] Bun and Deno are specified as presets, not as separate target packages.
- [ ] "Develop on Node, deploy on any" is captured as an explicit requirement.
- [ ] Identical-output-across-targets is an asserted, testable requirement tied to determinism.
- [ ] Traffic-aware prebake portability (runtime owns the signal) is required and edge-cased for `*.workers.dev`.
- [ ] Secrets-by-name, least-privilege, and no-DB-at-build constraints from the constitution are reflected.
- [ ] No implementation detail (preset names as code, file layouts, flags) leaks into requirements.
- [ ] Every requirement traces to the design anchor; open questions are marked [NEEDS CLARIFICATION].
- [ ] Out-of-scope clearly excludes promote/rollback/alias, ever.co managed, Docker/k8s, and cache internals.

## Clarifications

- [NEEDS CLARIFICATION: per-environment target selection semantics — the design states "one deploy target per environment" but does not specify how `ever.yml` expresses environment-specific targets or resolves an ambiguous/unknown token. (§32, §72.6)]
- [NEEDS CLARIFICATION: whether the managed ever.co target and a Docker/k8s target are required in this feature's MVP or explicitly deferred to a later feature — the design lists them in Table 19 but frames node/vercel/cloudflare as the three MVP first-party packages. (§37, §65.3)]
- [NEEDS CLARIFICATION: the exact contract for ingesting a host's native analytics (e.g. Cloudflare Zone Analytics token) into the in-repo traffic summary — what the target must expose vs. what the runtime owns. (§8.1, §15.3 c)]
