# Implementation Plan: Runtime Provider seam (`AgentRuntimeRef`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: mint the new **core runtime seam** `AgentRuntimeRef` / `RuntimeProviderRef` (the
> token + the vendor-agnostic contract in `@ever-zero/core`, the token re-export for selection in
> `@ever-zero/plugin`, the resolve-once-at-boot path in `@ever-zero/kernel`, and the request-path
> consumption point in `@ever-zero/runtime`), plus the **native Ever Zero runtime** as the always-present
> default implementation whose request-path facet is the existing default `AgentProvider`
> (007). **Delta**: one new token + contract + kernel resolution + native default; `AgentProvider`
> (002/007) is re-framed as the runtime's *request-path facet* and is otherwise UNCHANGED.
> **Integration points**: 001-plugin-kernel (token/selection/lifecycle/`needs`), 002+007
> (`AgentProvider` facet), 003-runtime-lifecycle (where the active runtime supplies the
> request-path facet), 016-policy-gate (output stays `Untrusted` until §58). **Out of scope**:
> the concrete guest-runtime plugins (each a separate feature that PROVIDES this seam, incl.
> the Flue plugin), the materialization engine (`MaterializationProviderRef`, sibling — this
> feature only defines the *hand-off*), `ProjectLayoutRef`, native inbound channels
> (`ChannelProviderRef`), and the `0` runtime verbs / client SDK / compliance engine. Every
> claim traces to the design, or a Constitution
> principle; nothing invented. Genuine gaps are `[NEEDS CLARIFICATION]` (spec CL-1…CL-5).

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pure ESM** | Matches the existing monorepo (`tsconfig.base.json`, NodeNext, `"type":"module"`); the seam is part of the single TS runtime (Principle 12). One spec across languages; no contract fork. |
| Seam location | **`@ever-zero/core` (contract + token), re-export in `@ever-zero/plugin`, resolve in `@ever-zero/kernel`** | Mirrors the established pattern: `AgentProviderRef`/`GroundingProviderRef`/`DecodeBackendRef` live in `@ever-zero/core`; `@ever-zero/plugin` mints/re-exports selection tokens (`ever.agent`, …); `@ever-zero/kernel` resolves providers once at boot. CON-001; Principle 8. |
| Token | **`defineToken<RuntimeProvider>('ever.runtime')`**, canonical name `AgentRuntimeRef` (alias `RuntimeProviderRef`) | Same minting helper as every existing ref (`defineToken<T>(id)`, phantom-typed `ProviderRef<T>`); id namespaced like the others. Naming follows `AgentProviderRef` → `AgentProvider` (spec CL-5). FR-001. |
| Attachment vs. facet | **Runtime attaches at `AgentRuntimeRef`; `AgentProvider` (`generate`/`stream`) is its request-path facet** | a runtime owns lifecycle/sessions/channels/schedules — a per-turn `generate(p,o?)` can't carry that. `AgentProvider` (002/007) is unchanged and obtained *from* the active runtime. FR-002/FR-003. Alternative beaten: AgentProvider-first phasing (explicitly rejected). |
| Default resolution | **Native Ever Zero runtime is the default when no `runtime:` is selected** | OSS-only-default rule + Principle 2: greenfield code-free repos boot with zero runtime wiring, exactly as today. The native runtime's facet IS the current default `AgentProvider`. FR-010; NFR-001/NFR-004. |
| Selection | **`ever.yml` `runtime:` token (+ optional options block), via the declarative-selection waterfall** | The kernel reads only a `DeclarativeSelection { providers, extensions, secrets? }`; the host/CLI parses `ever.yml`. Runtime selection is one more `providers` entry — declarative, never `ever.config.ts`. FR-016; Principle 1/9. |
| Lifecycle | **Resolve once at boot; participate in the kernel phase order** | `phases.ts`: load → config → select → resolve → register → render:setup → server:setup → [boot] → … The runtime resolves at `resolve`; the request path never re-decides (§75.3). FR-009; NFR-008. |
| Capabilities | **Honest, introspectable descriptor (declared facets: request-path always; sessions/channels/schedules optional)** | A runtime must report what it does and does not provide; unsupported ⇒ typed "not provided," never faked (honest-seams rule). FR-013. Exact shape (static manifest vs. queried) is `[NEEDS CLARIFICATION]` CL-1. |
| Secrets | **By name, least privilege, via the secrets provider** | Each runtime plugin declares `needs { net, secrets, fs }`; the kernel grants only those; blank credential ⇒ ABSENT. Mirrors 007's secrets boundary. FR-011; NFR-002; Principle 9. |
| Code-shaped runtimes | **Declare a required-artifacts manifest; HAND OFF to `MaterializationProviderRef` (sibling)** | A runtime authored in code (not facts) must not force code into the data repo (Principle 1, HARD RULE). The seam defines the hand-off + a typed *pending* status; generation is the materialization feature's job. FR-008; CON-002. |
| Output trust | **Runtime output stays `Untrusted<…>` until the §58 gate clears it** | Reuses `@ever-zero/core`'s `Untrusted<T>` brand and 016's gate; the seam adds no trusted path. FR-014; Principle 6. |
| Observability | **Record which runtime is active + lifecycle + the request-path subtree against the structural span sink** | Composes with the pipeline's structural spans; consistent with 007's `SpanSink` approach (no hard `@opentelemetry/api` dep). FR-012. |
| Testing | **Vitest** — contract tests for the seam, a fake guest runtime, the native-default resolution, the honest-capabilities reporting, the missing-runtime fail-loud, and the `Untrusted` invariant; REAL kernel boot (no mocks of the kernel) | Vite-native runner consistent with the substrate; the COMPLETENESS-PROGRAM bar is REAL-tested (not mocks) + e2e. A fake guest runtime exercises swap without depending on any real guest plugin. |
| Storage | **None of its own** | The seam persists nothing; sessions/durable stores are a runtime's concern. NFR-008. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — home of the new `RuntimeProvider` contract + `AgentRuntimeRef` token, alongside the existing `AgentProviderRef`/`GroundingProviderRef`/`DecodeBackendRef` and the `Untrusted<T>` brand the seam reuses. The contract is vendor/runtime-agnostic (NFR-005).
- `@ever-zero/plugin` (workspace) — `definePlugin`, `defineToken`, the `ProviderRegistration`/`PluginContext`/`needs` surface; re-exports the runtime selection token (matching how `ever.agent` et al. are exposed for selection). 001-plugin-kernel.
- `@ever-zero/kernel` (workspace) — the resolve-once-at-boot path + lifecycle phases that bind the active runtime; the declarative-selection waterfall the `runtime:` token rides. The kernel grants least-privilege `needs`. 001-plugin-kernel.
- `@ever-zero/runtime` (workspace) — the consumption point: `route → ground → constrain → project` obtains the request-path facet (an `AgentProvider`) from the active runtime instead of resolving it independently. 003-runtime-lifecycle.

