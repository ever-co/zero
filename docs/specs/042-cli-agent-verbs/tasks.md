# Tasks: CLI agent verbs (`export`, `skills`, `providers`, `new`)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

> Scope: four **additive** verbs on the existing `0` command surface (`apps/cli`), each a thin
> author-facing affordance over machinery the framework already owns — **`0 export <target>`**
> (front door to the materialization layer 037; no generation logic), **`0 skills list`/`0 skills
> info <id>`** (read-only over the existing skills registry/catalog), **`0 providers list`** (alias
> **`0 adapters`**; read-only, prints the resolved provider/runtime winner per seam exactly as the
> kernel resolves at boot / `0 check` computes), and **`0 new <skill>`** (scaffold a blank
> Agent-Skills `SKILL.md`; never code, never overwrites). Out of scope and
> owned by other features: the materialization pipeline (037), the skills registry/catalog +
> `SKILL.md` format (existing agentic-skills/`@ever-zero/catalog`), the kernel provider/runtime
> resolution + `AgentRuntimeRef` (035), the layout resolver `ProjectLayoutRef` (036), the policy
> gate + sandbox (016), the secrets boundary, which export targets/runtime plugins exist, and the
> hosted-console equivalents.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in
> parallel (different files, no shared state); every task names the concrete file path it touches.
> Order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core → Integration →
> Polish.
> **TDD rule:** every test file is authored to FAIL before its implementation begins (committed
> red); the corresponding Core/Integration task makes it green. The command dispatch + kernel
> bridge are REAL (not mocked); FAKES (a deterministic offline materialization driver, a fake
> skills registry/catalog, a fake kernel resolution incl. an unresolved seam) exercise the verbs
> without any network, model key, or real guest plugin (plan "Testing"). No verb requires live
> credentials.

---

## Phase A — Setup

- **T001** Add the spec contracts so tests and impl share one source: `docs/specs/042-cli-agent-verbs/contracts/ops-verbs.ts` (the command-surface addition sketch — the four verb descriptors + the `0 adapters` alias, their option shapes, the typed `VerbOutcome`/`VerbFailureKind`, and the thin ops signatures `resolveExportTarget`/`runExport`/`listSkills`/`skillInfo`/`listResolvedProviders`/`scaffoldBlankSkill`) and `docs/specs/042-cli-agent-verbs/contracts/ops-verbs.schema.json` (the machine-readable output envelope + the failure-kind enum) (FR-001/FR-005/FR-007/FR-009/FR-016).
- **T002** [P] Scaffold the thin ops module `apps/cli/src/ops/agent-verbs.ts` as stubs (export the `resolveExportTarget`/`runExport`/`listSkills`/`skillInfo`/`listResolvedProviders`/`scaffoldBlankSkill` signatures from `contracts/ops-verbs.ts`, throwing `not-implemented`) so Phase B tests compile and fail; pure delegation surface, NO engine (plan "Project Structure"; CON-001/NFR-001).
- **T003** [P] Scaffold the four command modules as stubs — `apps/cli/src/commands/export.ts`, `apps/cli/src/commands/skills.ts`, `apps/cli/src/commands/providers.ts`, `apps/cli/src/commands/new.ts` — each extending `apps/cli/src/base-command.ts` and delegating to the (stub) `ops/agent-verbs.ts`, so the command tests compile and fail (FR-001/FR-005/FR-007/FR-009).
- **T004** [P] Extend the shared CLI test fakes `apps/cli/test/fakes.ts` — add a FAKE materialization driver (deterministic, offline: returns a fixed produced-artifact report with `strategy` per artifact, an `Untrusted` brand, a configurable gate verdict, and an unknown-target rejection), a fake skills registry/catalog (recognized skills across two layout locations incl. a duplicate id), and a fake kernel resolution (resolved winners per seam + one **selected-but-unresolved** seam). Creds-free, no network, no model (plan "Testing").

## Phase B — Tests first (TDD, written to FAIL)

