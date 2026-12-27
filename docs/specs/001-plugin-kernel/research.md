# Phase 0 Research — Plugin kernel & typed capability registry

**Feature**: `001-plugin-kernel` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §30–§33
(the small core; the kernel; providers vs contributions; plugin safety), §43 / Appendix L.1
(the decided MVP stack), §73 / §73.1 / §73.2 (the `@ever-zero/plugin` SDK, the lifecycle, the
manifest), and §75.3 (resolve-once-at-boot). Nothing here is invented; genuine gaps are
marked `[NEEDS CLARIFICATION]`.

---

## D1 — Lifecycle bus: UnJS `hookable`

**Decision.** The kernel drives a typed lifecycle as a thin, type-safe wrapper over UnJS
`hookable`. Each named phase declares one of four kinds taken from Rollup: **waterfall**
(each plugin refines the previous result — config merge), **first/bail** (stop at the first
plugin that answers — provider resolution), **sequential** (ordered, awaited — build/deploy),
**parallel** (unordered side-effects — telemetry/observe).

**Rationale.** Appendix L.1 Table 34 names the kernel as "UnJS hookable + typed registry,"
reasoned as "already powers Nitro; a typed hook map gives Ever Zero a coherent kernel." §31 states
the bus is "after UnJS hookable / webpack tapable" and enumerates the four hook kinds. The
substrate is already Nitro (h3), which is built on the UnJS stack, so `hookable` is consistent
end-to-end. Ref §43 footnote 8 (`hookable` — typed async lifecycle hooks).

