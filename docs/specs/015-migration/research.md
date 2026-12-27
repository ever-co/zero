# Phase 0 Research: Migration & CMS import

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever

Decisions that unblock Phase 1. Every decision traces to the design doc (§24.1 lines 1988–2018, §24.2 lines 2019–2040, §24.3 lines 2041–2075, §53 lines 3588–3618, §71.2 lines 4862–4945, M4 Table 22 line 3290, Appendix L lines 7017–7217). Genuine gaps the doc does not settle are marked **[NEEDS CLARIFICATION]** rather than guessed.

---

## R1 — How migration classifies and surfaces mutation / write endpoints

**Decision**: Reads convert to skills/tools and renderable routes; **writes (checkout, login, form posts) are never reconstructed as renderable routes** — they are surfaced as **explicit author-defined tools** the model may call, not auto-converted. The reader marks any non-idempotent / side-effecting handler found in the source as `kind: "mutation"` and emits a `ToolDecl` stub for the author to confirm, never a route.

**Rationale**: The doc states the reads-only rule explicitly for shadow mode — "Reads, yes; writes, no. GET surfaces are learnable; mutations (checkout, login, form posts) … cannot be inferred … they stay on the origin or become explicit tools (§24.1) you author" (lines 2196–2198). §24.1 already routes third-party services to tools (lines 2011, 2015). The source-path equivalent is the same default-deny posture.

**Alternatives considered**: Auto-converting POST handlers into write routes — rejected: the doc never sanctions reconstructing mutations as routes, and spec Out-of-Scope excludes it.

**Residual [NEEDS CLARIFICATION]**: the exact classifier for which source handlers are side-effecting (HTTP method alone is insufficient — a GET can mutate). The doc gives the *policy* (only reads are learnable) but not the source-path detection heuristic. Default: treat anything not provably idempotent as `mutation` (deny-by-default), author confirms.

---

## R2 — Media: pulled into the repo vs referenced in a blob store

**Decision**: The importer supports **both** sinks — fetch a media asset into `assets/` (in-repo) or reference it in a blob store — selectable per import. Default for small assets: in-repo; large/binary assets: blob-store reference.

**Rationale**: The doc explicitly offers the choice: "pulling media into the repo (or referencing a blob store)" (line 2049), and the data-repo layout places media under `assets/` "(or referenced from an object store, §35)" (line 3328).

**Alternatives considered**: Always in-repo (rejected: bloats the Git repo for large media) / always blob (rejected: loses the self-contained, diffable property for small assets).

**Residual [NEEDS CLARIFICATION]**: the **size threshold** that flips in-repo → blob, and who sets it. The doc names both options but fixes no threshold.

---

## R3 — Entry references whose target is not imported (cross-source / retained-live)

**Decision**: Imported intra-repo relations become `[[links]]` between files (line 2049). A reference whose target is **not** imported — it lives in a retained-live CMS (R-retain) or another source — is represented as a typed **`ExternalRef`** that points at the retained tool/source rather than a dangling local `[[link]]`, so the model knows the target resolves at run time via a tool, not on disk.

**Rationale**: The doc establishes both that relations become `[[links]]` (line 2049) and that a CMS may be **retained as a tool** when content "must keep flowing from … a feed you don't own" (lines 2060–2062). A link into a retained source therefore cannot be a local file link.

**Alternatives considered**: Emit a broken/dangling `[[link]]` (rejected: violates grounding — it would point at nothing) / drop the reference (rejected: loses a real relation).

**Residual [NEEDS CLARIFICATION]**: the **on-disk representation** of an unresolved/cross-source reference — the doc describes `[[links]]` for imported relations but is silent on the not-imported case.

---

## R4 — Reconciliation gap reporting (unmatched CMS fields, unmet schema fields)

**Decision**: After reconciling the CMS content model against the extracted component schemas, the migration emits a **`SchemaReconciliation` report** with two gap lists: **unmatched CMS fields** (present in the CMS, consumed by no surface) and **unmet schema fields** (a surface needs a field no entry supplies). The report is surfaced in `0 migrate` output (FR-020) and does not silently drop or invent fields; original field names and types are preserved (FR-013).

**Rationale**: The doc states the CMS model "is reconciled against the component schemas already extracted in §24.1 so the model knows which fields each surface needs" (lines 2056–2058) and that import must "preserve field names and types" (line 2054). The spec's edge case calls unmatched/unmet fields "reconciliation gaps."