- **T005** [P] Write `apps/cli/test/commands/export.test.ts` — `0 export <target>` calls the FAKE materialization driver via `ops/agent-verbs.ts` and reports each produced artifact with its `path` + `strategy` (`deterministic`/`ai`/`copy`); the verb itself runs **no** generation (the fake driver is the sole producer); produced artifacts are inert `Untrusted` carrying the gate verdict and are never executed/marked-trusted by the verb (FR-001/FR-002, NFR-003, acceptance #1/#3). Must fail.
- **T006** [P] Write `apps/cli/test/commands/export-write-policy.test.ts` — default writes to the gitignored `ever.output/`-class build cache (never `.ever/`) and the verb reports the location; the commit opt-in (mirroring `materialize.commit`) writes a clearly-marked generated artifact and never the source of truth (FR-003, acceptance #2). Must fail.
- **T007** [P] Write `apps/cli/test/commands/export-unknown-target.test.ts` — an unrecognized `<target>` yields a typed `unrecognized-target` error that names the requested target and lists the available targets; the verb never silently substitutes a target, fabricates an artifact, or falls back to a non-OSS default (FR-004, NFR-002, acceptance #4). Must fail.
- **T008** [P] Write `apps/cli/test/commands/skills.test.ts` — `0 skills list` enumerates recognized skills (id/name/description) from the fake registry/catalog, deduplicated across the recognized layout locations, and writes nothing; `0 skills info <id>` prints one skill's metadata + resolved source; an unknown id yields a typed `skill-not-found` error, never fabricated metadata (FR-005/FR-006, NFR-002, acceptance #5/#6). Must fail.
- **T009** [P] Write `apps/cli/test/commands/providers.test.ts` — `0 providers list` (and the `0 adapters` alias) prints the resolved winner per seam + the active runtime from the fake kernel resolution, read-only; a **selected-but-unresolved** seam is surfaced honestly (named, with reason), never shown resolved or omitted, and no winner is invented (FR-007/FR-008, NFR-002, acceptance #7/#8). Must fail.
- **T010** [P] Write `apps/cli/test/commands/new.test.ts` — `0 new <skill>` writes a blank Agent-Skills `SKILL.md` (conventional frontmatter + empty body) at the recognized skills location (temp dir) and writes **only** that skeleton (no code, nothing under a code path); a name that already exists yields a typed `skill-exists` error and the existing skill is never clobbered (FR-009/FR-010, NFR-004, acceptance #9/#10). Must fail.
- **T011** [P] Write `apps/cli/test/commands/agent-verbs-surface.test.ts` — registering the four verbs (+ the `0 adapters` alias) leaves every pre-existing `0` verb's behavior and help text unchanged and the alias shadows no existing verb; the four verbs are dispatchable (FR-011, acceptance #14). Must fail.
- **T012** [P] Write `apps/cli/test/commands/agent-verbs-machine-output.test.ts` — each verb's machine-readable mode emits the `contracts/ops-verbs.schema.json` envelope and is a projection of the **same** facts the human view shows (no separate representation that can drift); each verb returns a typed `VerbOutcome` + a meaningful exit status, and a failure kind is never reported as success (FR-015/FR-016, NFR-006, acceptance #13). Must fail.
- **T013** [P] Write `apps/cli/test/commands/agent-verbs-native-default.test.ts` — `0 skills list`/`0 skills info`/`0 providers list`/`0 new` run with **no** code-shaped guest selected and **no** code in the repo, never entering the materialization engine; only `0 export <target>` reaches 037, and only for a named target (FR-014, acceptance #11). Must fail.
- **T014** [P] Write `apps/cli/test/commands/agent-verbs-secrets.test.ts` — a target whose materialization references a credential resolves it **by name** through the secrets boundary; no raw secret value is read from `ever.yml`, echoed in any verb's output, or inlined into a scaffolded `SKILL.md` (FR-013, NFR-005, acceptance #12). Must fail.

## Phase C — Core implementation

- **T015** Implement the thin export op in `apps/cli/src/ops/agent-verbs.ts` — `resolveExportTarget(name)` (resolve against the registered materialization implementations via the kernel bridge; unknown ⇒ typed `unrecognized-target` listing the available targets) and `runExport(target, opts)` (call 037's materialization driver through its public surface; return a produced-artifact report projecting 037's provenance — `path`/`strategy`/gate-verdict/`Untrusted`/location — with **no** generation in the op) (FR-001/FR-002/FR-004, NFR-001/NFR-002). Makes T005/T007 green.
- **T016** Implement `0 export <target>` in `apps/cli/src/commands/export.ts` — parse `<target>` + the write/commit options; call `resolveExportTarget`/`runExport`; render the produced-artifact report (build-cache default vs marked-commit opt-in; inert `Untrusted`; location); map outcomes to typed `VerbOutcome` + exit status; never execute/trust an artifact (FR-001/FR-002/FR-003, NFR-003/NFR-004). Makes T006 green and the command half of T005/T007.
- **T017** [P] Implement the skills ops in `apps/cli/src/ops/agent-verbs.ts` — `listSkills()` (read the existing skills registry/catalog across the resolved layout via `ProjectLayoutRef` (036); dedupe across recognized locations) and `skillInfo(id)` (one skill's metadata + resolved source; unknown ⇒ typed `skill-not-found`); read-only (FR-005/FR-006, NFR-002). Makes the op half of T008.
- **T018** [P] Implement `0 skills list` + `0 skills info <id>` in `apps/cli/src/commands/skills.ts` — subcommand parse; call `listSkills`/`skillInfo`; render the listing/detail; typed `VerbOutcome` + exit status; writes nothing (FR-005/FR-006). Makes T008 green.
- **T019** [P] Implement the resolved-providers op in `apps/cli/src/ops/agent-verbs.ts` — `listResolvedProviders()` reading the kernel's boot resolution via `apps/cli/src/kernel-bridge.ts` (the same computation `0 check` performs): the resolved winner per seam + the active runtime, with a **selected-but-unresolved** seam returned as a typed honest status; read-only, resolves nothing differently (FR-007/FR-008, NFR-002). Makes the op half of T009.
- **T020** [P] Implement `0 providers list` (+ `0 adapters` alias) in `apps/cli/src/commands/providers.ts` — call `listResolvedProviders`; render the per-seam resolved winners + active runtime; surface selected-but-unresolved honestly; typed `VerbOutcome` + exit status; read-only (FR-007/FR-008). Makes T009 green.
- **T021** [P] Implement the scaffold op in `apps/cli/src/ops/agent-verbs.ts` — `scaffoldBlankSkill(name)` writes a blank Agent-Skills `SKILL.md` (conventional frontmatter + empty body) at the recognized skills location (via `ProjectLayoutRef`, 036), validating/normalizing the skill id, writing **only** the skeleton (no code), and refusing to overwrite an existing skill (typed `skill-exists`) (FR-009/FR-010, NFR-004). Makes the op half of T010.
- **T022** [P] Implement `0 new <skill>` in `apps/cli/src/commands/new.ts` — parse `<skill>`; call `scaffoldBlankSkill`; report the created path; typed `VerbOutcome` + exit status; already-exists ⇒ typed error, never clobbers (FR-009/FR-010). Makes T010 green.
- **T023** Implement the typed `VerbOutcome` + `VerbFailureKind` mapping shared by the four verbs in `apps/cli/src/ops/agent-verbs.ts` (and the per-command modules) — `unrecognized-target`/`skill-not-found`/`skill-exists`/`provider-unresolved`/`gate-refused`/success → meaningful exit statuses; a failure is never reported as success (FR-016, NFR-002). Makes the outcome half of T012.

## Phase D — Integration

- **T024** Register the four verbs (+ the `0 adapters` alias) in `apps/cli/src/command-surface.ts` and route them in `apps/cli/src/dispatch.ts` — additive entries with help text matching the existing verb pattern; no existing verb renamed/removed; the alias shadows nothing (FR-011). Makes T011 green.
- **T025** Wire `0 export` to 037 through the kernel — confirm `runExport` reaches the registered `MaterializationProviderRef` implementation via `apps/cli/src/kernel-bridge.ts` for the named target and that nothing is generated/transpiled in `apps/cli` itself (the engine stays 037's); the verb only calls + reports (FR-001/FR-002, NFR-001; CON-002). Updates `kernel-bridge.ts` only if a thin accessor is needed.
- **T026** Wire the bi-modal machine-readable output — route each verb's result through the existing projection surface `apps/cli/src/projection.ts` so the human view and the machine envelope (`contracts/ops-verbs.schema.json`) are projections of the **same** facts; no separate representation (FR-015, NFR-006). Makes T012 green.
- **T027** Wire secrets-by-name for a target credential — `runExport` resolves any credential through `apps/cli/src/ops/secrets-provider.ts` by name (never from `ever.yml`), and neither the report nor a scaffolded `SKILL.md` ever contains a raw secret (FR-013, NFR-005). Makes T014 green.
- **T028** Wire the native-default short-circuit — confirm `0 skills`/`0 providers`/`0 new` never enter 037 and never require repo code, and that `0 export` reaches 037 **only** for an explicitly named target (the layout/skills/resolution reads work on the code-free default path) (FR-014; OSS-only defaults). Makes T013 green.
- **T029** Workspace wiring so everything builds + tests from the repo root — `apps/cli`'s new `commands/*.ts` + `ops/agent-verbs.ts` resolve their workspace deps (`@ever-zero/core` skills + materialization seam contract + `Untrusted`; `@ever-zero/kernel` resolution/dispatch via the bridge; `@ever-zero/catalog` skills catalog; `ProjectLayoutRef` 036); `pnpm build`/`typecheck`/`test` stay green across the CLI app and the packages it imports.

## Phase E — Polish

- **T030** [P] Add the CLI doc page `docs/cli/agent-verbs.md` (YAML frontmatter, `sidebar_position`) — document the four verbs in GENERIC native terms: `0 export <target>` (materialize the agent for an external target), `0 skills list`/`info`, `0 providers list`/`0 adapters` (resolved seams), `0 new <skill>` (scaffold a blank skill). **No external product names** (NFR-007). Docs-only.
- **T031** [P] No-external-product-name guard — assert the CLI surface, help text, and output labels for the four verbs contain none of the external framework/product names (add `apps/cli/test/commands/agent-verbs-native-phrasing.test.ts`) (NFR-007).
- **T032** [P] Front-door purity guard — assert `apps/cli/src/commands/export.ts` + `apps/cli/src/ops/agent-verbs.ts` contain no generation/templating/transpile/AI logic and that `runExport`'s artifacts come solely from the (fake) 037 driver (extend `apps/cli/test/commands/export.test.ts` or add `apps/cli/test/commands/export-front-door.test.ts`) (NFR-001, FR-001).
- **T033** [P] Additive-surface guard — assert registering the four verbs + the `0 adapters` alias removed/renamed/shadowed nothing: every pre-existing verb still dispatches with its help text and the alias resolves to `0 providers list` (extend `apps/cli/test/commands/agent-verbs-surface.test.ts`) (FR-011).
- **T034** [P] No-overwrite / reversibility guard — assert `0 new <skill>` never overwrites an authored `SKILL.md` and writes only a declarative skeleton (extend `apps/cli/test/commands/new.test.ts`) (FR-010, NFR-004, Principle 10).
- **T035** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to `research.md`: `0 export` dry-run/multi-target (`apps/cli/src/commands/export.ts`, CL-1), L2-validator-unavailable status (`apps/cli/src/commands/export.ts`, CL-2), duplicate-skill precedence/display (`apps/cli/src/ops/agent-verbs.ts` `listSkills`, CL-3), greenfield provider listing (`apps/cli/src/commands/providers.ts`, CL-4), skill-id validation/frontmatter (`apps/cli/src/ops/agent-verbs.ts` `scaffoldBlankSkill`, CL-5), `0 adapters` strict-alias-vs-also-lists-targets (`apps/cli/src/commands/providers.ts`, CL-6), machine-output envelope shape (`apps/cli/src/projection.ts` usage, CL-7).

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T004 precede Phase B and C. The FAKES (T004 — materialization driver, skills registry/catalog, kernel resolution) gate the command/op tests.
- **TDD ordering:** every Phase B test (T005–T014) is authored *red* before its Phase C/D counterpart: T005→T015+T016, T006→T016, T007→T015, T008→T017+T018, T009→T019+T020, T010→T021+T022, T011→T024, T012→T023+T026, T013→T028, T014→T027.
- **Contract first:** T001 (`contracts/ops-verbs.ts` + schema) blocks the op stubs (T002), the command stubs (T003), and every implementation that vendors the contract shapes.
- **Op chain:** the thin ops (T015 export, T017 skills, T019 providers, T021 scaffold, T023 outcome) precede their command modules (T016, T018, T020, T022) — the commands are thin wrappers over the ops.
- **Integration after core:** T024 (surface/dispatch registration) depends on the four command modules existing (T016/T018/T020/T022); T025 (037 wiring) on T015/T016; T026 (machine output) on T023; T027 (secrets) on T015; T028 (native default) on T017/T019/T021.
- **Polish last:** T030–T035 depend on a green Phase C/D (the verbs/ops they document/guard must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 contracts exist):**
```
T002 [P]  apps/cli/src/ops/agent-verbs.ts (stub signatures)
T003 [P]  apps/cli/src/commands/{export,skills,providers,new}.ts (stubs)
T004 [P]  apps/cli/test/fakes.ts (fake 037 driver + fake skills registry/catalog + fake kernel resolution)
```

**Batch 2 — Tests-first, written red in parallel (after T002–T004):**
```
T005 [P]  apps/cli/test/commands/export.test.ts
T006 [P]  apps/cli/test/commands/export-write-policy.test.ts
T007 [P]  apps/cli/test/commands/export-unknown-target.test.ts
T008 [P]  apps/cli/test/commands/skills.test.ts
T009 [P]  apps/cli/test/commands/providers.test.ts
T010 [P]  apps/cli/test/commands/new.test.ts
T011 [P]  apps/cli/test/commands/agent-verbs-surface.test.ts
T012 [P]  apps/cli/test/commands/agent-verbs-machine-output.test.ts
T013 [P]  apps/cli/test/commands/agent-verbs-native-default.test.ts
T014 [P]  apps/cli/test/commands/agent-verbs-secrets.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins.

**Batch 3 — Independent ops then their commands (after T001 contract):**
```
T017 [P]  apps/cli/src/ops/agent-verbs.ts  listSkills/skillInfo        -> T018 commands/skills.ts
T019 [P]  apps/cli/src/ops/agent-verbs.ts  listResolvedProviders       -> T020 commands/providers.ts
T021 [P]  apps/cli/src/ops/agent-verbs.ts  scaffoldBlankSkill          -> T022 commands/new.ts
```
The export op/command (T015→T016) shares `ops/agent-verbs.ts` with the others, so sequence the
`agent-verbs.ts` edits (T015/T017/T019/T021/T023) or land them as one coordinated change; the
command modules (T016/T018/T020/T022) are separate files and parallelizable.

**Batch 4 — Polish (after Phase C/D green):**
```
T030 [P]  docs/cli/agent-verbs.md
T031 [P]  agent-verbs-native-phrasing guard
T032 [P]  export front-door-purity guard
T033 [P]  additive-surface guard
T034 [P]  no-overwrite / reversibility guard
T035 [P]  NEEDS-CLARIFICATION TODOs (CL-1…CL-7)
```