The seam deliberately does **not** depend on: any concrete guest-runtime plugin (NFR-005 — the core never depends on a runtime plugin), the materialization engine (hand-off only), `ProjectLayoutRef`, a native channel implementation, the policy gate's internals (it only requires the `Untrusted` brand), or any cache — those are other features (Out of Scope).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | Runtime selection is a declarative `ever.yml` `runtime:` token + options block — never `ever.config.ts` (FR-016). A code-shaped runtime does NOT force code into the data repo: it declares a required-artifacts manifest and hands off to materialization; any generated code is a build artifact, never a fact (FR-008; HARD RULE). The seam itself is package code, never committed to a data repo. |
| 2 | Agent is the request handler | **PASS** | This seam is *about* keeping the Agent the handler: the runtime owns the lifecycle, and the per-turn handler is its `AgentProvider` request-path facet (FR-002/FR-003). The model/runtime is a swappable field of the application, not the handler. Generation stays at request time; the runtime is decided once at boot, never a build-time codegen step (FR-009). |
| 3 | Probabilistic planning, deterministic output | **PASS (boundary)** | Determinism of the `Output` is recovered at the validate/repair boundary owned by the request-path facet (007) — unchanged here. The runtime seam adds no new generation path of its own; it only routes to a facet that already guarantees a schema-valid `Output`. |
| 4 | Cache-first: inference is the exception | **PASS (boundary)** | The runtime supplies the request-path facet that is invoked ONLY on a cache miss at the synthesis tier (003/012 own the cache); the seam introduces no default-path inference and owns no cache. The native default adds no per-request indirection (NFR-001). |
| 5 | No hallucinated facts — everything grounded | **PASS (boundary)** | Grounding stays a separate contract; the runtime consumes it via the request-path facet (NFR-003 carried by 007). The seam's honest-capabilities rule (FR-013) is the same anti-fabrication spirit: a runtime reports absent capabilities rather than faking them. |
| 6 | Sandboxed execution — no iframes, ever | **PASS (boundary)** | Render output produced through any runtime stays `Untrusted<…>` until the §58 policy gate clears it (FR-014); the seam adds no trusted/bypass path and introduces no iframe. Sandboxing/policy are owned by 016 and consumed, not re-implemented. |
| 7 | One source, every audience | **NA** | Bi-modal lowering (HTML / Markdown / JSON / MCP) is the RenderEngine's job; the runtime seam is audience-agnostic and introduces no projection behavior. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The runtime is a token-selected plugin, not part of the fixed substrate (Vite, Nitro/h3, kernel). The core defines `AgentRuntimeRef` and ships the native default; selecting a different runtime replaces it with no core/plugin edit (FR-004/FR-010; NFR-003). P8 already names "the agent framework" as a swappable interface — this is exactly that seam. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | Runtimes load and resolve through the kernel by token at boot, never build-wired (NFR-003). Each declares least-privilege `needs` (net hosts + named secrets + fs scope); secrets resolved by name, never stored in `ever.yml` (FR-011; NFR-002). |
| 10 | Self-improvement = reviewable, reversible commits | **PASS (boundary)** | Selecting/swapping/configuring a runtime lands as a reviewable, reversible `ever.yml` diff (NFR-007); any committed materialized artifact is a clearly-marked generated artifact (lockfile-like), reversible by revert. The self-improvement loop itself is owned by 013. |
| 11 | Stable, crawlable URLs | **NA** | A routing/projection concern; the runtime seam introduces no URL behavior — generation still sits behind the stable URL space the pipeline owns. |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships in the single TS runtime; the contract is expressed once in `@ever-zero/core` (NFR-006). It MUST NOT take on agent-orchestration scope the framework cannot ground (Principle 12) — the seam is a swap point + lifecycle, not an orchestration engine. |

