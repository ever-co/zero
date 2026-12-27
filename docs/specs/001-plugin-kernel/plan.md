# Implementation Plan: Plugin kernel & typed capability registry

**Spec**: ./spec.md · **Repo**: ever

> Scope: the small fixed core (`packages/kernel`) plus the plugin-authoring base surface
> (`packages/plugin`) that every Ever Zero extension builds on. Concrete vendor plugins
> (`packages/plugins/*`) and the request/render runtime (`packages/runtime`) are out of
> scope and are separate features. The kernel is one of exactly three fixed substrate parts
> (Constitution Principle 8). Everything traces to the design doc (§30–§33, §43/§65.3,
> §44/M0, §73/§73.1/§73.2, §75.3, Appendix L.1); nothing is invented.

## Technical Context

| Concern | Choice | WHY (Appendix L.1 / design doc) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34: latest LTS, above Vite 8's floor; one ecosystem for Agent + web + CLI (§43). Constitution Principle 12: the MVP ships a single complete TypeScript runtime; Python/Rust deferred and MUST NOT fork the contract. |
| Lifecycle bus | **UnJS `hookable`** (typed async hooks) | Appendix L.1 Table 34 ("UnJS hookable + typed registry"): already powers Nitro; a typed hook map gives Ever Zero a coherent kernel. §31: "after UnJS hookable / webpack tapable". Alternative beaten: tapable / custom bus. Ref §43 footnote 8. |
| Typed registry | **Typed token registry — Backstage-style service-refs + extension-points, awilix-style lifetimes** | §31: "after Backstage's service-refs + extension-points, with awilix-style lifetimes". §43 Table 21: "tapable; awilix lifetimes; Backstage-style refs". Capabilities referenced by typed tokens, not strings. Refs §43 footnotes 11 (Backstage), 12 (awilix). |
| Config resolution | **Deep-merge waterfall (Vite config-hook style)**; selection by token | §31: "Config by deep-merge waterfall (after Vite's config hook)". Plugins contribute partial config; kernel merges; `ever.yml` (and the model) select providers by token. |
| Ordering / applicability | **Vite-style `enforce: pre\|post` + `apply: dev\|build\|deploy`** | §31: "Ordering uses Vite's `enforce: pre\|post` and `apply: dev\|build\|deploy`". §73 SDK Listing. |
| Schema (manifest options) | **Standard Schema (Zod default)** | Appendix L.1 / §73.2: manifest carries a `configSchema` that is a "Standard-Schema of its options". Constitution baseline: Standard Schema (Zod). The kernel validates manifests/options against Standard Schema; it does **not** itself depend on a render-grammar. |
| Config format (selection) | **`ever.yml` (declarative YAML)** | Appendix L.1 Table 34: declarative, non-executable, diff-friendly, Agent-editable — never `ever.config.ts` (rejected: executable). Constitution Principle 1. The kernel **reads** `ever.yml` to select tokens; the full schema is owned elsewhere (out of scope). |
| Discovery / install | **npm/oclif package model** — `@ever-zero/plugin-NAME` or `ever-plugin-NAME` with an `ever` manifest in `package.json` | §31: "the npm/oclif model that Astro, Vite, and the Salesforce CLI already proved". `0 add <name>` installs at runtime; manifest is read before install. The CLI verb itself is out of scope (apps/cli). |
| Storage | **None of its own.** Manifests are read from package `package.json`; selection is read from `ever.yml`. Secrets are referenced by name and resolved through a **secrets provider** (not implemented here — an integration point). | §33 / §73.2: secrets by name (`GITHUB_TOKEN`), never stored in `ever.yml`. Constitution Principle 9. The kernel persists nothing; it resolves once at boot and holds typed tokens in memory. |
| Testing | **Vitest** (unit + contract tests over the kernel/registry/lifecycle); golden fixtures for the load→config→resolve→register order | Vite-native test runner consistent with the Vite 8 substrate (Appendix L.1). The "seams are real and typed" claim of M0 (§44) is what these tests must prove. [NEEDS CLARIFICATION: the design doc names no specific unit-test runner; Vitest is chosen for substrate consistency, not from the doc.] |
| Target / runtime profile | **Authoring on Node 24; the resolved output runs anywhere Nitro deploys** (Node/Bun/Deno/edge). The kernel itself is runtime-agnostic and pure-JS (no native binary). | §43: "every Ever Zero dependency … is runtime-agnostic"; "the dev server and build run best on Node 24". The kernel has no native binary (Oxc is the only one, and it lives in the Transformer provider, not the kernel). |
| Performance & constraints | Provider resolution happens **once at boot**; the request path MUST NOT re-resolve. The runtime holds resolved typed tokens, not vendor names. | §75.3: "The kernel resolves providers once; the runtime never re-decides … the branching already happened, once, at boot." §43/§67 (commercial): "the kernel resolves providers once at startup, not per request". NFR-002/NFR-007. |

