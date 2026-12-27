# Implementation Plan: Deploy targets (Nitro presets)

**Spec**: ./spec.md · **Repo**: ever

> Scope: the **DeployTarget** capability — the typed contract in the core plus the three
> first-party deploy plugins (`packages/plugins/deploy-node`, `deploy-vercel`,
> `deploy-cloudflare`) and the Bun/Deno **presets** reachable without a dedicated package.
> Out of scope: promote/rollback/alias/inspect/logs/env CLI verbs (§N.2, §44), the managed
> ever.co target (§15.3 a / §22), a `deploy-docker` package, and the CacheProvider's
> internal driver design (§10) — referenced only where a target maps tiers onto it. Deploy
> is "the least interesting of the three times" (§N.2): a packaging concern over the fixed
> Nitro/h3 substrate, never an architectural one (§15.3). Everything traces to the design
> doc (§15.3, §37/Table 19, §72.6/DeployTargetRef table, §65.3/Listing 15, §32/Table 15,
> §31/Listing 14, §8.1, §N.2, Appendix L.1/L.5, Refs 22/23); nothing is invented.

## Technical Context

| Concern | Choice | WHY (Appendix L / design doc) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** for authoring/build; the **shipped site runs natively on whichever runtime the target deploys to** (Node/Bun/Deno/edge) | Appendix L.1 Table 34 + L.5 "Bun / Deno from day 0 — with one split": deploy on Bun/Deno is first-class (Nitro `bun`, `deno-server`, `deno-deploy` presets), but Vite does not yet bless Bun/Deno for `0` dev — "develop on Node, ship on any of the three". Constitution Principle 12 (TS-first; Python/Rust deferred). FR-008. |
| Server / deploy substrate | **Nitro v3 (h3 v2 / Rolldown)** — the DeployTarget is a Nitro v3 **preset** that maps the build-output contract onto one host | Appendix L.1 Table 34 ("Server / deploy = Nitro v3"); §37 "those adapters are Nitro deploy presets … 'deploy anywhere' is inherited, not rebuilt"; §N.2 "The DeployTarget provider is a Nitro v3 preset that maps the build-output contract onto one host's primitives". Constitution Principle 8: Nitro/h3 is one of the three fixed substrate parts. NFR-001, NFR-007. |
| Cache / storage (orthogonal) | **unstorage (Nitro drivers)** — memory / FS / Redis / CF-KV chosen **per deploy** | Appendix L.4 Table 37 ("Cache/storage = unstorage … one KV API across memory / FS / Redis / CF-KV; already in Nitro"); §72.6 "CacheProvider is an orthogonal provider … the two-layer exact+semantic cache is portable across all targets". The DeployTarget selects the driver but does **not** own cache logic. NFR-003. |
| Vercel target deps | **Vercel Build Output API + Fluid Compute + ISR / data cache** | §15.3 b ("emits a Build Output API bundle and runs its server on Vercel Functions (Fluid Compute — full Node, reused instances, low cold-start); prebaked routes ship as static output, Tier-1 uses ISR / the data cache"); §37 Table 19; §72.6; Ref 23 (Vercel Build Output API — deploy-adapter contract). FR-004. |
| Cloudflare target deps | **Cloudflare Workers + Static Assets + Workers KV** (via the OpenNext/Workers approach) | §15.3 c ("runs as a Worker, with Static Assets serving Tier-0 and Workers KV holding the Tier-1 / ISR cache and the semantic cache"); §37 Table 19 ("OpenNext · Workers; Static Assets (Tier-0) + KV"); §72.6; Refs 11 (ISR on CF Workers) & 22 (OpenNext Cloudflare). FR-005. |
| Node target deps | **Standalone long-running web-standard h3 server (via Nitro); disk / Redis cache** behind any reverse proxy | §37 Table 19 ("standalone server (web-standard h3 via Nitro); disk / Redis cache"); §15.3 d (the Nginx/Apache analogy — "a plain long-running process … behind any reverse proxy … cache in Redis / SQLite / disk"); §72.6. FR-006. |
| Native-binary fallback | **WASM build of any NAPI dependency** (e.g. `oxc-transform`) bundled as the fallback for edge/Workers | Appendix L.5 "Native-binary caveats": "oxc-transform is a NAPI binary — bundle its WASM build as the fallback for edge / Workers and non-NAPI targets". §43 "the one native binary, Oxc, ships a WASM fallback". Note: the transformer runs at **build** time on Node; the WASM fallback matters only for any native dep that would otherwise need to load on the target runtime. NFR-008, FR-... edge case "Native-binary on edge/Workers". |
| Traffic / prebake source | **In-repo committed traffic summary under `.ever/` (default)**, optionally enriched by a host's native analytics (e.g. Cloudflare Zone Analytics) at deploy, normalised into the same summary | §8.1 ("the runtime's own request log is the default source … Ever Zero can also ingest a host's native analytics where they are richer — querying Cloudflare's zone analytics at deploy time … normalised into the same in-repo summary, so the prebake logic is identical on every target"); §15.3 c. FR-010, FR-011, NFR-001. |
| Config format (selection) | **`ever.yml` (declarative YAML)** — selects the `DeployTargetRef` token | Appendix L.1 Table 34 (declarative, non-executable, Agent-editable — never `ever.config.ts`); §32 Table 15 (provider resolved by token in `ever.yml`, "resolvable by the model"); §72.6. Constitution Principles 1 & 9. FR-002. |
| Secrets | **Referenced by name, resolved through a secrets provider** — never read from `ever.yml` (e.g. a Vercel token, a CF API token + Zone-Analytics token) | §33 / §72.x secrets-by-name; Constitution Principle 9. FR-014, NFR-005. |
| Testing | **Vitest** (unit + contract over the DeployTarget interface, tier-mapping, preset selection, incompatibility guards) + a **cross-target determinism harness** that asserts identical projected output for a fixed `(intent, data-version, seed)` on ≥ 2 targets | Vite-native runner, consistent with the Vite 8 substrate. The "prove every seam swaps" claim of milestone **M3** (§44) is what these tests exist to prove. FR-009, NFR-002. [NEEDS CLARIFICATION: the design doc names no specific unit-test runner; Vitest chosen for substrate consistency, not from the doc.] |
| Lifecycle integration | **`deploy` lifecycle hook (kind: sequential)** — one resolved DeployTarget ships the built artifact; invoked identically by `0 deploy` and the Ink console's `/deploy` action | §31 Listing 14 (`deploy: (ctx) => void // sequential`); §N.2 "Deploy" row (`0 deploy` / `/deploy`); §44. FR-012. |
| Target / runtime profile | Authoring + build on Node 24; the resolved artifact runs on the target's runtime/primitives. The DeployTarget plugin is otherwise pure-JS and carries no core dependency. | §43 ("every Ever Zero dependency … is runtime-agnostic"; "develop on Node, deploy on any of the three"); §65.3 Listing 15 ("The core carries no vendor dependency; plugins do"). FR-008, NFR-007. |
| Performance & constraints | Each target maps tiers to its host's fast path — **Tier-0 → static output / Static Assets**, **Tier-1 (+ semantic) → ISR / KV / Redis / disk** — so most requests are served without inference. Build reads **only committed data + committed traffic**, never the live DB; every deploy is reproducible from the repo alone. | Constitution Principle 4 (cache-first; builds reproducible from the repo, no build-time DB); §37 Table 19; §8.1 "No build-to-database coupling"; §N.2. NFR-004, FR-013. |