**Violations / gates:** none. No principle is violated. The five open items (capabilities-descriptor shape, durable-session contract depth, missing-runtime fail-vs-fallback, channels/schedules bridge ownership, token naming) are clarifications, not constitutional conflicts — see Complexity & Risks and the spec's Clarifications block.

## Project Structure

Real paths this feature adds/touches in the `ever` monorepo. The seam is **core** (CON-001): the contract + token in `@ever-zero/core`, the selection re-export in `@ever-zero/plugin`, the resolution in `@ever-zero/kernel`, the consumption in `@ever-zero/runtime`, and the native default registered through the existing default plugin set. The concrete guest-runtime package shown is illustrative scaffolding owned by a *separate* feature (it PROVIDES this seam) — included only to show where it lands.

```
packages/
  core/
    src/
      runtime/
        runtime-provider.ts          # [+] RuntimeProvider contract: boot/attach/teardown, requestFacet(),
                                      #     sessions?, channels?, schedules?, capabilities (FR-001/FR-005/FR-013)
        capabilities.ts              # [+] RuntimeCapabilities descriptor (honest "provides / not provided") (FR-013)
        session.ts                   # [+] Session lifecycle handle types (open/resume/close, durable?) (FR-005)
      tokens.ts                      # [~] mint AgentRuntimeRef = defineToken<RuntimeProvider>('ever.runtime')
                                      #     ALONGSIDE existing AgentProviderRef/Grounding/Decode (additive — FR-015)
      index.ts                       # [~] re-export the runtime contract + token (additive surface)
    test/
      runtime-provider.contract.test.ts  # [+] a value satisfies RuntimeProvider; native default shape (FR-001/FR-010)
      capabilities.test.ts               # [+] honest capabilities: absent ⇒ typed "not provided" (FR-013)

  plugin/
    src/
      tokens.ts                      # [~] re-export the runtime selection token (matches ever.agent et al.) (FR-004/FR-016)
    test/
      runtime-token.test.ts          # [+] selection token resolves; phantom-typed; additive to existing tokens

  kernel/
    src/
      lifecycle/
        resolve-runtime.ts           # [+] resolve the AgentRuntimeRef ONCE at boot; native default when unset;
                                      #     fail loud on a selected-but-missing runtime (FR-004/FR-009/FR-010)
      registry/
        runtime-registry.ts          # [+] hold the single winning runtime; expose its request-path facet (FR-003/FR-010)
    test/
      runtime-resolve.test.ts        # [+] native default w/ no selection; guest wins when selected; one-winner;
                                      #     missing ⇒ fail loud; resolved once (FR-004/FR-009/FR-010, §75.3)
      runtime-needs.test.ts          # [+] least-privilege needs granted; secret by name; blank ⇒ absent (FR-011/NFR-002)

  runtime/
    src/
      providers.ts                   # [~] obtain the request-path facet (AgentProvider) FROM the active runtime
                                      #     instead of resolving it independently (FR-003) — additive indirection
      handle.ts                      # [~] cache-miss synthesis path calls the runtime-supplied facet (NFR-001/Principle 4)
    test/
      runtime-facet.test.ts          # [+] request path uses the active runtime's facet; native = byte-identical hot path

  plugins/
    runtime-native/                  # [+] (registered via the default plugin set; may live in @ever-zero/runtime or its own
                                      #     pkg) the NATIVE Ever Zero runtime: provides[AgentRuntimeRef]; requestFacet = the
                                      #     default AgentProvider (007); capabilities = { request:true, sessions:false,
                                      #     channels:false, schedules:false } today (FR-002/FR-010/FR-013/NFR-004)
      src/
        plugin.ts                    # definePlugin provides[AgentRuntimeRef] = NativeEverRuntime
        native-runtime.ts            # NativeEverRuntime: boot/attach/teardown no-op-safe; requestFacet() → AgentProvider
      test/
        native-default.test.ts       # native wins with no selection; facet = the default AgentProvider; honest caps

    # ── ILLUSTRATIVE ONLY (owned by a SEPARATE feature that PROVIDES this seam, e.g. the Flue plugin) ──
    # plugin-runtime-<name>/         # an opt-in guest runtime package: @ever-zero/plugin-runtime-<name>
    #   src/plugin.ts                #   definePlugin provides[AgentRuntimeRef]; declares needs{net,secrets,fs};
    #                                #   code-shaped ⇒ declares a required-artifacts manifest → materialization (FR-008)

docs/specs/035-runtime-provider/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    runtime-provider.ts              # [+] the RuntimeProvider TS contract (lifecycle, requestFacet, sessions/channels/
                                     #     schedules facets, capabilities) — Illustrative TS, vendor-agnostic
    tokens.ts                        # [+] AgentRuntimeRef = defineToken<RuntimeProvider>('ever.runtime') (illustrative)
    runtime-capabilities.schema.json # [+] JSON Schema for the honest capabilities descriptor (FR-013)
    ever-config.runtime.schema.json  # [+] the ever.yml `runtime:` selection + options block (token + opts; secrets by name)
```