**Key dependencies (direct, with WHY):**

- `hookable` (UnJS) — the typed async lifecycle bus the kernel drives (§31, Appendix L.1). **As-built:** `@ever-zero/kernel` depends on `hookable@^5`.
- A typed-token registry built **in-house** over Backstage-style ref + extension-point patterns with awilix-style lifetimes (`singleton` | `scoped`). The doc cites awilix/Backstage as the *pattern source*, not necessarily a runtime dep; the typed-token shape and scoped-clobber detection are Ever Zero-owned. (§31, §33.) **As-built:** no awilix/Backstage runtime dependency is taken — the lifetime + scoped-clobber logic is hand-rolled (`registry/lifetime.ts`, `registry/scope.ts`).
- `@ever-zero/core` (workspace) — the two contracts (Agent + render runtime) + data-repo conventions are imported as **types** so the kernel can reference the provider sockets; the kernel carries **no vendor dependency** (§43 Listing 15: "The core carries no vendor dependency"). [The exact import direction kernel↔core is a Phase-0 decision — see research.md.] **As-built:** both `@ever-zero/kernel` and `@ever-zero/plugin` depend on `@ever-zero/core` (workspace) for the `AgentProvider` + `StandardSchema` types only (D8 resolved: plugin/kernel import core *types*, no vendor edge).
- A Standard-Schema validator (Zod default) — to validate a plugin's `configSchema` and merged options. (§73.2.) **As-built:** the kernel/plugin depend on the vendor-neutral `@standard-schema/spec@^1` interface (not Zod directly); any compliant validator (Zod/Valibot/ArkType) works. `validateOptions`/`isStandardSchema` are implemented; the on-disk `loadConfigSchema` adapter is a deferred host seam (FR-036).

