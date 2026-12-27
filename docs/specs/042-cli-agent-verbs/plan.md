# Implementation Plan: CLI agent verbs (`export`, `skills`, `providers`, `new`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: four **additive** verbs on the existing `0` command surface (`apps/cli`), each a
> **thin author-facing affordance** over machinery the framework already owns:
> **`0 export <target>`** materializes/exports the agent for a named external target by calling
> the materialization layer (`MaterializationProviderRef`, 037) — it owns no generation logic;
> **`0 skills list`/`0 skills info <id>`** enumerate/detail the skills the project recognizes
> from the existing skills registry/catalog (read-only); **`0 providers list`** (alias
> **`0 adapters`**) prints the resolved provider/runtime winner per seam exactly as the kernel
> resolves at boot and `0 check` computes (read-only); **`0 new <skill>`** scaffolds a blank
> Agent-Skills `SKILL.md` at the recognized skills location (never code, never overwrites).
> **Out of scope** (consumed, never redefined): the materialization pipeline itself (037), the
> skills registry/catalog + `SKILL.md` format (existing agentic-skills/`@ever-zero/catalog`), the
> kernel provider/runtime resolution + `AgentRuntimeRef` (035), the layout resolver
> (`ProjectLayoutRef`, 036), the policy gate + sandbox (016), the secrets boundary, the
> hosted-console equivalents, and which export targets/runtime plugins exist. The design
> (add `0 export` / `0 skills list` / `0 adapters` (`0 providers list`) /
> `0 new`). Everything traces to the design (materialization / per-primitive
> model / verbs) and the Constitution; nothing is invented.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24**, pure ESM (`"type": "module"`, NodeNext, explicit `.js` specifiers) | Constitution Principle 12 (TS first; one spec across languages). Matches the `ever-zero-cli` app and the repo substrate (root `tsconfig.base.json`, ES2023/NodeNext, ESM everywhere). |
| Where it ships | **Inside the existing `ever-zero-cli` app** (`apps/cli`) — new command-surface entries + command modules + thin ops; **no new package** | CON-001: the verbs are author affordances over existing capability; `ever-zero-cli` stays an app, not a plugin. Additive to the surface, nothing renamed/removed. |
| Command registration | New entries in **`apps/cli/src/command-surface.ts`** + the dispatcher (`apps/cli/src/dispatch.ts`); each verb a module under **`apps/cli/src/commands/`** (`export.ts`, `skills.ts`, `providers.ts`, `new.ts`); `0 adapters` registered as an **alias** of `0 providers list` | FR-011: additive registration matching the existing verb pattern (`commands/check.ts`, `commands/plugins.ts`, `commands/agents.ts`, …); the alias shadows nothing. |
| `0 export` engine | Calls the **materialization driver** (`MaterializationProviderRef`, 037) through its public surface; **no** generation/templating/AI logic in the verb | FR-001/FR-002/NFR-001: a thin front door to one already-specified pipeline; the verb resolves the named target, runs 037, and reports artifacts/strategy/location/verdict. |
| `0 export` write policy & gate | Honors 037's policy: gitignored `ever.output/`-class build cache **default**, marked-commit opt-in (mirrors `materialize.commit`); produced artifacts surfaced as **inert `Untrusted`** that cleared/failed 037's eval-gate + policy gate | FR-003/NFR-003/NFR-004: never `.ever/`, never the source of truth, never executed by the verb (Principles 1/6/10). |
| `0 skills *` source | The **existing skills registry/catalog** (`packages/core/src/agentic/skills.ts` `SkillRef`/`SkillManifest`; `packages/plugins/catalog/src/skills-catalog.ts`) via the kernel/catalog bridge; **read-only** | FR-005/FR-006/FR-012: one skills store (Principle 7); deduplicate across the resolved layout; no second registry. |
| `0 providers list` source | The **kernel's boot resolution** surfaced via the existing `0 check` computation (`apps/cli/src/commands/check.ts` + `apps/cli/src/kernel-bridge.ts`); prints the resolved winner per seam + active runtime; **read-only** | FR-007/FR-008/NFR-002: report the actual resolved truth; a selected-but-unresolved seam is named honestly, never invented (Principles 5/8/9). |
| `0 new` scaffold | Writes a blank `<skill>/SKILL.md` (Agent-Skills frontmatter + empty body) at the **recognized skills location** (via `ProjectLayoutRef`, 036), reusing the repo's filesystem write helpers; **never code**; **never overwrites** | FR-009/FR-010/NFR-004: declarative fact file only (Principle 1); already-exists ⇒ typed error (Principle 10). |
| Layout resolution | The skills/scaffold verbs locate skills + the skills-write location through **`ProjectLayoutRef`** (036), `.ever/` default | FR-012: consume the one layout resolver; no second layout scan (036 consumed). |
| Secrets | Any target credential referenced **by name** through the existing secrets boundary (`apps/cli/src/ops/secrets-provider.ts`); never read from `ever.yml`, never echoed, never inlined | FR-013/NFR-005: secrets by name, least privilege (Principle 9). |
| Output / bi-modal | A **human** rendering and a **machine-readable** mode that are projections of the **same** facts (resolved providers / registry skills / produced artifacts), via the CLI's existing projection surface (`apps/cli/src/projection.ts`) | FR-015/NFR-006: one source, every audience (Principle 7); usable by an agent driving the CLI. |
| Outcome / exit status | Each verb returns a **typed outcome** + a meaningful **exit status**; typed failure kinds `unrecognized-target` / `skill-not-found` / `skill-exists` / `provider-unresolved` / `gate-refused` | FR-016/NFR-002: scriptable, honest; never conflates failure with success (Principles 5/12). |
| Testing | **Vitest** — command-surface registration + dispatch tests; `0 export` over a **fake materialization driver** (deterministic, offline) asserting front-door-only + honest report + inert/gated + unknown-target error; `0 skills */new` over an in-memory fake registry + a temp skills dir; `0 providers list` over a fake kernel resolution incl. a selected-but-unresolved seam; a machine-output snapshot; a no-overwrite guard. **Creds-free, no network, no model key.** | Repo standard (vitest everywhere; tests live under `apps/cli/test/commands/`; "tests must never require live credentials"). Fakes keep the four-verb contract deterministic offline. |
| Performance & constraints | Verbs are thin: `0 export` defers all cost to 037's cache-first pipeline (a hot target never regenerates); the read-only verbs do a single boot-resolve / registry read; no verb adds a background loop | NFR-001/NFR-008: thin affordance, OSS-only defaults, no commercial default endpoint. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — the skills model (`agentic/skills.ts` `SkillRef`/`SkillManifest`) the skills verbs read and `0 new` scaffolds toward; the `Untrusted<T>` brand `0 export`'s reported artifacts carry; the materialization seam contract (037, `core/src/materialize/*`) `0 export` calls; consumed as the **contract**, not re-implemented (Principles 7/6/12).
- `@ever-zero/kernel` (workspace, via `apps/cli/src/kernel-bridge.ts`) — the boot-time **provider/runtime resolution** `0 providers list` surfaces and the `MaterializationProviderRef` registration `0 export` dispatches through; the verbs read what the kernel resolves, they do not resolve independently (Principle 8; 035/037).
- `@ever-zero/catalog` (workspace) — the skills catalog (`skills-catalog.ts`) backing `0 skills list`/`info` alongside the in-repo recognized skills (existing catalog feature; Principle 7).
- The existing CLI internals — `command-surface.ts`, `dispatch.ts`, `base-command.ts`, `kernel-bridge.ts`, `projection.ts`, `ops/secrets-provider.ts` — reused so the verbs match the established command pattern, output projection, and secrets posture (additive; CON-001).
- 037's **materialization driver** (`packages/runtime/src/materialize/driver.ts`) — invoked by `0 export` through its public surface; 037 owns the pipeline, this verb owns only the call + the honest report (CON-002).