**Key dependencies (direct, with WHY):**

- **`nitropack` v3** (the substrate; presets are the deploy mechanism) — the DeployTarget *is* a Nitro v3 preset mapping the build-output contract onto a host (§N.2, §37, Appendix L.1). Bun/Deno are reached as the stock `bun` / `deno-server` / `deno-deploy` Nitro presets (§43, L.5), which is why they need **no** separate package (FR-007).
- **`unstorage`** (Nitro driver layer) — the per-deploy cache **driver** selection (memory / FS / Redis / CF-KV) that the target wires to Tier-1/semantic cache; the cache *logic* is the orthogonal `CacheProvider`, not the DeployTarget (§72.6, §10, Appendix L.4).
- **`@ever-zero/core`** (workspace, types only) — the `DeployTarget` typed interface lives in the core as a provider socket; the deploy plugins import it as a **type** and carry no vendor edge into core (§65.3 Listing 15, NFR-007).
- **`@ever-zero/plugin`** / **`@ever-zero/kernel`** (workspace) — each `deploy-*` package is a `EverPlugin` that `provides` the `DeployTargetRef` token and taps the `deploy` hook (Listing 14); resolution is "exactly one wins" via the kernel's first/bail registry (§32 Table 15).
- Host SDKs live **only inside their plugin**: `deploy-vercel` → Vercel Build Output API tooling (Ref 23); `deploy-cloudflare` → Workers / Static Assets / Wrangler-class tooling + KV (Refs 11/22); `deploy-node` → none beyond Nitro's node-server preset. The **core carries none of these** (§65.3, NFR-007).