The kernel deliberately does **not** depend on: any Git host, any model/Agent SDK, any render engine, any deploy target, or `ever.yml`'s full schema. Those are providers/contributions or live in other packages.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | Selection lives in declarative `ever.yml` (non-executable YAML); the kernel reads it, never an `ever.config.ts`. Plugin *code* is a package, never committed to a data repo; manifests are data. NFR-006. |
| 2 | Agent is the request handler | **NA** | The kernel resolves and hands typed tokens to the runtime; it is not on the request path. The Agent is one resolved provider (`AgentProvider`), selected via `model:resolve`. |
| 3 | Probabilistic planning, deterministic output | **NA** (boundary) | The kernel performs no rendering. FR-018 enforces that anything a plugin renders/runs passes the **same** constrained-decoding/validation/sandbox gate as model output — the kernel never opens a bypass. |
| 4 | Cache-first | **NA** | Caching is a resolved `CacheProvider`, not kernel logic. The kernel only ensures resolution is boot-once so the cache-first request path is never re-decided (FR-010). |
| 5 | No hallucinated facts — grounded | **NA** | Grounding is a runtime concern. The kernel's relevant guarantee: a plugin cannot inject undeclared capability or bypass the trust boundary (FR-014, FR-018). |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | NFR-004 / FR-018: third-party plugins are "useful but not trusted by default"; whatever a plugin renders/runs is held to the same sandbox/CSP/policy gate as generated code. The kernel introduces **no** iframe and no isolation escape. (§33.) |
| 7 | One source, every audience | **NA** | A bi-modal projection concern; protocols (REST/GraphQL/MCP) are *contributions* the kernel accumulates, never special-cased. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The kernel **is** one of the three fixed parts (Vite, Nitro/h3, kernel). Every other capability sits behind a typed token resolved through the kernel. No vendor is baked into the kernel (CON-001, NFR-001). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | FR-013: runtime install by name, no rebuild, not in the build graph. FR-014/FR-015: least-privilege `needs`, secrets by name via a secrets provider. NFR-002/NFR-003. |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | Out of scope (`packages/runtime`). The kernel only guarantees selection lands as a reviewable `ever.yml` diff (FR-008, acceptance #11), which the improvement loop later builds on. |
| 11 | Stable, crawlable URLs | **NA** | A routing/projection concern. Protocol/route contributions accumulate through the kernel but URL stability is enforced downstream. |
| 12 | TypeScript first; one spec across languages | **PASS** | NFR-005: kernel + plugin surface ship as part of the single TypeScript runtime; the typed token/lifecycle contract is authoritative and MUST NOT be forked by later Python/Rust runtimes. |

**Violations / gates:** none. No principle is violated. The two genuine open items are clarifications (failure-on-unresolved-token; duplicate-contribution-key handling), not constitutional conflicts — see Complexity & Risks.

## Project Structure

Real paths this feature creates in the `ever` monorepo (per §43/§65.3 Listing 15). The kernel and the plugin SDK are two distinct workspace packages.

```
packages/
  kernel/                         # @ever-zero/kernel — the small fixed core (§31)
    package.json
    src/
      index.ts                    # public kernel API (createKernel / loadPlugins / resolve)
      kernel.ts                   # orchestrates the typed lifecycle, once at boot
      lifecycle/
        bus.ts                    # hookable-backed typed lifecycle bus
        phases.ts                 # named phases + their declared kinds
        kinds.ts                  # waterfall | first-bail | sequential | parallel runners
      registry/
        registry.ts               # typed capability registry (resolve providers / accumulate contributions)
        token.ts                  # ProviderRef<T> / ExtensionPoint<T> typed-token machinery
        scope.ts                  # scoped/namespaced registration + clobber detection
        lifetime.ts               # singleton | scoped (awilix-style)
      config/
        waterfall.ts              # deep-merge config waterfall (Vite config-hook style)
        select.ts                 # token selection from ever.yml (reads selection, not the full schema)
      discovery/
        discover.ts               # find @ever-zero/plugin-NAME | ever-plugin-NAME | @ever-zero/NAME packages (FR-033)
        manifest.ts               # read package.json "ever" manifest WITHOUT executing the plugin
        schema.ts                 # AS-BUILT: Standard-Schema options validation seam (FR-036)
      types.ts                    # AS-BUILT: shared kernel-side type surface (mirrors the contracts)
      grants/
        needs.ts                  # least-privilege grant derived from manifest.needs
        secrets.ts                # secrets-by-name boundary (delegates to a secrets provider)
      safety/
        isolate.ts                # per-plugin failure attribution + containment
        ordering.ts               # enforce pre|post vs core; apply dev|build|deploy filtering
      errors.ts                   # KernelError taxonomy (redeclaration, unresolved, undeclared-access)
    test/
      lifecycle.test.ts
      registry.test.ts
      discovery.test.ts
      grants.test.ts
      isolation.test.ts

  plugin/                         # @ever-zero/plugin — the authoring base surface (§73)
    package.json
    src/
      index.ts                    # re-exports definePlugin + all tokens/points
      define-plugin.ts            # definePlugin: typed identity helper (no lifecycle work; one name guard, FR-024)
      types.ts                    # EverPlugin shape (Listing 14): provides / register / hooks / enforce / apply
      tokens.ts                   # defineToken factory + ProviderRef tokens (…Ref suffix, real ids, FR-022/023):
                                  #   GitProviderRef(ever.git), AgentProviderRef(ever.agent), TransformerRef,
                                  #   RenderEngineRef, CacheProviderRef, AuthProviderRef, DeployTargetRef, DataSourceRef
      points.ts                   # definePoint factory + ExtensionPoint tokens: ProtocolPoint, RenderKitPoint,
                                  #   MiddlewarePoint, ObservabilityPoint, CommandPoint, SkillPoint, ToolPoint (FR-037)
      registrar.ts                # the Registrar type passed to register(reg)
      manifest.ts                 # EverManifest type (provides / contributes / needs / configSchema)
      capabilities.ts             # AS-BUILT: capability + ambient ctx interfaces (placeholders → @ever-zero/core)
      schema.ts                   # AS-BUILT: re-exports StandardSchema type from @ever-zero/core (FR-036)
      agentic.ts                  # AS-BUILT: Skills/Memory/Tools types + defineSkill/defineTool (027, FR-037)
      placement.ts                # AS-BUILT: execution-placement policy shapes + helpers (026, FR-038)
    test/
      define-plugin.test.ts
      tokens.test-d.ts            # AS-BUILT: positive/negative typed-token fixtures (FR-002)
      validation.test.ts  agentic-points.test.ts  placement-policy.test.ts  kernel-behavior.test.ts

docs/specs/001-plugin-kernel/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    plugin-surface.ts             # the EverPlugin TS contract (Listing 14, typed)
    manifest.schema.json          # the package.json "ever" manifest, as JSON Schema
    kernel-api.ts                 # the @ever-zero/kernel public surface (createKernel/loadPlugins/resolve)
```

Notes:
- `@ever-zero/plugin` exposes the tokens/points and `definePlugin`; `@ever-zero/kernel` *loads* plugins and owns the registry/lifecycle. The doc draws this split explicitly (§73: "authors against `@ever-zero/plugin` … loaded by `@ever-zero/kernel`").
- The token/point **definitions** are import-only from `@ever-zero/plugin` so referencing a non-existent token is a compile error (FR-002, FR-020). The *interfaces* those tokens point at are owned by `@ever-zero/core` (out of scope) — `@ever-zero/plugin` re-exports the typed refs.

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §31/§33/§43/Appendix L.1):