> **Legend:** `[+]` new file, `[~]` additive edit to an existing file (nothing removed — FR-015).
> The native runtime is shown as `packages/plugins/runtime-native/` for clarity; it MAY instead
> be registered directly by the default plugin set inside `@ever-zero/runtime` (a Phase-1 placement
> decision). Either way it is the always-present default and needs no `ever.yml` selection.

Notes:
- `@ever-zero/core` carries the contract + token but **no** guest-runtime edge (NFR-005); it MUST NOT depend on any runtime plugin.
- The request-path facet IS the existing `AgentProvider` (002/007) — unchanged. `@ever-zero/runtime` only changes *where it gets that facet from* (the active runtime), an additive indirection that is byte-identical for the native default (NFR-001).
- Code-shaped runtimes' artifact generation is **not** here — `runtime-provider.ts` defines only the required-artifacts *manifest* + a typed *pending* status; the materialization feature consumes it (FR-008; CON-002).
- The §58 policy gate (016) is consumed, not re-implemented: runtime output stays `Untrusted<…>` (the existing `@ever-zero/core` brand) until the gate clears it (FR-014).

## Phase 0 — Research → `research.md`

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design / the Constitution principle.

1. **Mint `AgentRuntimeRef` as the primary seam now; `AgentProvider` is its request-path facet.** (Decision: yes. Rationale: a runtime owns lifecycle/sessions/channels/schedules that a per-turn `generate` can't carry; minting the rich seam now avoids a later breaking migration. Alternatives: AgentProvider-first phasing — explicitly rejected; a second parallel token with no facet relationship — rejected, would fork the request path.)
2. **Seam lives in `@ever-zero/core`, selection token re-exported in `@ever-zero/plugin`, resolved in `@ever-zero/kernel`.** (Decision: follow the existing `AgentProviderRef`/`ever.agent` pattern. Rationale: consistency; the kernel already resolves providers once at boot via the declarative-selection waterfall. Alternatives: a runtime-only package owning the token — rejected, the seam must be core to stay vendor-agnostic and to default natively.)
3. **Native Ever Zero runtime is the default; guest runtimes are opt-in plugins selected by `ever.yml runtime:`.** (Decision: native default, zero-config; guests opt-in. Rationale: OSS-only-default rule + Principle 2 — greenfield code-free repos must boot with no runtime wiring. Alternatives: requiring an explicit runtime selection — rejected, breaks the zero-config promise and the OSS default.)
4. **Resolve once at boot; the request path never re-decides the runtime.** (Decision: resolve at the kernel `resolve` phase; bind the single winner. Rationale: §75.3 — the hot path must not re-resolve; NFR-001 zero added per-request cost. Alternatives: per-request runtime selection — rejected, indirection + non-determinism.)
5. **Honest capabilities: sessions/channels/schedules are optional, introspectable facets; unsupported ⇒ typed "not provided."** (Decision: a capabilities descriptor + optional facets. Rationale: honest-seams rule — never fake a capability. Alternatives: assume all runtimes support all facets — rejected, dishonest + un-typeable. Open: static manifest vs. queried method — CL-1.)
6. **Code-shaped runtimes declare a required-artifacts manifest and hand off to materialization; the data repo stays code-free.** (Decision: the seam defines only the hand-off + a typed pending status. Rationale: Principle 1 + HARD RULE (code never required); generation is materialization's job. Alternatives: generating code inside this feature — rejected, scope + P1; committing code to facts — forbidden.)
7. **Runtime output stays `Untrusted` until §58 clears it.** (Decision: reuse the `@ever-zero/core` `Untrusted<T>` brand + 016's gate; add no trusted path. Rationale: Principle 6 boundary. Alternatives: trusting a runtime's output — rejected.)
8. **Selected-but-missing runtime fails loud (working decision).** (Decision: fail with an actionable, token-named error; no silent native fallback. Rationale: masking a misconfiguration is worse than a clear failure. Alternatives: silent fallback to native, or an opt-in `--allow-native-fallback` — CL-3, open.)
9. **Token naming `ever.runtime` / `AgentRuntimeRef` (type `RuntimeProvider`), `RuntimeProviderRef` alias.** (Decision: follow `AgentProviderRef` → `AgentProvider`. Rationale: consistency with the existing token surface. Alternatives: `RuntimeProviderRef` as the canonical name — CL-5, confirm exported name.)

## Phase 1 — Design

- **`data-model.md`** — the entities the seam introduces, as TS-ish interfaces with validation rules: `RuntimeProvider` (lifecycle `boot`/`attach`/`teardown`; `requestFacet(): AgentProvider`; optional `sessions`/`channels`/`schedules`; `capabilities`), `RuntimeCapabilities` (the honest provides/not-provided descriptor), `Session` (open/resume/close + `durable: boolean`), `RequiredArtifactsManifest` + `RuntimeArtifactStatus` (the materialization hand-off + typed pending), `RuntimeSelection` (the `ever.yml runtime:` token + options), and how `AgentRuntimeRef` relates to `AgentProviderRef` (facet, not replacement). Invariants: exactly one runtime wins; native is the default; output stays `Untrusted`; secrets by name; resolved once at boot.
- **`contracts/`**:
  - `runtime-provider.ts` — the `RuntimeProvider` TS contract (lifecycle, `requestFacet`, the optional sessions/channels/schedules facets, the capabilities descriptor) and how the request-path facet maps to the existing `AgentProvider`. Vendor/runtime-agnostic; `LOAD-BEARING INVARIANT` on one-winner + native-default + `Untrusted` output.
  - `tokens.ts` — `AgentRuntimeRef = defineToken<RuntimeProvider>('ever.runtime')` (illustrative), alongside the existing tokens (additive).
  - `runtime-capabilities.schema.json` — the honest capabilities descriptor (request always; sessions/channels/schedules optional booleans + per-facet detail), `$id` under `https://zero.ever.co/schemas/035/…`, descriptions citing FR-013.
  - `ever-config.runtime.schema.json` — the `ever.yml` `runtime:` block: the token string + an optional runtime-scoped options object; secrets referenced by name only (never a value), `$comment` tying to Principle 1/9.
- **`quickstart.md`** — how a dev exercises the seam once built (creds-free where possible): (1) boot a code-free project with no `runtime:` and observe the native runtime win + render end-to-end; (2) add `runtime: <token>` for a fake/illustrative guest runtime in `ever.yml` and watch it win at boot with the native one stepping aside; (3) read the capabilities descriptor (sessions/channels/schedules reported absent for the native runtime); (4) point a `runtime:` at a missing plugin and see the fail-loud error; (5) confirm the request-path facet (`generate`/`stream` → validated `Output`) is unchanged regardless of which runtime is active.

## Complexity & Risks

- **Re-framing `AgentProvider` as a facet must not change its behavior.** The biggest risk is an accidental behavior change to 002/007 when `@ever-zero/runtime` starts obtaining the facet from the active runtime. Mitigation: the native runtime's `requestFacet()` returns the *exact* existing default `AgentProvider`; a `runtime-facet.test.ts` asserts the native hot path is byte-identical (NFR-001); FR-015 forbids any removal/rename.
- **One-winner determinism + missing-runtime behavior.** Two runtime plugins selected, or a selected runtime absent, must be deterministic and loud. Mitigation: the kernel `resolve-runtime.ts` enforces exactly one winner (clear conflict error) and fails loud on a missing token (working decision; CL-3 open). Covered by `runtime-resolve.test.ts`.
- **Honest capabilities vs. faking.** A runtime that silently no-ops an unsupported channel/schedule/session would violate the honest-seams rule. Mitigation: capabilities are typed + introspectable; an unsupported facet is a typed "not provided," asserted in `capabilities.test.ts`. Exact descriptor shape (static vs. queried) is `[NEEDS CLARIFICATION]` (CL-1).
- **Code-shaped runtimes must not leak code into the facts repo.** Mitigation: this feature defines ONLY the required-artifacts manifest + a typed pending status and hands off to materialization; it generates nothing and commits nothing (FR-008; Principle 1; HARD RULE). The materialization feature owns generation/eval-gate/cache/commit.
- **No vendor edge in `@ever-zero/core`.** A guest-runtime type leaking across the contract would couple the core to a vendor. Mitigation: the contract is vendor/runtime-agnostic (NFR-005); the core depends on no runtime plugin; each runtime's specifics stay in its own package (mirrors 007 NFR-009).
- **Durable sessions are easy to over-specify.** Putting resume-token/ACL semantics in the seam could over-constrain runtimes. Mitigation: the seam declares only lifecycle handles + `durable: boolean`; resume/ACL semantics are the runtime's (NFR-008). Depth is `[NEEDS CLARIFICATION]` (CL-2).
- **Five open clarifications (genuine gaps), open:** capabilities-descriptor shape (CL-1), durable-session contract depth (CL-2), missing-runtime fail-vs-fallback (CL-3), channels/schedules bridge ownership (CL-4), token naming (CL-5). None is a constitutional conflict.

## Progress

- [ ] Spec drafted
- [ ] All FR/NFR/CON traced to the design, or a Constitution principle
- [ ] Phase 0 research complete (`research.md`) — 9 decisions with rationale + alternatives
- [ ] Constitution Check passed (Principles 2, 8, 9 explicitly honored; 1/6/10/12 where touched; no unjustified violation)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [ ] `AgentRuntimeRef` minted as the primary seam; `AgentProvider` re-framed as the request-path facet with 002/007 unchanged (FR-001/FR-002/FR-015)
- [ ] Native runtime is the zero-config default; guest runtimes opt-in by `ever.yml` token, resolved once at boot (FR-004/FR-009/FR-010; NFR-001/NFR-004)
- [ ] Exactly one runtime wins; swap touches neither core nor other plugins; missing ⇒ fail loud (FR-010; NFR-003; CL-3)
- [ ] Sessions/channels/schedules modeled as first-class but optional, honest facets (FR-005/FR-006/FR-007/FR-013)
- [ ] Code-shaped runtimes hand off to materialization; data repo never required to hold code (FR-008; CON-002; Principle 1)
- [ ] Runtime output stays `Untrusted` until §58 clears it (FR-014; Principle 6)
- [ ] Secrets by name, least privilege; none in `ever.yml`; blank ⇒ absent (FR-011; NFR-002)
- [ ] Five `[NEEDS CLARIFICATION]` items recorded as tracked TODOs at their decision sites and open
- [ ] Plan reviewed