The DeployTarget contract deliberately does **not** depend on: any model/Agent SDK, the render engine, the Git host, or a production database. It packages an already-built artifact and maps tiers/cache onto a host — nothing more (NFR-001).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The deploy target is selected by a `DeployTargetRef` **token in declarative `ever.yml`** (§72.6); no `ever.config.ts`, no code in the data repo. The build artifact (prebaked Tier-0 head + runtime) is produced **outside** the repo and not committed (§N.2). Host secrets are referenced by name, never inlined (FR-014). |
| 2 | Agent is the request handler | **NA / PASS** | Deploy packages a runtime around the Agent; it never turns the site into build-time codegen. The Agent still handles requests at runtime on every target identically — the host changes only *how* a response is served, not *that* the Agent serves it (FR-009, NFR-001). |
| 3 | Probabilistic planning, deterministic output | **PASS** | NFR-002 / FR-009: the projection-layer determinism guarantee holds on every target. A host's caching primitives (ISR / KV / disk) change storage/serving, never make output probabilistic; the same `(intent, data-version, seed)` is reproducible and pinnable on all targets (cross-target determinism harness). |
| 4 | Cache-first; inference is the exception | **PASS** | NFR-004: each target maps Tier-0 → static output/Static Assets and Tier-1/semantic → ISR/KV/Redis/disk so most requests skip inference. FR-013: deploy build reads only committed data + committed traffic and MUST NOT reach a production DB — builds reproducible from the repo alone (Principle 4, §8.1). |
| 5 | No hallucinated facts — grounded | **NA** | Grounding is a runtime concern unchanged by host. The deploy step adds nothing to and removes nothing from grounding/provenance (NFR-001 "introduces nothing architectural"). |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | No target introduces an iframe or an isolation escape; the policy/sandbox gate is a runtime feature that travels unchanged with the repo to every host (NFR-001). Targets that cannot load a NAPI binary use the documented WASM fallback rather than weakening any boundary (NFR-008). |
| 7 | One source, every audience | **NA / PASS** | Bi-modal projection is a runtime/protocol concern; every target serves the same human+agent surfaces from the same plan. No target may make one audience diverge (NFR-001, NFR-006). |
| 8 | Everything swappable except the fixed substrate | **PASS** | This feature **is the seam in action**: `DeployTarget` lives in the core as a typed interface (one of the eight providers in §32 Table 15); every host-specific choice lives in a `packages/plugins/deploy-*` plugin with **no dependency into the core** (NFR-007). Nitro/h3 — the substrate it presets — is itself one of the three fixed parts; the deploy *target* is explicitly swappable (Principle 8 names it). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | FR-002: resolved by token in `ever.yml` (or by the model), "exactly one wins" via the kernel's bail hook. FR-014/NFR-005: each `deploy-*` declares least-privilege `needs` (network hosts, secrets, filesystem); the kernel grants only those; host secrets are by-name via the secrets provider. FR-015: additional targets install later through the same seam, no core change. |
| 10 | Self-improvement = reviewable, reversible commits | **PASS** | FR-010 / "Switching targets" edge case: the traffic signal, prebake decision, and self-improvement loop live in the **runtime and travel with the repo**, so they are not forfeited by changing host. Switching targets is an `ever.yml` diff (reviewable, reversible), never a rewrite of data/protocol/kit. |
| 11 | Stable, crawlable URLs | **PASS** | NFR-006: every target MUST preserve addressable, shareable, crawlable URLs and indexable HTML projection; no target may degrade the URL contract. The URL space is a runtime concern that packaging cannot break. |
| 12 | TypeScript first; one spec across languages | **PASS** | Authoring/build on the single TypeScript runtime; Bun/Deno are **runtimes the same TS artifact ships to**, not language forks. Cross-language runtimes (Python/Rust) are explicitly out of scope (spec "Out of Scope"; §15.3 "portable along two axes" deferred to Part IV). |