1. **Lifecycle bus** — adopt UnJS `hookable` and wrap it in a typed phase map vs. build a custom bus. (Decision: hookable, per Appendix L.1.)
2. **Token-typing mechanism** — how `ProviderRef<T>` / `ExtensionPoint<T>` carry a phantom type so `reg.get(token)` is type-checked and string misses are compile errors. (Backstage-style refs.)
3. **Registry lifetimes** — `singleton` vs `scoped` semantics (awilix-style) and how a `scoped` provider is instantiated.
4. **Provider resolution = first/bail; contribution = accumulate** — how the registry maps a selected token to a single `:resolve` winner and accumulates contributions per point, including scoped clobber detection (redeclaration = error).
5. **Config waterfall + selection split** — deep-merge order (`enforce` pre/core/post) and the boundary between the kernel reading the *selection* keys of `ever.yml` vs the full config schema (owned elsewhere).
6. **Manifest-without-execution** — read `package.json` `ever` field + `configSchema` statically so the model can reason pre-install; how `needs` becomes a least-privilege grant.
7. **Failure isolation model** — Backstage-style attribution: contain a throwing plugin to its own capability without crashing the runtime; what "degraded capability" means at the registry level.
8. **kernel ↔ core dependency direction** — does the kernel import core's interface types, or vice versa, to keep the core vendor-free.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §31/§32/§73.2 as TS-ish interfaces: `EverPlugin`, `EverManifest`, `ProviderRef<T>`, `ExtensionPoint<T>`, `Registrar`, `LifecyclePhase` + `HookKind`, `ResourceGrant (needs)`, `DeclarativeSelection`, plus validation rules (redeclaration error, least-privilege, secrets-by-name).
- **`contracts/`**:
  - `plugin-surface.ts` — the typed `EverPlugin` contract (Listing 14) + `definePlugin` signature.
  - `manifest.schema.json` — JSON Schema for the `package.json` `ever` manifest (provides / contributes / needs / configSchema), readable without execution.
  - `kernel-api.ts` — the `@ever-zero/kernel` public surface (`createKernel`, `loadPlugins`, `resolve`, the lifecycle driver), demonstrating boot-once resolution.