**Alternatives considered.** `tapable` (webpack's bus) — cited as the inspiration but not the
chosen runtime; "tapable / custom bus" is the explicit Appendix L.1 alternative that lost.
A bespoke event bus — rejected: reinvents a proven, Nitro-aligned primitive.

---

## D2 — Token typing: Backstage-style typed refs (`ProviderRef<T>` / `ExtensionPoint<T>`)

**Decision.** Capabilities are referenced by **typed tokens**, never strings. A
`ProviderRef<T>` and an `ExtensionPoint<T>` each carry a phantom type `T` so that
`reg.get(ProtocolPoint).add(x)` and `provides: [{ ref: GitProviderRef, impl }]` are
type-checked against the capability's interface. Referencing a non-existent or mistyped token
is a **compile-time** error (the token must be imported from `@ever-zero/plugin`), not a runtime
miss.

**Rationale.** §31: "after Backstage's service-refs + extension-points." §73: "Tokens are
imported from `@ever-zero/plugin`, never referenced by string, so a typo is a compile error, not a
silent miss." Satisfies FR-002, FR-020, and acceptance scenario #10. Ref §43 footnote 11
(Backstage backend system — services and extension points).

**Alternatives considered.** String-keyed registry (DI-container style) — rejected: loses
compile-time safety, the central FR-002 requirement. Symbol keys without phantom types —
rejected: identity without type inference; `reg.get` would still return `unknown`.

---

## D3 — Registry lifetimes: `singleton` | `scoped` (awilix-style)

**Decision.** A provided implementation declares a lifetime — `singleton` (one instance for
the kernel's life) or `scoped` (instantiated per scope). The registry honors the lifetime when
binding the resolved provider.

**Rationale.** §31: "with awilix-style lifetimes." The `EverPlugin` shape (Listing 14, §31)
types it directly: `provides?: { ref; impl; lifetime?: 'singleton' | 'scoped' }[]`. §43
Table 21: "awilix lifetimes." Ref §43 footnote 12 (awilix — lightweight DI / provider
lifetimes).

**Alternatives considered.** A single hard-coded singleton lifetime — rejected: some providers
(e.g. a per-request-scoped data source) legitimately need `scoped`. A full DI container as the
public surface — rejected: awilix is the *pattern source*, not necessarily a runtime
dependency; the kernel exposes only `lifetime` on `provides`.

---

## D4 — Two shapes: provider (first/bail, one wins) vs contribution (accumulate, all run)

**Decision.** The registry implements exactly two registration shapes. A **provider**
(`provides`) registers one implementation of a token; resolution is **first/bail** so exactly
one wins per environment, selected by `ever.yml`/the model. A **contribution** (`register(reg)`
→ `reg.get(point).add(...)`) accumulates against an extension point; **all** contributions stay
active. Two plugins registering the same token in the same scope is a **reported error** (no
silent clobber).

**Rationale.** §32: "the distinction is the single most important design decision … because it
determines how conflicts resolve." Table 15 maps cardinality (exactly-one vs many), resolver
(config/model token vs all-active), and hook kind (first/bail vs parallel/sequential). §33:
"redeclaring a token in the same scope is an error, not a surprise." Satisfies FR-003, FR-004,
FR-005, FR-016, and acceptance #1, #2, #3, #8.

**Alternatives considered.** "Last-write-wins" for providers — rejected: §32 requires explicit
config selection, and §33 requires redeclaration to be an error. Letting contributions override
each other — rejected: contradicts "many coexist, all active."

---

## D5 — Config: deep-merge waterfall (Vite config-hook style) + token selection split

**Decision.** Each plugin's `config()` hook runs as a **waterfall**, deep-merged into the
accumulated config. After the merge, `ever.yml` (and, indirectly, the Agent) **selects** which
provider token wins per swappable layer; the kernel then fires the `:resolve` first/bail hooks.
Ordering uses Vite-style `enforce: pre | post` (vs core) and `apply: dev | build | deploy`.
The kernel reads only the **selection** surface of `ever.yml`; the full `ever.yml` schema is
owned elsewhere (out of scope).

**Rationale.** §31: "Config by deep-merge waterfall (after Vite's config hook). Plugins
contribute partial config; the kernel merges it; `ever.yml` (and the model) select providers by
token. Ordering uses Vite's `enforce: pre|post` and `apply: dev|build|deploy`." §73.1 lifecycle:
"config … runs as a WATERFALL, deep-merged; `ever.yml` (and the Agent) then SELECT a token per
provider layer." Satisfies FR-006, FR-007, FR-008, FR-019, NFR-006, and acceptance #4.

**Alternatives considered.** Executable `ever.config.ts` — explicitly rejected by Appendix L.1
("rejected: executable") and Constitution Principle 1. Shallow merge / last-object-wins —
rejected: the doc specifies deep-merge so partial configs compose.

---

## D6 — Discovery & manifest-without-execution (read before install)

**Decision.** Plugins are npm packages named `@ever-zero/plugin-NAME` or `ever-plugin-NAME` carrying
an `ever` field in `package.json` declaring `provides`, `contributes`, `needs`
(`net`/`secrets`/`fs`), and a `configSchema` (a Standard-Schema of its options). The kernel
reads this manifest **statically, without executing the plugin**, so the model can reason about
a capability — and validate `needs` against the environment — before install. `0 add <name>`
installs at runtime (the CLI verb itself is out of scope).

**Rationale.** §31: "extensions are packages named `@ever-zero/plugin-NAME` or `ever-plugin-NAME`
carrying an `ever` manifest field … `0 add <name>` installs one at runtime; the manifest lets the
model reason about a capability before it is installed." §73.2 shows the manifest verbatim
(`provides`/`contributes`/`needs`/`configSchema`) and the read-before-install flow: "the Agent
searches the registry, reads this manifest, sees it provides a DataSource and needs
ACME_SHOP_KEY, checks that secret is present, and only then runs `0 add`." Satisfies FR-011,
FR-012, FR-013, and acceptance #6, #11.

**Alternatives considered.** Loading the plugin module to learn its capabilities — rejected:
defeats read-before-install and the trust boundary (you'd execute untrusted code to inspect it).
A separate manifest file — rejected: the doc puts the manifest in `package.json`, riding the
npm/oclif convention Astro/Vite/Salesforce CLI proved.

---

## D7 — Safety: least-privilege grants, secrets-by-name, failure isolation, same trust boundary

**Decision.** Four guarantees, all kernel-owned:
1. **Least privilege** — the kernel grants a plugin only the `net` hosts, `secrets`, and `fs`
   its manifest `needs`; undeclared access is unavailable (FR-014).
2. **Secrets by name** — secrets are referenced by name (e.g. `GITHUB_TOKEN`) and resolved
   through a **secrets provider**; never stored in or read from `ever.yml` (FR-015). The
   secrets-provider implementation is an integration point, out of scope.
3. **Failure isolation** — a plugin that throws during a lifecycle phase is **attributed** to
   that plugin and **contained** (Backstage-style); one bad extension degrades only its own
   capability and does not crash the renderer/runtime (FR-017).
4. **Same trust boundary as generated code** — anything a plugin renders or runs passes the
   same constrained-decoding/validation/sandbox guarantees as model output; a plugin widens
   what the site can *do*, never what it may *bypass* (FR-018).

**Rationale.** §33 states all four verbatim ("Declared capabilities, least privilege" /
"Secrets are referenced by name … never stored in `ever.yml`" / "Isolated failure …
Backstage-style … does not crash the renderer" / "The same trust boundary as generated code …
A plugin widens what the site can do, never what it is allowed to bypass"). §73.2: "Least-
privilege grants flow straight from `needs`." Maps to NFR-003, NFR-004, Constitution
Principles 6 & 9.

**Alternatives considered.** Trusting plugins by default (broad grants) — rejected by §33's
"useful, but not trusted by default." Storing secrets inline in config for convenience —
rejected by Principle 9 and §33.

---

## D8 — `kernel ↔ core` dependency direction (keep the core vendor-free)

**Decision (proposed; confirm in design).** `@ever-zero/plugin` re-exports the typed provider/point
**refs** whose *interfaces* are owned by `@ever-zero/core` (the two contracts + data-repo
conventions). `@ever-zero/kernel` imports those refs as **types** to drive resolution. Neither
`@ever-zero/kernel` nor `@ever-zero/plugin` imports any vendor package; vendor dependencies live only in
`packages/plugins/*`.

**Rationale.** §43 Listing 15: "The core carries no vendor dependency; plugins do." §65.3 lists
`core` (contracts), `kernel` (loader/registry/config), and `plugin` (base interfaces) as three
distinct packages. The kernel must reference the provider sockets without binding a vendor, so
it depends on interface *types*, not implementations. Satisfies CON-001, NFR-001, Principle 8.

**Alternatives considered.** Folding tokens into `@ever-zero/kernel` — rejected: plugins author
against `@ever-zero/plugin` (§73), so the import-only token surface belongs there. Defining interfaces
in `@ever-zero/kernel` — rejected: the two contracts are `@ever-zero/core`'s job (§65.3), and the kernel
must stay the small loader.

---

## Open items routed to Governance (genuine doc gaps)

> Status updated to match the shipped kernel. The first two now carry a **pragmatic shipped decision**
> (recorded so the spec/code agree); the underlying design-doc silence is still flagged for Governance
> ratification. Nothing here is removed.

- **[NEEDS CLARIFICATION → DECIDED] Unresolved selected token.** A token is selected in `ever.yml`
  but no installed plugin provides it. §31 does not state whether this is a hard boot failure or a
  degraded/disabled capability. **Shipped decision:** the kernel throws `PROVIDER_UNRESOLVED` — a
  STRUCTURAL code the isolator re-throws by default (`rethrowStructural: true`,
  `DEFAULT_STRUCTURAL_CODES`), so boot fails fast rather than half-wired
  (`packages/kernel/src/{kernel,errors,safety/isolate}.ts`; FR-008, FR-031). Governance to ratify
  hard-fail vs degrade.
- **[NEEDS CLARIFICATION → DECIDED] Duplicate contribution keys within one point.** The doc says
  contributions accumulate and all run, but does not address two contributions claiming the same
  key (e.g. two protocols at `/graphql`). **Shipped decision:** the registry accumulates ALL
  contributions in registration order and does NO keyed-collision detection; keyed-conflict
  resolution is the point owner's responsibility (TODO at `packages/kernel/src/registry/registry.ts`).
  Governance to ratify whether the kernel should detect keyed collisions.
- **[NEEDS CLARIFICATION] Teardown/unload phase.** The named phases read from §73.1 are
  load → config → resolve → register → render:setup / server:setup → build → deploy → observe.
  Whether an explicit teardown/unload phase exists (for `0 remove <name>`) is not in the
  grounded read; **still left out of MVP** (as-built; TODO at `packages/kernel/src/lifecycle/phases.ts`).
- **[NEEDS CLARIFICATION] Unit-test runner.** The design doc names no specific unit-test runner.
  Vitest is chosen for consistency with the Vite 8 substrate (Appendix L.1), not from the doc.
  *As-built:* both packages use Vitest (`vitest.config.ts` in each).

---

## D9 — As-built additive seams (documented post-implementation; FR-022 … FR-038)

**Decision.** The shipped `packages/kernel` + `packages/plugin` add several additive seams over the
Phase-0/1 design, all consistent with the constitution (no vendor, no bypass). They are documented
here and in spec.md/data-model/contracts so the spec stays aligned/ahead. Summary:

- **Token factories** (`defineToken`/`definePoint` in `@ever-zero/plugin`; `providerRef`/`extensionPoint`
  in `@ever-zero/kernel`) with a frozen, non-empty id and an advisory `TOKEN_ID_PATTERN` (FR-022). The
  phantom field is `() => T`. Known refs use the `…Ref` suffix and real ids `ever.git`/`ever.agent`/…
  (FR-023). `AgentProviderRef` reuses the `@ever-zero/core` `AgentProvider` interface (Principle 12, not forked).
- **`definePlugin`** keeps typed-identity semantics but adds one cheap object/`name` guard (FR-024);
  **`bootFromPlugins`** is a second programmatic boot entry (FR-025).
- **`KernelOptions`** gains optional `mode` + `secretsProvider` (FR-026); **`ResolvedRuntime`** gains
  `degraded` (FR-027); **`KernelError`** gains `token`/`cause`/`toJSON` + guard + per-code constructors (FR-028).
- **Registry extras** (`tryResolve`/`isBound`/`hasContributions`/`boundIds`/`pointIds`, scoped variants) (FR-029).
- **Config deep-merge** is prototype-pollution-safe with an optional `arrayMerge` (FR-030).
- **Isolation** distinguishes structural vs plugin errors, configurable via `rethrowStructural`/`structuralCodes` (FR-031).
- **Selection matching** via discriminators; unselected ambiguous refs → `TOKEN_REDECLARED` (FR-032).
- **Discovery** recognizes `@ever-zero/<NAME>` too, resolves entry via `exports`/`module`/`main`, injectable loader (FR-033).
- **Call-site least privilege** via `PluginContext` grant view + `GrantEnforcer`; `EnvSecretsProvider`/`ScopedSecrets` (FR-034, FR-035).
- **Options validation** over `@standard-schema/spec` (`validateOptions`/`isStandardSchema`/`loadConfigSchema`) (FR-036).
- **Agentic points** `SkillPoint`/`ToolPoint` + `defineSkill`/`defineTool` + StopCondition builders (027, §16b) (FR-037).
- **Execution-placement policy** shapes + `definePlacementOptIn`/`definePlacementPolicy` + `PLACEMENT_FLOOR` (026, §58); no iframe boundary (FR-038).

**Rationale.** All emerged from the hardening/improvement waves (additive: better/safer/more
configurable, never removing a feature or breaking a public API). Each is grounded in a constitution
principle or a sibling feature's design section (027 §16b, 026 §58, Standard Schema baseline).

**Alternatives considered.** Leaving them undocumented — rejected: the spec would drift behind the
shipped surface. Re-numbering the original FRs — rejected: IDs stay stable; new surface gets new IDs.

---

## Known gaps / follow-ups (docs-only observations — NO code changed in this pass)

These are observations from reading the shipped code while aligning the docs. None is a blocking
defect; recorded per the docs-only mandate so a future code pass can consider them.

1. **`render:setup` / `server:setup` are still a typed seam, not wired to a runtime.** `kernel.ts`
   runs these phases with `{}` ctx and a `TODO(T042)` to hand resolved tokens to the (out-of-scope)
   `packages/runtime`. This is intentional per scope; flagged so the runtime feature picks it up.
2. **`loadConfigSchema(path)` returns `undefined` (deferred host loader).** `discovery/schema.ts` and
   `discovery/manifest.ts` carry `TODO(M0/T040)` to wire the JSON-Schema manifest validator +
   `configSchema` adapter. Options *validation* (`validateOptions`) is implemented; on-disk *loading*
   is the deferred host seam.
3. **`@ever-zero/plugin` capability/agentic/placement interfaces are local placeholders today.** Several
   `TODO(M0)` markers note these re-export from local modules until `@ever-zero/core` defines the full
   surface; the token/point/helper shapes do not change when that lands (D8).
4. **`@ever-zero/kernel` `package.json` lacks a `files` allow-list** (the `@ever-zero/plugin` one has `["dist","src"]`).
   A future packaging pass may align them; purely a publish-hygiene nit, not a behavior gap.