**Violations / gates:** none. No principle is violated — this feature is a direct expression of Principles 8, 9, and 4. The three genuine open items (below) are doc gaps routed to Governance as `[NEEDS CLARIFICATION]`, not constitutional conflicts.

## Project Structure

Real paths this feature creates in the `ever` monorepo (per §65.3 Listing 15 / §72.6). The
**contract** lives in the core; the three host choices are separate plugins; Bun/Deno are
presets selected by one of the existing plugins, **not** new packages.

```
packages/
  core/                                   # @ever-zero/core — the typed DeployTarget socket (no vendor dep)
    src/
      providers/
        deploy-target.ts                  # DeployTarget interface + TierMapping + DeployContext/Result types
      index.ts                            # re-exports the DeployTarget provider ref (DeployTargetRef token)

  plugins/
    deploy-node/                          # @ever-zero/deploy-node (1P) — standalone h3 server; disk/Redis cache (§72.6)
      package.json                        #   declares ever manifest: provides DeployTargetRef; needs (fs, optional redis host)
      src/
        index.ts                          # definePlugin: provides DeployTargetRef + taps `deploy` hook
        target.ts                         # maps build-output → Nitro node-server preset; standalone long-running server
        cache.ts                          # wires CacheProvider driver: disk (FS) / Redis (unstorage)
        presets/
          node.ts                         # Nitro `node-server` preset config
          bun.ts                          # Nitro `bun` PRESET (FR-007 — reached here, not a separate package)
          deno.ts                         # Nitro `deno-server` / `deno-deploy` PRESETS (FR-007)
      test/
        target.test.ts
        presets.test.ts                   # asserts bun/deno reachable without a deploy-bun/deploy-deno pkg

    deploy-vercel/                        # @ever-zero/deploy-vercel (1P) — Build Output API + Fluid Compute + ISR (§15.3 b)
      package.json                        #   needs: vercel API host + token (by name); fs
      src/
        index.ts
        target.ts                         # emits Build Output API bundle; request pipeline on Fluid Compute
        build-output.ts                   # writes .vercel/output/* (config.json, static/, functions/) — Ref 23
        tiers.ts                          # Tier-0 → static output; Tier-1 → ISR / data cache
        analytics.ts                      # optional ingest of Vercel analytics → in-repo traffic summary (FR-011)
        guard.ts                          # rejects the Nitro `bun` preset on Vercel (L.5 / NFR-008)
      test/
        build-output.test.ts
        tiers.test.ts
        guard.test.ts                     # bun-preset-on-vercel is a hard error

    deploy-cloudflare/                    # @ever-zero/deploy-cloudflare (1P) — Workers + Static Assets + KV (§15.3 c)
      package.json                        #   needs: CF API host + API token + (optional) Zone-Analytics token (by name)
      src/
        index.ts
        target.ts                         # packages app as a Worker (OpenNext/Workers approach — Ref 22)
        tiers.ts                          # Tier-0 → Static Assets; Tier-1 + semantic cache → Workers KV
        cache-kv.ts                        # unstorage CF-KV driver wiring
        zone-analytics.ts                 # optional zone-analytics ingest at deploy → in-repo traffic summary (§8.1)
        wasm-fallback.ts                  # selects WASM build of any NAPI dep for the Workers runtime (L.5 / NFR-008)
      test/
        tiers.test.ts
        zone-analytics.test.ts            # *.workers.dev → no zone analytics; falls back to in-repo log
        wasm-fallback.test.ts

  runtime/                                # @ever-zero/runtime — (existing) owns the prebaker + traffic summary
    src/
      deploy/
        artifact.ts                       # the build artifact contract (prebaked Tier-0 head + runtime) consumed by targets
        traffic-normalize.ts              # normalises any host analytics into the one in-repo summary shape (FR-011)
        # NOTE: prebake/traffic ownership stays in the runtime; targets only READ the artifact (§8.1, §N.2)

docs/specs/010-deploy-targets/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    deploy-target.ts                      # the DeployTarget TS interface (the core socket) + TierMapping
    deploy-target.config.schema.json      # the ever.yml `deploy:` selection block, as JSON Schema (Standard-Schema-able)
    deploy-cli-surface.md                 # the `0 deploy` / `/deploy` verb surface this feature touches (ship only)
```