- **`quickstart.md`** — how a developer exercises the feature once built: scaffold a one-file plugin with `definePlugin` (all three shapes), drop it in, run discovery, watch the lifecycle order (load→config→resolve→register→…), assert one provider wins / all contributions run, and verify clobber/least-privilege/isolation behavior.

## Complexity & Risks

- **Type-level token identity is load-bearing.** FR-002/FR-020 demand that a mistyped/non-existent token is a *compile* error, not a runtime miss. The phantom-type encoding of `ProviderRef<T>`/`ExtensionPoint<T>` is the riskiest piece; a weak encoding silently degrades to string-keyed lookups. Mitigation: contract tests that must fail to type-check on a bad token (negative `tsc` fixtures).
- **Failure isolation without a process boundary.** §33 wants Backstage-style attribution and containment "does not crash the renderer," but the kernel runs plugins in-process. A throwing or runaway plugin in a `sequential` phase (build/deploy) is contained per-plugin, but true resource isolation (CPU/memory) is **not** in scope here — it is covered by the §9/Appendix F sandbox for *rendered/executed* output (FR-018). Risk: confusing "lifecycle-phase isolation" with "execution sandbox." The plan keeps them distinct.
- **Two clarifications (genuine doc gaps) — now with shipped decisions:**
  - *Unresolved selected token* — selected in `ever.yml` but no plugin provides it: hard boot failure vs degraded capability is unspecified (§31 does not say). **Shipped:** the kernel throws `PROVIDER_UNRESOLVED`, a structural code re-thrown by default so boot fails fast (FR-008, FR-031). Governance to ratify.
  - *Duplicate contribution keys within one point* — the doc says contributions accumulate and all run, but does not address two contributions claiming the same key (e.g. `/graphql` path twice). **Shipped:** accumulate all, no keyed-collision detection; the point owner resolves conflicts (TODO at `registry.ts`). Governance to ratify.
- **kernel↔core import direction** — getting this wrong reintroduces a vendor edge into the core. Resolved in Phase 0; flagged as a design risk because it constrains every later provider package.
- **Lifecycle phase list precision** — the named phases are taken verbatim from §73.1 (load → config → resolve → register → render:setup/server:setup → build → deploy → observe). **As-built** the shipped `PHASES` table adds a kernel-internal `select` phase between `config` and `resolve` (load → config → **select** → resolve → …) and tags `register` with kind `parallel` (accumulate). Whether an explicit teardown/unload phase exists for `0 remove <name>` is not in the grounding read — `[NEEDS CLARIFICATION]`, left out of MVP.

## Progress

- [x] Spec read; all FR/NFR/CON traced to design-doc sections or constitution principles
- [x] Phase 0 research complete (`research.md`) — 8 decisions (+ D9 as-built) recorded with rationale + alternatives
- [x] Constitution Check passed (no unjustified violations; Principles 8 & 9 explicitly honored)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `ProviderRef`/`ExtensionPoint` typed-token encoding validated by negative `tsc` fixtures (`packages/plugin/test/tokens.test-d.ts`)
- [x] Boot-once resolution proven (no per-request re-resolution path exists; `resolve` returns the cached singleton)
- [x] Least-privilege grant + secrets-by-name boundary contracted + enforced at the call site (no secret read from `ever.yml`)
- [x] Redeclaration-in-scope reported as an error; failure isolation attributes the throwing plugin + records `degraded`
- [~] Two `[NEEDS CLARIFICATION]` items have shipped pragmatic decisions (PROVIDER_UNRESOLVED hard-fail; accumulate-all); ratification still routed to Governance
- [x] No vendor dependency present in `packages/kernel` or `packages/plugin` (only `hookable`, `@standard-schema/spec`, `@ever-zero/core` types)
- [x] **As-built additive surface (FR-022 … FR-038) documented** across spec/data-model/contracts/quickstart/research
```