This feature deliberately does **not** depend on: any model vendor or AI gateway (the verbs carry no model — `0 export`'s AI path is 037's, behind the existing `AgentProviderRef`; Principle 2/12); any agent framework (no orchestration scope — Principle 12); the policy-gate implementation (it reflects 016's verdict, never bypasses it — Principle 6); or any external-product SDK in the CLI surface (external names live only in the per-target `@ever-zero/export-*` / `@ever-zero/plugin-runtime-*` plugins — NFR-007).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | `0 new` writes only a declarative Agent-Skills `SKILL.md` skeleton (never code); `0 export`'s generated code lands in the gitignored `ever.output/`-class build cache by **default**, never `.ever/`, and is a build artifact not a fact (037 FR-017/FR-024); the other verbs are read-only. No verb requires code in the data repo. FR-003, FR-009, FR-014, NFR-004. |
| 2 | Agent is the request handler | **PASS (boundary)** | The verbs carry no model and run no generation themselves; `0 export`'s AI path is 037's, behind the existing `AgentProviderRef` (the Agent stays the handler, the model a swappable field). The CLI is an authoring/inspection surface, not a request handler — it does not become or replace the Agent. NFR-001, CON-002. |
| 3 | Probabilistic planning, deterministic output | **PASS (boundary)** | `0 export` defers all generation to 037, whose output is pinned deterministic by `(target, dataVersion, seed)` and eval-gated; the verb adds no nondeterminism. The read-only verbs deterministically report the resolved state. Verb tests are deterministic over fakes (no model). FR-002, NFR-001. |
| 4 | Cache-first | **PASS (boundary)** | `0 export` rides 037's cache-first pipeline — a hot `(target, dataVersion, seed)` returns the stored gated bytes and regenerates nothing; the verb introduces no cache of its own and never forces a regenerate that bypasses the cache. The read-only verbs do a single boot-resolve / registry read. FR-002, FR-012. |
| 5 | No hallucinated facts — grounded | **PASS** | Every verb reports the **actual** state: `0 providers list` the actually-resolved winners (a selected-but-unresolved seam named honestly), `0 skills *` the actual registry, `0 export` the actual produced artifacts + gate verdicts; an unknown target / unknown skill / missing provider is a typed error, never a fabricated result or a silent substitution. FR-004, FR-006, FR-008, NFR-002. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | `0 export`'s produced artifacts are inert `Untrusted` build output that cleared/failed 037's eval-gate + policy gate; the verb never executes a produced artifact, never bypasses or simulates the gate, and introduces no iframe. Clearing-to-run stays 037's job. FR-002, NFR-003. |
| 7 | One source, every audience | **PASS** | Each verb's human output and its machine-readable mode are projections of the **same** facts (resolved providers / registry skills / produced artifacts); no separate machine representation that can drift, and the agent surface verbs are usable by an agent driving the CLI as well as a human. FR-015, NFR-006. |
| 8 | Everything swappable except the fixed substrate | **PASS** | `0 providers list` exists *because* every seam is a swappable, token-selected plugin — it prints the resolved winner per seam + the active runtime without hard-wiring any vendor; the verbs add no seam to swap and bake no provider in. The substrate (Vite, Nitro/h3, kernel) is untouched. FR-007, FR-012, NFR-007. |
| 9 | Plugins install at runtime, least privilege, secrets by name | **PASS** | `0 providers list` reports the token-selected, runtime-resolved plugins (selected-but-unresolved surfaced honestly); any target credential is referenced **by name** through the secrets boundary, never read from `ever.yml`, echoed, or inlined into a scaffolded skill / reported artifact. FR-008, FR-013, NFR-005. |
| 10 | Self-improvement = reviewable, reversible commits | **PASS** | `0 new` is reversible-safe (never overwrites an authored skill); `0 export`'s commit opt-in writes a clearly-marked generated artifact reviewable like a lockfile (`git diff`/`revert`), golden-eval-required (037 FR-019), never the source of truth — a reviewable, reversible materialization. FR-003, FR-010. |
| 11 | Stable, crawlable URLs | **NA (supportive)** | A CLI-surface feature: it serves no HTTP and mints no route. It supports the URL discipline indirectly — `0 export` materializes against the same facts the deployment serves over its stable URLs — but it adds no URL of its own. |
| 12 | TypeScript first; one spec across languages | **PASS** | The verbs are thin, fully-typed affordances with typed outcomes/exit statuses (one spec a later port mirrors); they explicitly stay out of agent-orchestration scope (no planning loop / tool execution / multi-agent coordination in the CLI) and re-implement no engine. FR-016, NFR-001. |

**Violations / gates:** none. The single `NA (supportive)` row (Principle 11) is an honest scope statement — a CLI verb surface serves no URL — not a waived requirement; the four `PASS (boundary)` rows (Principles 2/3/4) mark that the verbs sit on the *authoring/inspection* side of those server/engine concerns and are constrained never to subvert them (no model in the verb, no nondeterminism added, no client cache, all generation deferred to 037). The genuine open questions (dry-run/multi-target, the L2-unavailable status, duplicate-skill precedence, greenfield provider listing, skill-id validation, the `0 adapters` two-senses scope, and the exact machine-output contract) are `[NEEDS CLARIFICATION]` items routed to Phase 0 / Governance — clarifications, not constitutional conflicts. See Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. Everything lands **inside the existing `ever-zero-cli` app** (`apps/cli`); no new package. The verbs consume `@ever-zero/core` (skills model + materialization seam contract + `Untrusted`), `@ever-zero/kernel` (boot resolution + materialization dispatch, via the existing kernel bridge), `@ever-zero/catalog` (skills catalog), and `ProjectLayoutRef` (036) — none re-implemented.

```
apps/
  cli/                                         # ever-zero-cli — the `0` binary (005/034) — ADDITIVE only
    src/
      command-surface.ts                       # TOUCHED — register `export`, `skills`, `providers` (+ `adapters` alias), `new`
                                               #   alongside the existing verbs; help text; nothing renamed/removed (FR-011)
      dispatch.ts                              # TOUCHED — route the four new verbs (and the `0 adapters` alias) to their modules (FR-011)
      commands/
        export.ts                              # NEW — `0 export <target>`: resolve the named target, call the 037 materialization
                                               #   driver via its public surface, report artifacts/strategy/location/verdict;
                                               #   NO generation logic; unknown target -> typed error (FR-001/002/003/004)
        skills.ts                              # NEW — `0 skills list` + `0 skills info <id>`: read the skills registry/catalog
                                               #   across the resolved layout; read-only; unknown id -> typed not-found (FR-005/006)
        providers.ts                           # NEW — `0 providers list` (+ `0 adapters` alias): print the resolved winner per
                                               #   seam + active runtime (the `0 check` computation); selected-but-unresolved
                                               #   surfaced honestly; read-only (FR-007/008)
        new.ts                                 # NEW — `0 new <skill>`: scaffold a blank Agent-Skills SKILL.md at the recognized
                                               #   skills location; never code; never overwrites an existing skill (FR-009/010)
        check.ts                               # REUSED (no behavior change) — the resolution `0 providers list` surfaces (FR-007)
        add.ts                                 # REUSED (no change) — the catalog install path `0 skills`/`0 new` sit beside
        agents.ts                              # REUSED (no change) — sibling agent-surface verb (pattern reference)
        why.ts                                 # REUSED (no change) — provenance verb `0 export` aligns its report with (037 FR-022)
      ops/
        agent-verbs.ts                         # NEW — the thin operations the four verbs call: resolveExportTarget()/runExport()
                                               #   (delegate to 037), listSkills()/skillInfo() (registry read), listResolved-
                                               #   Providers() (kernel/`0 check` read), scaffoldBlankSkill() (SKILL.md write).
                                               #   Pure delegation/projection — owns NO engine (CON-001/CON-002, NFR-001)
        secrets-provider.ts                    # REUSED (no change) — by-name credential resolution for a target (FR-013, NFR-005)
      kernel-bridge.ts                         # REUSED (no change) — boot resolution + MaterializationProviderRef dispatch surface
      projection.ts                            # REUSED (no change) — human vs machine-readable projection of one source (FR-015)
      base-command.ts                          # REUSED (no change) — the command base the four modules extend
    test/
      commands/
        export.test.ts                         # `0 export` -> calls the FAKE materialization driver; reports artifacts/strategy/
                                               #   location; inert `Untrusted`; front-door-only (no gen logic); unknown target ->
                                               #   typed error; build-cache default vs marked-commit opt-in (acceptance #1-4) — must fail first
        skills.test.ts                         # `0 skills list` dedupes across recognized layout (read-only); `0 skills info <id>`
                                               #   shows metadata; unknown id -> typed not-found (acceptance #5,#6) — must fail first
        providers.test.ts                      # `0 providers list`/`0 adapters` prints resolved winners + active runtime;
                                               #   selected-but-unresolved surfaced honestly; read-only (acceptance #7,#8) — must fail first
        new.test.ts                            # `0 new <skill>` writes a blank SKILL.md at the recognized location; no code;
                                               #   already-exists -> typed error, never clobbers (acceptance #9,#10) — must fail first
        agent-verbs-surface.test.ts            # the four verbs (+ `adapters` alias) are registered; every existing verb unchanged;
                                               #   alias shadows nothing (acceptance #14, FR-011) — must fail first
        agent-verbs-machine-output.test.ts     # each verb's machine-readable mode projects the same facts as the human view
                                               #   (acceptance #13, FR-015, NFR-006) — must fail first
        agent-verbs-native-default.test.ts     # skills/providers/new run with NO code-shaped guest + no code in the repo; only
                                               #   `0 export` reaches 037 (acceptance #11, FR-014) — must fail first
      fakes.ts                                 # REUSED/EXTENDED — add a FAKE materialization driver (deterministic, offline),
                                               #   a fake skills registry/catalog, and a fake kernel resolution (incl. an
                                               #   unresolved seam); creds-free, no network, no model

docs/specs/042-cli-agent-verbs/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    ops-verbs.ts                               # THE command-surface addition sketch (illustrative TS): the four verb descriptors
                                               #   + the `0 adapters` alias, their option shapes, the typed VerbOutcome / failure
                                               #   kinds, and the thin ops signatures (resolveExportTarget/runExport/listSkills/
                                               #   skillInfo/listResolvedProviders/scaffoldBlankSkill). Illustrative, not an impl.
    ops-verbs.schema.json                      # JSON Schema for the verbs' machine-readable output envelope (the export report,
                                               #   the skills listing, the resolved-providers listing) + the failure-kind enum
docs/cli/
  agent-verbs.md                               # NEW (Phase E) — `cli/` doc page (YAML frontmatter, sidebar_position): the four
                                               #   verbs in GENERIC native terms; no external product names (NFR-007)
```

Notes:
- The feature is **app-internal and additive**: it edits `command-surface.ts` + `dispatch.ts` to register, adds four `commands/*.ts` modules + one `ops/agent-verbs.ts`, and reuses the kernel bridge, the skills registry/catalog, the layout resolver, the secrets provider, and 037's driver. **No existing verb is renamed, removed, or changed** (FR-011).
- `ops/agent-verbs.ts` is **pure delegation/projection** — it calls 037's driver, reads the registry, reads the kernel resolution, and writes a `SKILL.md`; it contains **no** generation engine, no second registry, and no second resolution path (NFR-001; CON-002).
- **Spec contracts are vendored, not imported** (repo rule): `apps/cli` copies the relevant `contracts/ops-verbs.ts` shapes verbatim rather than reaching into `docs/specs/`; the spec contract and the vendored CLI copy change together.
- `0 export` reaches the materialization engine **only** for an explicitly named target; the other three verbs never enter 037 and never require code — the native, code-free default path is preserved (FR-014; OSS-only defaults).
- External framework names (the export targets `0 export` can target) appear **only** in the per-target plugin packages under `packages/plugins/` (`@ever-zero/export-*`, `@ever-zero/plugin-runtime-*`) and their READMEs — never in `apps/cli` or `docs/cli/agent-verbs.md` (NFR-007; integration-plugin exception).

## Phase 0 — Research → `research.md`

Decisions to lock before design (each written **Decision / Rationale / Alternatives considered**, citing Part / Constitution principle; genuine gaps marked `[NEEDS CLARIFICATION]`):

1. **`0 export` is a front door to 037, not an engine.** Confirm the verb resolves the named target, calls the materialization driver through its **public surface**, and reports the outcome — owning no generation, templating, transpile, or AI logic (NFR-001). Alternatives: a verb that re-implements a deterministic export (rejected — duplicates 037's gather/gate/cache and the deterministic special case it already owns).
2. **`0 export` write/gate behavior = 037's behavior.** Pin that the verb defaults to the gitignored build cache, exposes the marked-commit opt-in (mirroring `materialize.commit`), and surfaces every artifact as inert `Untrusted` with its gate verdict — never executing or trusting it (037 FR-017/FR-019/FR-004; Principles 1/6/10). `[NEEDS CLARIFICATION]` for the `--dry-run`/plan-only mode and multiple-targets-per-invocation.
3. **Unknown-target behavior.** The verb resolves `<target>` against the registered materialization implementations; an unknown target is a typed, actionable error that lists the available targets — never a silent substitution or a non-OSS fallback (Principle 5; OSS-only defaults).
4. **`0 skills *` reads one registry.** Confirm the listing/detail comes from the existing skills registry/catalog (`agentic/skills.ts` + `catalog/skills-catalog.ts`) across the resolved layout, read-only, deduplicated. `[NEEDS CLARIFICATION]` for duplicate-id precedence + shadowed-duplicate display (consistent with 036 precedence/logging).
5. **`0 providers list` surfaces the boot resolution.** Confirm it prints the resolved winner per seam + the active runtime using the **same** computation `0 check` performs, read-only, with a selected-but-unresolved seam surfaced honestly (Principle 5/8/9). `[NEEDS CLARIFICATION]` for the greenfield (no-`ever.yml`) listing, and whether `0 adapters` is a strict alias or also lists available export targets.
6. **`0 new` scaffolds a blank `SKILL.md`.** Confirm it writes only the Agent-Skills frontmatter + empty body at the recognized skills location (via `ProjectLayoutRef`, 036), never code, never overwriting an existing skill (Principle 1/10). `[NEEDS CLARIFICATION]` for the skill-id validation/normalization rule and the exact conventional frontmatter.
7. **Secrets by name.** Confirm any target credential resolves by name through `ops/secrets-provider.ts`, never from `ever.yml`, never echoed, never inlined (Principle 9; NFR-005).
8. **Bi-modal output + typed outcomes.** Pin the human-vs-machine projection (one source, via `projection.ts`) and the typed `VerbOutcome` + failure-kind set + exit statuses so the verbs are scriptable and honest (Principles 7/12). `[NEEDS CLARIFICATION]` for the exact machine-output envelope shape/flag.
9. **Additive registration.** Confirm the command-surface + dispatch changes register the four verbs and the `0 adapters` alias without renaming/removing/shadowing any existing verb, matching the established command pattern (FR-011).

## Phase 1 — Design

- **`data-model.md`** — the entities of the spec as TS-ish interfaces: the four verb descriptors + their option shapes; `ExportTargetRef` + the **produced-artifact report** (per artifact: `path`, `strategy` `deterministic|ai|copy`, gate verdict, `Untrusted`/`Trusted`, write location) as a **projection of 037's provenance** (not a new record); the **skill listing entry** (id/name/description/source) sourced from `SkillRef`/`SkillManifest`; the **resolved-seam entry** (seam, resolved winner, or selected-but-unresolved) sourced from the kernel/`0 check` computation; the **blank skill skeleton** (conventional `SKILL.md` frontmatter + empty body); and the typed `VerbOutcome` + failure-kind set — plus validation rules (read-only verbs write nothing; `0 new` never overwrites; secrets by name; produced artifacts inert; native default never enters 037; one source for both audiences).
- **`contracts/`**:
  - `ops-verbs.ts` — the authoritative, illustrative TypeScript **command-surface addition sketch**: the four verb descriptors (`export`/`skills`/`providers`/`new`) + the `0 adapters` alias, their option shapes, the typed `VerbOutcome` / `VerbFailureKind`, and the thin ops signatures (`resolveExportTarget`, `runExport`, `listSkills`, `skillInfo`, `listResolvedProviders`, `scaffoldBlankSkill`) — each delegating to 037 / the registry / the kernel resolution / a `SKILL.md` write, owning no engine. Opens with the `/** … */` header (Feature, Constitution, a `LOAD-BEARING INVARIANT:` line) and is marked "Illustrative TypeScript, not an implementation."
  - `ops-verbs.schema.json` — JSON Schema (`draft/2020-12`, `$id` under `https://zero.ever.co/schemas/042/`) for the verbs' machine-readable output envelope: the export report, the skills listing, the resolved-providers listing, and the `VerbFailureKind` enum; descriptions cite FR-xxx; closing `"$comment"` ties to Principles 5/6/7.
- **`quickstart.md`** — a creds-free walkthrough exercised against the offline fakes: register the verbs; run `0 skills list` and `0 skills info <id>` on a sample project; run `0 providers list` / `0 adapters` and read the resolved winners (incl. a selected-but-unresolved seam); `0 new my-skill` and see the blank `SKILL.md` appear at the recognized location (and the already-exists guard); `0 export <target>` against the fake driver and read the produced-artifact report (build-cache default; marked-commit opt-in; inert `Untrusted`; unknown-target error); show each verb's machine-readable mode; show a target credential referenced by name (least privilege). Runs offline (no network, no model key).

## Complexity & Risks

- **Front-door drift into an engine.** Risk: `0 export` accreting generation/strategy logic and duplicating 037. Mitigation: NFR-001 fixes it as a thin front door; `ops/agent-verbs.ts` only *calls* 037's driver; the `export` test asserts no generation happens in the verb (the fake driver is the sole producer) and that strategy/verdict come from 037's report.
- **Two senses of "adapter."** Risk: `0 adapters` confusing "resolved seam winners" (`0 providers list`) with "available export targets" (`0 export` targets). Mitigation: `[NEEDS CLARIFICATION]` (research.md decision 5) pins whether the alias is strict or also lists targets; the help text disambiguates **without** naming any external product (NFR-007).
- **Honest resolution reporting.** Risk: `0 providers list` showing a selected-but-unresolved seam as resolved, or omitting it. Mitigation: FR-008/NFR-002 require an explicit selected-but-unresolved status; the `providers` test feeds a fake kernel resolution with an unresolved seam and asserts it is named, not invented or dropped.
- **Clobbering an authored skill.** Risk: `0 new` overwriting an existing `SKILL.md`. Mitigation: FR-010 forbids overwrite (typed already-exists error / explicit opt-in); the `new` test asserts an existing skill is never clobbered.
- **Native-default regression.** Risk: a verb accidentally entering 037 or requiring code on the default path. Mitigation: FR-014; the `native-default` test runs skills/providers/new with no guest selected and no repo code and asserts 037 is never entered.
- **Secret leakage.** Risk: a target credential printed in the export report or inlined into a scaffolded skill. Mitigation: by-name only through the existing secrets boundary (FR-013, NFR-005); a test asserts no secret value appears in any verb's output or in a scaffolded `SKILL.md`.
- **Surface drift / accidental removal.** Risk: registering the verbs renames or shadows an existing verb. Mitigation: FR-011; the `agent-verbs-surface` test asserts the four verbs + the `0 adapters` alias are added and every pre-existing verb is unchanged and unshadowed.
- **Output-format honesty.** [NEEDS CLARIFICATION] The exact machine-output envelope (research.md decision 8) is a format choice, not a constitutional one; either way the human and machine views are one source (FR-015, NFR-006) and a failure is never a success (FR-016).
- **Cross-feature ownership.** The verbs consume 037 (materialization), the existing skills registry/catalog, the kernel resolution + `0 check` (035), `ProjectLayoutRef` (036), the gate (016), and the secrets boundary. Mitigation: this plan names each boundary (CON-002), calls each through its public surface, and re-implements none.

## Progress

- [ ] Spec drafted
- [ ] Plan reviewed
- [ ] Phase 0 research complete (`research.md`) — 9 decisions with rationale + alternatives; front-door-only / write-gate / unknown-target / one-registry / boot-resolution / blank-`SKILL.md` / secrets-by-name / bi-modal-output / additive-registration pinned or marked `[NEEDS CLARIFICATION]`
- [ ] Constitution Check passed (Principles 1, 5, 6, 7, 8, 9, 10, 12 explicitly honored; the boundary/NA rows justified; no vendor baked in; no external product names in the CLI surface)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/ops-verbs.ts`, `contracts/ops-verbs.schema.json`, `quickstart.md`)
- [ ] `0 export` proven a thin front door to 037: no generation in the verb; artifacts/strategy/location/verdict reported from 037; inert `Untrusted`; unknown target → typed error; build-cache default vs marked-commit opt-in (FR-001/002/003/004)
- [ ] `0 skills list`/`info` read-only over the existing registry/catalog; dedup across the resolved layout; unknown id → typed not-found (FR-005/006)
- [ ] `0 providers list`/`0 adapters` print the resolved winners + active runtime (the `0 check` computation); selected-but-unresolved surfaced honestly; read-only (FR-007/008)
- [ ] `0 new <skill>` writes only a blank Agent-Skills `SKILL.md` (no code) and never overwrites an existing skill (FR-009/010)
- [ ] Additive: the four verbs + the `0 adapters` alias registered; every existing verb unchanged; alias shadows nothing (FR-011)
- [ ] Native code-free default preserved: skills/providers/new never enter 037 / require code; only `0 export` reaches 037 for a named target (FR-014; OSS-only defaults)
- [ ] Secrets by name; bi-modal machine-readable mode (one source); typed `VerbOutcome` + failure kinds + exit statuses (FR-013/015/016; NFR-005/006)
- [ ] No external product names anywhere in `apps/cli` or `docs/cli/agent-verbs.md` (NFR-007); native phrasing throughout
- [ ] Creds-free, no-network, no-model-key test suite green (repo standard); `ever-zero-cli` builds + typechecks under the shared TS config