> **As-shipped alignment (drift corrected; the tree above is the original design intent).**
> The structure below is what actually exists in the `ever` monorepo today. The design intent
> (core-owned socket + `test/` subtrees) is preserved above as the M0/M3 target; this block records
> the present reality so the plan stays accurate. No design intent was deleted.
>
> ```
> packages/
>   plugin/                                 # @ever-zero/plugin — hosts the vendor-free socket TODAY (TODO(M0): migrate to core)
>     src/
>       tokens.ts                           # export const DeployTargetRef = defineToken<DeployTarget>('ever.deploy')
>       capabilities.ts                     # structural placeholder: interface DeployTarget { deploy?(artifact, opts) }
>       types.ts                            # DeployCtx (the sequential `deploy` lifecycle ctx)
>   plugins/
>     deploy-node/      src/{index,target,cache,guard,deploy-target}.ts + presets/{node,bun,deno}.ts + *.test.ts
>     deploy-vercel/    src/{index,target,build-output,tiers,analytics,guard,contract}.ts + *.test.ts
>     deploy-cloudflare/src/{index,target,tiers,cache-kv,zone-analytics,wasm-fallback,contract}.ts + *.test.ts
>   runtime/                                # @ever-zero/runtime — traffic seam that EXISTS today
>     src/traffic/{record,rollup}.ts        # (NOTE: no src/deploy/ dir as shipped; BuildArtifact lives in plugin contracts)
>     src/watch/decision.ts                 # shared watch decision (feature 031-remote-watch-deploy)
> ```
> - The rich `DeployTarget` contract is **mirrored per plugin** (`deploy-node/src/deploy-target.ts`,
>   `deploy-vercel/src/contract.ts` as `DeployTargetContract`, `deploy-cloudflare/src/contract.ts` as
>   `DeployTarget`) and adapted onto the loose token via a `toSocket(...)` adapter in each `index.ts`
>   (`TODO(M0/M3)`). Tests are **co-located** in `src/*.test.ts`, not a `test/` subdir.
> - Each plugin depends on `nitropack ^2.x` (NOT v3 yet) + `@ever-zero/core`/`@ever-zero/plugin`/`@ever-zero/runtime`
>   (and `@ever-zero/kernel`/`unstorage` for cloudflare). The cloudflare Nitro preset constant is
>   `cloudflare-module`. The `watch-*` files in these packages belong to feature **031**, not 010.