**Alternatives considered**: Auto-mapping by fuzzy name (rejected: would invent mappings, violating grounding) / failing the whole import on any gap (rejected: the doc treats migration as iterative, FR-008).

**Residual [NEEDS CLARIFICATION]**: how gaps are *handled* downstream (block cut-over? warn only? prompt the author?). The doc does not specify; default proposed: report + warn, never auto-resolve.

---

## R5 — Content-parity passing threshold that gates per-route cut-over

**Decision**: The parity bar is **owner-set per route**, eval-gated, with a conservative default; cut-over is blocked until the route's parity clears the bar, and the original remains authoritative meanwhile (coexistence at the edge, NFR-006).

**Rationale**: The doc *illustrates* scores — "content parity 0.97 · warm latency 0.4× origin" (line 4906) — but states no fixed bar. The cut-over rule it does state is qualitative: "until parity holds everywhere" (line 3611), "until it passes" (line 3609). Shadow mode (§24.6) uses the same "clears a bar" language (line 2180) without a fixed number.

**Alternatives considered**: Hard-code 0.97 (rejected: the doc presents it as an example outcome, not a contract) / no gate (rejected: violates "never cut over until parity holds", NFR-006).

**Residual [NEEDS CLARIFICATION]**: the **default numeric bar** and **who owns it** — the doc fixes neither.

---

## R6 — Per-framework readers and per-CMS importers: core capability vs runtime plugin

**Decision**: Ship them as **runtime-installed plugins behind typed interfaces** (`FrameworkReader`, `CmsImporter`), selected by token in `ever.yml` (or by the model). The core (`@ever-zero/core`) holds only the contracts; the vendor-specific reading/walking code lives in `packages/plugins/migrate-next`, `migrate-astro`, `cms-contentful`, `cms-sanity`, `cms-strapi`, `cms-hygraph`, `cms-wordpress`.

**Rationale**: Resolves spec **NFR-009 [NEEDS CLARIFICATION]**. The doc is explicit that "the core carries no vendor dependency; plugins do" (Listing 15, line 3266) and that migration "fills the swappable layers from what it finds" (§53 line 3590) — frameworks/CMSs map onto `GitProvider` / `DataSource` adapters (lines 3592–3593). Constitution Principles 8–9 require swappable vendors behind typed interfaces, installed at runtime, never build-wired.

**Alternatives considered**: Bake Next/Astro + the five CMSs into core (rejected: vendor lock-in in the core, an architecture defect per Principle 8) / a single monolithic "migration" plugin (rejected: couples unrelated vendors, defeats least-privilege capability scoping per Principle 9).

---

## R7 — Reuse existing seams; do not reinvent

**Decision**: The migration pipeline reuses, rather than rebuilds: (a) the **§24.2 benchmark** as the default `ParityScorer` (content diff + coverage + latency vs origin, lines 2031–2036) and the `017-eval-harnesses` runner; (b) the **data-repo writer** for `content/` + `.ever/{kit,skills,tools}` output; (c) **secrets-by-reference (§33)** for carried env; (d) the **render path** (json-render + Solid) so a migrated route serves the deterministic projection the eval scores. Migration **combines** with shadow mode (`014`, §24.6) where the in-process call graph is invisible (lines 2200–2202; FR-019) and may follow **in-place init** (`011`, §24.7) in the same session (§71.2 braid, lines 4862–4945).

**Rationale**: "Migration is not a new mechanism" in spirit — §53 frames it as filling "exactly the same provider and contribution slots a from-scratch site uses" (line 3616), and the migration corpus is "the standing test from M1" (line 3269). Building a parallel runtime would duplicate the eval, the writer, and the render path.