Notes:
- The **interface** is core-owned and vendor-free; each host's code is a `packages/plugins/deploy-*` plugin (NFR-007, §65.3). This is the literal "core owns interfaces, plugins own choices" of Principle 8. **(As shipped, the vendor-free socket is hosted in `@ever-zero/plugin`, not `@ever-zero/core`, with a tracked `TODO(M0)` to migrate — see the as-shipped block above and spec FR-016/FR-019/NFR-009.)**
- **Bun/Deno create no package** — they are Nitro presets surfaced *inside* `deploy-node` (the standalone-runtime plugin) and selected by a runtime token in `ever.yml` (FR-007, §72.6 "Nitro presets (not separate pkgs, §65.3)"). [NEEDS CLARIFICATION below: whether the Bun/Deno preset is keyed under `deploy-node` or surfaced as a standalone `runtime:` field — the doc says "preset, not package" but not which plugin owns the preset switch.]
- The **prebaker and traffic summary stay in `packages/runtime`** (§8.1, §N.2); deploy targets only *read* the produced artifact and *optionally feed* normalised host analytics back into the one summary. A target never owns the prebake decision (FR-010).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §15.3 / §37 / §72.6 / §8.1 / §N.2 / Appendix L):

1. **DeployTarget = a Nitro v3 preset, not a bespoke packager** — adopt Nitro presets so "deploy anywhere is inherited, not rebuilt" (§37). Decision: the `DeployTarget` interface wraps/selects a Nitro preset + a CacheProvider driver + a tier mapping. Alternatives: hand-rolled per-host bundler; Hono on raw runtimes (Appendix L.1 alternative).
2. **Tier-0 / Tier-1 → host primitive mapping** — the per-target table: Tier-0 → Vercel static output / CF Static Assets / Node static dir; Tier-1 + semantic → ISR-or-data-cache / Workers KV / Redis-or-disk (§37 Table 19, §15.3, §N.2). Decision: a declarative `TierMapping` each target supplies.
3. **Bun/Deno as presets, not packages** — confirm they ship via stock Nitro `bun` / `deno-server` / `deno-deploy` presets with no dedicated package; the dev/build stays on Node (§43, L.5, §72.6). Decision: a `runtime` preset selector inside the standalone-runtime plugin.
4. **Cache driver selection is orthogonal** — the DeployTarget *picks* the unstorage driver per deploy but never owns cache semantics; the two-layer exact+semantic cache stays portable (§72.6, §10). Decision: target declares a preferred driver; CacheProvider remains the authority.
5. **Traffic-signal ownership stays in the runtime** — the in-repo committed summary is the default source on every target; host analytics (Vercel / CF zone analytics) are an *optional enrichment* normalised into the same summary at deploy (§8.1, §15.3 c). Decision: a `TrafficIngest` adapter the target may provide; the runtime owns the prebake decision.
6. **Vercel Build Output API shape** — what `.vercel/output/` the target must emit (config + static + functions), how prebaked Tier-0 becomes static output and the pipeline runs on Fluid Compute, Tier-1 → ISR/data cache (§15.3 b, Ref 23). Decision: a build-output writer module.
7. **Cloudflare Workers + Static Assets + KV** — the OpenNext/Workers packaging; Tier-0 from Static Assets, Tier-1/semantic in Workers KV; the WASM fallback for any NAPI dep on Workers (§15.3 c, §37, Refs 11/22, L.5). Decision: a Worker packager + KV-driver wiring + WASM-fallback selector.
8. **Incompatibility guards** — never use Nitro's `bun` preset on Vercel (use Vercel's own path); never require a NAPI binary on a Workers target without a WASM fallback (L.5). Decision: explicit deploy-time guards that fail with a clear error, not silently.
9. **Determinism across hosts** — how the cross-target harness pins a golden snapshot for a fixed `(intent, data-version, seed)` and asserts byte-identical projection on ≥ 2 targets (Constitution Principle 3; FR-009). Decision: reuse the runtime's golden-snapshot mechanism, parameterised by target.
10. **Deploy lifecycle wiring** — the `deploy` hook (sequential) is invoked identically by `0 deploy` and the Ink console `/deploy`; the resolved target ships the artifact; no DB access (§31 Listing 14, §N.2, FR-012/FR-013). Decision: one shared deploy entrypoint both surfaces call.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §15.3 / §37 / §72.6 / §8.1 as TS-ish interfaces:
  `DeployTarget` (the provider), `DeployTargetRef` (token), `TierMapping`,
  `DeployContext` / `DeployResult`, `BuildArtifact`, `DeployPreset` (Bun/Deno runtime
  selector), `CacheDriverChoice`, `TrafficSummary` (read-only to the target) +
  `TrafficIngestAdapter`, `HostResourceNeeds` (least-privilege `needs`), plus validation
  rules (exactly-one-wins, secrets-by-name, no-DB-at-build, bun-preset-not-on-vercel,
  WASM-fallback-required-on-Workers).
- **`contracts/`**:
  - `deploy-target.ts` — the typed `DeployTarget` core interface + `TierMapping` +
    `DeployContext`/`DeployResult` (the socket every `deploy-*` plugin implements).
  - `deploy-target.config.schema.json` — JSON Schema for the `ever.yml` `deploy:` selection
    block (the `DeployTargetRef` token, the optional `runtime:` preset, the cache driver,
    and named-secret references), readable without execution and Standard-Schema-able.
  - `deploy-cli-surface.md` — the `0 deploy` / `/deploy` verb surface this feature touches
    (ship-the-artifact only; promote/rollback/etc. explicitly excluded per Out of Scope).
- **`quickstart.md`** — how a developer exercises the feature once built: build a site on
  Node; deploy unconfigured and see the friendly "no target; available: node/vercel/cloudflare"
  message; select `node` and run a standalone server; switch to `vercel` and inspect the
  Build Output bundle (static Tier-0 + Fluid Compute + ISR); switch to `cloudflare` and see a
  Worker with Static Assets + KV; flip `runtime: bun` and confirm no `deploy-bun` package is
  installed; run the cross-target determinism check; verify a `*.workers.dev` deploy still
  prebakes from the in-repo log; confirm a `bun`-preset-on-Vercel attempt fails loudly.

## Complexity & Risks

- **Determinism across heterogeneous caches is the load-bearing claim.** FR-009/NFR-002 require byte-identical projection for a fixed `(intent, data-version, seed)` whether Tier-1 is ISR, Workers KV, Redis, or disk. The risk is a host primitive (ISR revalidation, KV eventual consistency) leaking into output content. Mitigation: the cross-target golden-snapshot harness must compare **content**, treating store/serve mechanics as out-of-band; any divergence is a target bug, not an accepted difference.
- **Nitro v3 is in beta (mid-2026).** Appendix L.5: "expect churn until 3.0 GA … an accepted, scoped risk." Preset internals (Bun/Deno/Vercel/CF) may shift. Mitigation: wrap preset selection behind the `DeployTarget` interface so churn is absorbed in the three plugins, not in core or callers.
- **Native-binary on Workers.** Any NAPI dep that reaches the Workers runtime (the doc names `oxc-transform`, though the transformer normally runs at build on Node) MUST have a WASM fallback or the deploy fails. Mitigation: a `wasm-fallback` selector in `deploy-cloudflare` and a guard that refuses to package a NAPI-only dep for Workers (L.5, NFR-008).
- **Three genuine doc gaps (routed to Governance as `[NEEDS CLARIFICATION]`):**
  - *Per-environment target selection semantics* — the doc says "one deploy target per environment" (§32, §72.6) but never specifies how `ever.yml` expresses an environment-specific target or resolves an ambiguous/unknown token. The selection MUST resolve deterministically to one target and surface a clear error on an unknown token (spec Edge Case "More than one target configured").
  - *ever.co managed + Docker/k8s scope* — Table 19/§72.6 list them, but §65.3 frames only node/vercel/cloudflare as the three MVP first-party packages. This plan treats ever.co and `deploy-docker` as **out of MVP scope** (later, same seam), per §65.3 "extra deploy-NAME … install later"; confirmation requested.
  - *Host-analytics ingest contract* — §8.1/§15.3 c say a target may ingest CF zone analytics "normalised into the same in-repo summary," but the exact split (what the target exposes vs. what the runtime owns) is unspecified. This plan keeps prebake ownership in the runtime and gives the target only a `TrafficIngestAdapter`; the precise normalisation contract is open.