**Alternatives considered**: A standalone migration tool outside the kernel/runtime (rejected: would fork the contract and duplicate the eval harness; violates Principle 12's "one spec").

---

## R8 — Contract-first / surface-first delivery (shipped seam)

**Decision**: Deliver the migration **contract surface and CLI verbs first**, ahead of the deep Detect→Import→Map→Verify→Cut-over runtime. The shipped slice is: the `0 migrate [<section>]` verb (with `--import`/`--retain` per-CMS flags) and `0 eval --migration`, both registered in the CLI command surface; the cheap no-model framework-detection gate (`repo-context.ts` `detectApp` → `DetectedApp`/`DirState`); the bare-`0` `offer-init` detected-app branch; the `source-migration` on-ramp choice; the e2e `--migration` corpus flag; and the authored `contracts/migration.contract.ts`. The heavy pipeline (orchestrator, framework readers, CMS importers, parity scorer, cut-over controller, iterate loop, repo writer, corpus fixture) is contracted but `TODO(M2)`.

**Rationale**: This matches the rest of the MVP's contract-first cadence and lets the command surface, the e2e harness, shadow mode (`014`), and in-place init (`011`) integrate against stable types now (Principle 12 "one spec"; R7 "reuse, don't reinvent"). The `0 migrate` stub already honors the code-free invariant of its own output (`appCodeLines: 0`) so no false "completed migration" can be reported (NFR-001, NFR-011). The stubs are explicitly marked `TODO(M2)` in source.

**Alternatives considered**: Ship nothing until the full pipeline is ready (rejected: blocks the on-ramp branch, the command surface, and the e2e flag that other features already reference) / ship a partial pipeline without the contract (rejected: would fork the typed surface the plugins must implement, violating R6).

**Residual**: none — this is a delivery-shape decision recorded so the spec stays aligned with code; the deferred work is tracked in tasks.md and Known gaps below.

---

## Known gaps / follow-ups (docs-only pass — no code changed)

*Recorded per the docs-only rule; these are tracking notes, not code edits. Nothing here removes scope — every requirement and task remains.*

1. **Deep pipeline not yet on disk (`TODO(M2)`)**: `@ever-zero/core/src/migration/*`, `packages/runtime/src/migration/*` + `cutover/*`, and the `packages/plugins/{migrate-next,migrate-astro,cms-contentful,cms-sanity,cms-strapi,cms-hygraph,cms-wordpress}` packages described in plan.md and tasks.md Phase A–E do not exist yet. The CLI verbs are stubs that return their typed shapes with the orchestrator marked `TODO(M2)`. tasks.md Phase A–E remain open for this work; the shipped seams are marked done.
2. **Corpus fixture absent**: the `next-careers` fixture and offline fake-CMS endpoint (`packages/runtime/src/migration/test/eval-corpus/`) referenced by quickstart §0 and tasks T007 are not present; quickstart commands that `cd` into it are aspirational until M2. quickstart now flags this.
3. **`MigrationSummary` shape duplicated, not imported**: `apps/cli/src/commands/migrate.ts` re-declares the `MigrationSummary` interface locally (matching `contracts/migration.contract.ts`) because `@ever-zero/core/migration` does not export it yet. When the core module lands (tasks T001/T033/T034), the CLI should import from the core barrel instead of re-declaring — a follow-up, not a defect.
4. **Detected-app naming nuance**: the on-ramp contract uses `DetectedAppChoice = "init-in-place" | "source-migration" | "observe-traffic"` (`apps/create-ever-zero/src/onramp/contract.ts`), while the narrated walkthrough/quickstart phrase the migration option as "(b) full source migration". These are the same choice; the contract token is `source-migration`. No change required; recorded for clarity.
5. **Bare-`0` branch is a hint, not a prompt**: `apps/cli/src/commands/index.ts` `offer-init` currently logs a structured hint (`run \`0 init\` … or \`0 migrate\``) rather than presenting an interactive selection. The interactive prompt is `TODO(M2)`.
6. **e2e migration corpus is a flag + convention only**: `apps/e2e/src/cli.ts` exposes `EvalFlags.migration` and `apps/e2e/src/tasks.ts` documents a `tasks/migration/…` grouping, but no migration corpus tasks ship yet. Wiring the corpus is tracked by tasks T007/T024/T054.

---

## Cross-cutting invariants confirmed from the doc

- **0 lines of application code** in the migrated repo — verify this against the files written by the migration (line 4903; NFR-001).
- **Skills and tools, not code** — `.ever/skills/` (`query-postgres.md`, `understand-schema.md`) + `.ever/tools/` are how migrated sources survive (lines 3349–3350, 4885); never executable query code (FR-005/FR-006).
- **Declarative `ever.yml` only**, `ever.config.ts` rejected (Appendix L.1 line 7079; NFR-002).
- **Content is data, not a service** — imported content is bi-modal grounding with no separate content API (lines 2069–2075; FR-016, NFR-004).
- **Iterative, not one-shot** — extract more → regenerate → re-check until parity (lines 2012–2013; FR-008).
- **MVP milestone M4** — "Next/Astro + CMS import" (Table 22, line 3290); TS-first, Python/Rust deferred without forking the contract (NFR-010).