- **Bun/Deno preset ownership** — "preset, not package" is clear (FR-007), but which plugin/field surfaces the Bun/Deno switch (under `deploy-node` vs a top-level `runtime:` key) is not stated in the doc. Flagged as a `[NEEDS CLARIFICATION]`; the plan's default is a `runtime:` preset selector inside the standalone-runtime plugin.

## Progress

> Status reflects the as-shipped code reviewed during the docs-alignment pass. "M0/M3" marks the
> remaining migration (rich contract → `@ever-zero/core`) and the genuinely-deferred publish/upload steps.

- [x] Spec read; every FR/NFR/Edge-case traced to a design-doc anchor or constitution principle
- [x] Phase 0 research complete (`research.md`) — 10 decisions with rationale + alternatives, each cited
- [x] Constitution Check passed (no unjustified violations; Principles 8, 9, 4, 3 explicitly honored)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `DeployTarget` token + vendor-free socket exists with **zero** vendor dependency (NFR-007 verified) — **hosted in `@ever-zero/plugin` today, not `@ever-zero/core`; `TODO(M0)` to migrate** (FR-016, FR-019, NFR-009)
- [x] Three first-party plugins scaffolded under `packages/plugins/deploy-{node,vercel,cloudflare}` (FR-003)
- [x] Bun/Deno proven reachable as **presets** with no `deploy-bun`/`deploy-deno` package (FR-007) — `deploy-node/src/presets/{bun,deno}.ts`
- [x] Tier-0/Tier-1 → host-primitive mapping specified per target (Vercel/CF/Node) (FR-004/005/006) — `tiers.ts` / `presets/node.ts`
- [x] Build reads only committed data + traffic; no production-DB access at deploy (FR-013, Principle 4) — `builtFromRepoOnly` guard in every target
- [x] Incompatibility guards enforced: bun-preset-not-on-Vercel; WASM-fallback-required-on-Workers (NFR-008) — `guard.ts` / `wasm-fallback.ts`
- [x] Traffic-signal ownership stays in the runtime; `*.workers.dev` falls back to the in-repo log (FR-010/FR-011, edge case) — `zone-analytics.ts` `isWorkersDevDomain` graceful fallback (FR-021, NFR-010)
- [x] Least-privilege `needs` + secrets-by-name (Vercel/CF tokens) declared per plugin (FR-014/NFR-005) — exported `VERCEL_NEEDS`/`CLOUDFLARE_NEEDS`/node `needs` (FR-020)
- [x] Each plugin is `definePlugin({ apply: "deploy", provides:[DeployTargetRef], hooks:{ deploy } })` (FR-017)
- [x] Single shared deploy entrypoint both surfaces call: `runDeploy` / `deploy` CommandPoint (FR-012, FR-018)
- [~] Cross-target determinism harness asserts identical projection for fixed `(intent, data-version, seed)` (FR-009/NFR-002) — determinism *invariants* (unique static paths, `builtFromRepoOnly`) enforced in `build-output.ts`/`target.ts`; the standalone parameterised golden-snapshot harness across ≥2 targets is **not yet a single test** (see tasks T025, research "Known gaps / follow-ups")
- [x] Four `[NEEDS CLARIFICATION]` items recorded at decision sites (research "Open clarifications") — still open for Governance
- [ ] **M0/M3:** rich `DeployTarget` contract migrates into `@ever-zero/core`; the per-plugin `contract.ts`/`deploy-target.ts` mirrors + `toSocket(...)` adapters collapse (FR-019)
- [ ] **M3:** real publish/upload wired (`vc deploy --prebuilt`, `wrangler`/Nitro CF publish, live process supervision) — today the Build Output tree / Worker package are emitted and a deterministic URL is returned
- [ ] **Follow-up:** mirror least-privilege `needs` into an `ever` manifest field in each `deploy-*/package.json` (parity with `git-*` plugins); bump `nitropack` to v3 (research "Known gaps / follow-ups")
```
