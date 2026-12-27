# Feature Specification: Generation / materialization layer (`MaterializationProviderRef`)

**Feature Key**: `037-generation-layer` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Constitution**: Principle 1 (data repo is facts, never code), Principle 3 (probabilistic planning, deterministic output), Principle 4 (cache-first; inference is the exception), Principle 5 (no hallucinated facts; never execute instructions injected through data), Principle 6 (sandboxed execution; policy gate before anything executes), Principle 10 (self-improvement lands as reviewable, reversible, eval-gated commits).

## Summary

The keystone of runtime plurality: a single native seam, `MaterializationProviderRef`, that compiles a code-free data repo of declarative facts into the artifacts a selected runtime requires — **including code** — **on demand**. It is reached by exactly one provider seam (minted `defineToken<MaterializationProvider>('ever.materialize')`, beside every existing ref, never inside the fixed substrate), and it runs a six-step pipeline per artifact: **select target → gather facts → generate → eval-gate → cache → materialize/optionally commit**, with regenerate-on-change closing the loop. The generate step splits two ways and getting that split right is what makes the feature the keystone: **deterministic templating** where a 1:1 map from a fact to its artifact form exists (a model id, an instructions block, a sandbox choice, an agent scaffold — no model call), and **constrained AI generation — the same web-render engine** — where it does not (a declarative `tools/x.yaml`, or a tool learned interactively in the `0` CLI chat, becomes a typed `x` module for the selected runtime). Skills in the Agent-Skills `SKILL.md` format are copied **verbatim, zero-translation**, never generated.

This is **the same engine that renders the web, pointed at code instead of HTML**: it maps one-to-one onto `@ever-zero/runtime`'s `route → ground → constrain → project` flow — grounding facts with provenance, constraining a typed output, branding it `Untrusted<T>`, caching by data-version, and promoting auditable results — so it is buildable on machinery Ever Zero already ships rather than a parallel one. Every produced artifact is born `Untrusted` and stays so until it clears the eval-gate (typecheck **always**, the selected runtime's own validator **always**, an optional golden eval **before commit**) **and** the policy gate; nothing is ever run, cached-as-good, or committed before both clear. The cache is keyed on **`(target, dataVersion, seed)`** — `dataVersion` a content hash of the gathered fact subset, not a git SHA — so the hot path never regenerates on a hit: generate once per data-version, serve forever, regenerating only the one artifact whose facts changed. The default is **cache-only** in an `ever.output/`-class gitignored build cache, never the `.ever/` fact tree; **`commit: true`** is the opt-in that writes the artifact into the tree as a clearly-marked generated artifact, reviewable like a lockfile (P10), never the source of truth.

Four invariants bound everything and hold the constitution line: **code is never required** (the native runtime needs none; this engine lies dormant until a code-shaped guest is opted in by token in `ever.yml`); **P1 holds** (a generated artifact is a build artifact, never a fact); **the user may bring code** (an imported real project's hand-authored files are used as-is — the engine fills only the gaps, never clobbers); and a pure-deterministic **export target** (one that emits a single framework artifact by a 1:1 map) is the **deterministic special case** of this one engine, not a separate subsystem. The feature owns the **seam, the per-target required-artifacts manifest contract, the six-step lifecycle, the deterministic-vs-AI decision, the cache/commit/regenerate policy, and the provenance record**. It does **not** own the policy gate (the security feature owns that — it is consumed), the `AgentProvider`/`AgentRuntime` engine the artifacts feed (consumed), the `ProjectLayoutRef` resolver that locates facts (consumed), or each runtime's own validator command (invoked through its public surface, never reimplemented).

## User Scenarios & Testing

### Primary user story

As an author of a code-free Ever Zero data repo (facts in YAML/Markdown, `0` lines of application code) who opts a code-shaped guest runtime in by a single token in `ever.yml`, I want Ever Zero to compile my declarative facts into exactly the source artifacts that runtime requires — deterministically where a 1:1 map exists and by constrained AI generation where it does not — eval-gate every artifact (typecheck + the runtime's own validator), cache it keyed by `(target, dataVersion, seed)` so it is generated at most once per data-version, and run the guest from that build cache — **without ever requiring me to write or commit code, without ever putting generated code in my fact tree, and without ever overwriting code I chose to bring myself** — so that "even a code-shaped runtime is just an opt-in plugin" holds without violating facts-never-code.

### Acceptance Scenarios

1. **Given** a code-free repo with **no** code-shaped guest selected (the default `runtime: native`, or no `runtime:` key at all), **When** the project boots, builds, and serves, **Then** the materialization engine is **never entered** — no artifact is generated, nothing is transpiled, the build cache is untouched, and the repo stays code-free (the native runtime needs zero generated code; invariant 1 / Principle 1).

2. **Given** a code-shaped guest is selected by token in `ever.yml`, **When** the engine runs for that target, **Then** it asks the **target's own** `requiredArtifacts(...)` manifest which artifacts to produce (e.g. an agent module, typed tool modules, channel modules) — the manifest is the target's, not Ever Zero's — and produces exactly those, each at the path the runtime expects (§3.4).

3. **Given** an artifact whose facts map 1:1 to its form (model id, instructions block, MCP server list, sandbox choice, an agent scaffold), **When** the engine generates it, **Then** it uses **deterministic templating with no model call**, and the same facts produce byte-identical output (deterministic case; Principle 3).

4. **Given** a declarative `tools/x.yaml` (or a tool **learned interactively in the `0` CLI chat**) for which no 1:1 template exists, **When** the engine generates the typed tool module the runtime requires, **Then** it uses **constrained AI generation through the existing `AgentProviderRef`** (the same web-render engine), and the output is pinned reproducible by `(target, dataVersion, seed)` and eval-gated (AI case; Principle 3).

5. **Given** a skill in the Agent-Skills `SKILL.md` format anywhere in the resolved layout, **When** the engine materializes the target's skill slot, **Then** the skill is **copied byte-for-byte, zero-translation** — never generated, never AI-touched, never schema-transformed (it is the identical format across the recognized runtimes; per-primitive model §6 skills row).

6. **Given** any produced artifact (deterministic, AI, or copied), **When** it leaves the generate step, **Then** it is branded `Untrusted<T>` and **cannot** be run, cached-as-good, or committed until it clears the eval-gate **and** the policy gate; the brand is a type-level barrier, not advisory (`core/src/agent/output.ts`; Principle 6).

7. **Given** the eval-gate runs on a candidate, **When** it evaluates, **Then** it runs **typecheck (always)** + **the selected runtime's own validator (always)** + an **optional golden eval (required before `commit: true`)** in cheapest-and-most-deterministic-first order, failing fast; only a pass advances the candidate to the policy gate (Principle 3, Principle 6).

8. **Given** an AI-path artifact that fails a gate layer, **When** the engine handles the failure, **Then** it feeds the validator's **verbatim diagnostics back as grounding** and re-generates within a **bounded** retry budget; on exhaustion it falls back to a gated deterministic skeleton, or surfaces a **hard error** — it **never** silently materializes a failing artifact, and every outcome is logged (Principle 5).

9. **Given** a gated artifact is cached on key `(target, dataVersion, seed)`, **When** the same `(target, dataVersion, seed)` is requested again, **Then** the cache **hit** returns the stored, already-gated bytes and the engine runs **zero** of gather/generate/eval-gate — the hot path never regenerates (mirrors `runtime/src/handle.ts:127-128`; Principle 4).

10. **Given** a single source fact is edited (e.g. one `tools/x.yaml`), **When** the engine reconciles, **Then** **only that one artifact's** `dataVersion` changes, its one cache entry misses and re-runs the pipeline, and every other artifact (the agent scaffold, the other tools, every copied `SKILL.md`) stays a hit — regeneration is per-artifact (Principle 4).

11. **Given** a cosmetic fact edit that does not change the canonicalized bytes feeding an artifact (a reordered YAML key, a reflowed comment) — even though the git SHA moved, **When** the engine reconciles, **Then** the artifact's `dataVersion` is **unchanged** and it stays a cache hit (no model call), because `dataVersion` is a content hash of the gathered fact subset, not the commit (Principle 4).

12. **Given** the default cache-only policy (`commit: false`), **When** an artifact materializes, **Then** it is written to an `ever.output/`-class **gitignored** build cache and the runtime is pointed there; **nothing** enters the git tree and **nothing** lands under `.ever/` (Principle 1).

13. **Given** `commit: true` is opted in, **When** an artifact materializes, **Then** it is additionally written into the tree as a **clearly-marked generated artifact** (a `@generated` header banner + `linguist-generated` marker + a `dataVersion`/`seed` line for drift detection), reviewable in a PR like a lockfile, and a **golden eval is required** before that commit — never promoted to the source of truth (Principle 10).

14. **Given** an imported real project whose author hand-wrote some of the artifacts the target needs (e.g. a real tool module already exists), **When** the engine runs, **Then** it uses **their** file as-is and generates **only the missing** artifacts — it never overwrites a user-authored file (invariant 3; Principle 1, Principle 10).

15. **Given** a pure-deterministic export target (the deterministic special case — it emits a single framework artifact by a 1:1 map), **When** the engine produces that artifact, **Then** the materialization is **pure deterministic** (the manifest carries no `ai` entry) yet **still clears the same eval-gate and policy gate** — there is no "trusted because deterministic" shortcut (invariant 4; Principle 6).

16. **Given** any materialized artifact, **When** an operator asks `0 why <artifact>`, **Then** a provenance record answers what produced it (target, strategy, model if AI), from which exact facts (the gather set), at what `seed`/`dataVersion`, which gate layers ran with what verdict, and whether it is `Untrusted` or `Trusted` (Principle 5, Principle 10).

### Edge Cases

- **The same code-free repo is materialized to two targets at once** (e.g. one runtime *and* an export target). Because `target` is in the cache key, the two artifact sets keep independent namespaces and never collide on `(dataVersion, seed)`; switching the selected runtime never serves a stale cross-target artifact.
- **A code-needing guest is selected but its required artifact has no facts to derive from** (e.g. a tool slot with no `tools/*.yaml` and nothing learned). [NEEDS CLARIFICATION: does the engine emit a typed "not yet implemented" deterministic skeleton (honest stub, gate-passing) or surface a hard error that blocks the guest from coming up? The design names the skeleton fallback for AI failure; the no-facts-at-all case is the boundary.]
- **An author hand-edits a committed (`commit: true`) generated file.** The next `dataVersion`-triggered regeneration **overwrites** it — the `@generated DO NOT EDIT` banner says so; the facts are canonical, the committed `.ts` is a snapshot. A file with **no** generated banner is treated as user-authored and is **off-limits** to the engine (invariant 3).
- **An L2 semantic cache recovery for an AI-path artifact.** A recovered semantic candidate is **re-eval-gated before use** — semantic equivalence is not a typecheck guarantee; the cache speeds up generation, never past trust.
- **The runtime's own validator (the L2 command) is not available on the host** (the toolchain is missing). [NEEDS CLARIFICATION: does L2 fail closed — treat an unrunnable validator as a gate failure that blocks materialization — or degrade to L1-typecheck-only with a reported pending status? The honest-seam rule argues for fail-closed-and-report; pinning the exact behavior is deferred.]
- **A bounded AI retry oscillates** (attempt fixes error A and introduces error B and back). The retry budget bound is the termination guarantee; the engine does not detect cycles — oscillation simply exhausts the budget and falls back safely.
- **A prompt-injected fact steers a deterministic template's inputs.** The gate is over the **artifact**, not the **method**, so even the deterministic special case is gated — a steered input cannot smuggle an unsafe artifact through because it was "produced deterministically" (Principle 5, Principle 6).
- **A secret is needed by a generated artifact** (e.g. a channel module). The secret is referenced **by name** (resolved through the secrets provider); a raw secret value is **never** inlined into a generated artifact (Principle 9 — supportive).

## Requirements

### Functional Requirements

- **FR-001**: The feature MUST mint exactly one provider seam, `MaterializationProviderRef` = `defineToken<MaterializationProvider>('ever.materialize')`, minted identically to every existing ref and living beside them — never inside the fixed substrate (Vite, Nitro/h3, the kernel) (§3.1, §3.4; Principle 8 — supportive).

- **FR-002**: A `MaterializationProvider` MUST expose `requiredArtifacts(target)` returning the target's required-artifacts manifest, and the manifest MUST be **declared by the target** (its runtime plugin), not hard-coded in core — the seam dispatches to the registered implementation (§3.4.1).

- **FR-003**: Each manifest entry (an `ArtifactSpec`) MUST carry at least the `path` where the runtime expects the artifact, its `kind` (e.g. agent / tool / channel / skill / export), and its generation strategy a-priori default (`deterministic` | `ai` | `copy`); the strategy is confirmed or escalated per artifact at generate time.

- **FR-004**: A `MaterializationProvider` MUST expose `materialize(facts, target)` (per the resolved layout and a `dataVersion`/`seed`) that produces the runtime's required artifacts, and its return MUST be branded **`Untrusted<T>`** — born untrusted, never run/cached-as-good/committed until the policy gate clears the brand (§3.4.1; `core/src/agent/output.ts`; Principle 6).

- **FR-005**: The engine MUST run the six-step pipeline per artifact in order: **(1) select target / read manifest → (2) gather facts → (3) generate → (4) eval-gate → (5) cache → (6) materialize / optionally commit**, with **regenerate-on-change** closing the loop.

- **FR-006**: Facts MUST be located by the proposed `ProjectLayoutRef` (the resolved per-concept locations, `.ever/` default, the recognized convention layouts as-is) and grounded with provenance by the existing `GroundingProviderRef` — the **same** grounding the web render uses; there MUST be no second fact store (gather=ground row; Principle 5).

- **FR-007**: The generate step MUST use **deterministic templating (no model call)** where a 1:1 map from facts to the artifact form exists, and **constrained AI generation through the existing `AgentProviderRef`** where it does not; the AI path MUST be the same constrained-decoding web-render engine, pinned reproducible by `(target, dataVersion, seed)` (Principle 3).

- **FR-008**: Skills in the Agent-Skills `SKILL.md` format MUST be **copied byte-for-byte, zero-translation** — never generated, never AI-processed, never schema-transformed (they are the identical format across the recognized runtimes; the single largest free interop win) (free-win; per-primitive model §6 skills row).

- **FR-009**: The eval-gate MUST run, in cheapest-first order: **L1 typecheck (always)**, **L2 the selected runtime's own validator (always)** invoked through that runtime's **public surface only** (never by reimplementing or importing its internals), and **L3 an optional golden eval (required before `commit: true`)**; a later layer MUST NOT run if an earlier one failed (Principle 3).

- **FR-010**: A passing eval-gate MUST NOT itself strip `Untrusted`; the candidate MUST additionally pass the **policy gate** (the security feature's `gate()`), and only the conjunction of an eval pass **and** a policy pass clears the brand so the artifact may run / cache / commit. Both the deterministic and AI paths clear the **identical** two gates — no per-strategy exemption (Principle 6).

- **FR-011**: On any gate failure the engine MUST **never** silently materialize the failing artifact. It MUST take exactly one of, in fixed preference order: (1) **bounded** AI retry feeding the validator's **verbatim diagnostics back as grounding**; (2) fall back to a deterministic skeleton **that itself re-enters the gate**; (3) surface a **hard error** so the guest does not come up — and it MUST log every outcome to the existing journal/state surfaces (Principle 5).

- **FR-012**: The AI retry budget MUST be **bounded** (no unbounded regenerate loop); each attempt's verdict MUST be recorded in provenance so the correction trail is reviewable (Principle 10).

- **FR-013**: The cache MUST be keyed on **`(target, dataVersion, seed)`**, MUST reuse the existing two-layer `CacheProviderRef` machinery (not a new cache), and MUST include `target` so materializations of the same facts to different targets do not collide; the hot path MUST NOT regenerate on a hit (Principle 4).

- **FR-014**: `dataVersion` MUST be a **content hash of the gathered fact subset** for that artifact, **not** a git SHA; two commits that leave an artifact's inputs untouched MUST produce the same `dataVersion` (a hit) (Principle 4).

- **FR-015**: The cache key, `dataVersion`, and regeneration MUST be **per-artifact**: editing one fact MUST invalidate only the artifacts it feeds; every unaffected artifact MUST stay a hit (Principle 4).

- **FR-016**: A cache **hit** MUST return the stored, already-gated bytes and skip both generate (step 3) and eval-gate (step 4); only an L2 **semantic** recovery (AI-path only) MUST be **re-eval-gated before use** (Principle 4, Principle 6).

- **FR-017**: The **default** write location MUST be an `ever.output/`-class **gitignored** build cache (a configurable output folder); the runtime MUST be pointed at the build cache; **no** generated code MUST land under `.ever/` (the fact namespace) (Principle 1).

- **FR-018**: The build-cache output folder MUST be **configurable** in `ever.yml` (a `materialize.output` / codegen-out-dir key, defaulting to an `ever.output/`-class gitignored dir) (Principle 1).

- **FR-019**: `commit: true` MUST be an **opt-in** (default `false`) that writes the artifact into the tree as a **clearly-marked generated artifact** — a `@generated` header banner, a `linguist-generated` `.gitattributes` marker, and a machine-checkable `dataVersion`/`seed` line for drift detection — reviewable in a PR like a lockfile, and a **golden eval MUST be required** before the commit lands (Principle 10).

- **FR-020**: A committed generated artifact MUST **never** be the source of truth: the facts are canonical, the committed artifact is a regenerable snapshot; a hand-edited committed artifact MUST be **overwritten** by the next `dataVersion`-triggered regeneration; a file with **no** generated marker MUST be treated as user-authored and left untouched (invariant 3; Principle 1, Principle 10).

- **FR-021**: Regenerate-on-change MUST be the **same loop as pages + cache + promotion**: a fact edit bumps a per-artifact content-addressed `dataVersion`, the version misses the cache, the miss triggers generate + eval-gate, and the result is cached and (optionally) committed — no new subsystem (Principle 4, Principle 10).

- **FR-022**: Every materialized artifact MUST carry a **provenance record** (target, strategy, the exact source facts / gather set, `seed`, `dataVersion`, model if the AI path, the gate verdict per layer, and `Untrusted`/`Trusted` status), recorded alongside the cache entry and to `.ever/state.json`, and surfaced by a proposed `0 why <artifact>` (Principle 5, Principle 10).

- **FR-023**: The engine MUST be entered **only** when a code-shaped guest is selected by token in `ever.yml`; the default (`runtime: native`, or no `runtime:` key) MUST short-circuit **above** the engine so the native, code-free, creds-free, OSS-default path runs unchanged (invariant 1; Principle 1, Principle 4).

- **FR-024**: A generated artifact MUST be categorically a **build artifact, never a fact** (P1 holds): the data repo continues to hold only declarative YAML/Markdown; the generated artifact is downstream of those facts and lives outside the fact tree (invariant 2; Principle 1).

- **FR-025**: The engine MUST **use the user's code when present and generate only what is missing** — there is no "Ever Zero overwrites your code" mode; an imported real project's hand-authored artifacts are used as-is (invariant 3; Principle 1, Principle 10).

- **FR-026**: A pure-deterministic export target MUST be the **deterministic special case** of this **one** engine — its manifest carries no `ai` entry, it is produced by pure templating, and it is **still** eval-gated + policy-gated; the feature MUST NOT build a separate deterministic-adapter subsystem alongside the AI engine (invariant 4; Principle 6).

- **FR-027**: The cache/materialize/commit/regenerate behavior MUST be driven by a **declarative** `ever.yml` `materialize:` block (all keys optional with sane defaults, secrets **by name**), never an imperative hook or an `ever.config.ts` (Principle 1, Principle 9 — supportive).

### Non-Functional Requirements & Constraints

- **NFR-001 (facts-never-code, code-never-required — Principle 1)**: The native runtime needs zero generated code and the engine never runs on the default path; generated code is a build artifact outside `.ever/`; the data repo always reads "like a description of the business, not a codebase." A materialization feature that made code mandatory for **any** project would violate this and cannot land (invariants 1–2).

- **NFR-002 (deterministic output — Principle 3)**: The AI path is probabilistic *planning*; the *output* is pinned deterministic by `(target, dataVersion, seed)` and eval-gated, so the same facts yield the same bytes — identical to the render pipeline's determinism recipe. The deterministic special case is byte-for-byte by construction.

- **NFR-003 (cache-first — Principle 4)**: The engine is a **miss-path** mechanism only — the cache probe precedes generate **and** eval-gate; a hit runs zero generation; generation is the exception paid once per `(target, dataVersion, seed)`. The block does nothing at all on the native default path.

- **NFR-004 (grounded, never execute injected instructions — Principle 5)**: Facts are gathered with provenance via the same `GroundingProviderRef` the web render uses; the gate is over the **artifact**, not the **method**, so a prompt-injected fact cannot smuggle an unsafe artifact through even the deterministic path; the correction loop feeds the validator's error, never untrusted instructions.

- **NFR-005 (Untrusted + policy gate before execution — Principle 6)**: Output is born `Untrusted<T>`; the **only** path to a runnable/committable artifact is through the policy gate that strips the brand, on top of the eval-gate. Even the typecheck/validate build steps run behind the `ever.yml` sandbox boundary (default `node:vm`, `egress: deny`); generated code is never executed un-gated, and "executed" includes the build graph that compiles it (Principle 6).

- **NFR-006 (reviewable, reversible, eval-gated — Principle 10)**: Generation always passes the eval-gate; a committed artifact is reviewable like a lockfile (`git diff`/`revert`/`blame`), carries its provenance, and is regenerated from facts; the correction trail and gate verdicts are recorded so a shipped artifact can be *proven* trusted after the fact, not merely enforced.

- **NFR-007 (modularity-first / vendor-free — Principle 8, supportive)**: The seam depends only on **interfaces** — `GroundingProviderRef`, `CacheProviderRef`, `AgentProviderRef`, the policy gate, `ProjectLayoutRef` — and each runtime's validator is invoked through its **public surface only**; the engine never vendors or reimplements a guest runtime's validity rules or code.

- **CON-001 (packaging)**: The seam and engine are **core machinery** added additively to `@ever-zero/core` (the contract + `Untrusted` reuse) and `@ever-zero/runtime` (the pipeline, mirroring the render hot path); each guest runtime / export target **registers** an implementation against the seam from its own opt-in plugin (`@ever-zero/plugin-runtime-*`, the export-adapter packages). No existing package is removed or broken; the seam is additive to the kernel's existing provider mechanism (§3.1; §9).

- **CON-002 (relationship to existing features)**: This feature **owns** the seam, the manifest contract, the six-step lifecycle, the deterministic-vs-AI split, the cache/commit/regenerate policy, and the provenance record. It **consumes, never re-implements**: the policy gate + sandbox (the security feature), the `AgentProvider`/`AgentRuntime` engine the artifacts feed, the `ProjectLayoutRef` resolver + `GroundingProviderRef`, the `CacheProviderRef`, and each runtime's own validator command. The eval-gate **strictness raised by risk tier** is consumed from the compliance feature as an input, not defined here (CON-001).

### Key Entities

- **`MaterializationProviderRef` / `MaterializationProvider`** — the one proposed seam and its contract: `requiredArtifacts(target)`, `materialize(facts, target) → Untrusted<…>`, `cacheKey(target, dataVersion, seed)`. The single attachment point every runtime/export target registers against (§3.4).

- **Target / `TargetRef`** — the selected runtime or export target a materialization is for (a code-shaped guest runtime, or an export adapter). Disambiguates the cache namespace; the manifest and validator are per-target.

- **Required-artifacts manifest / `ArtifactSpec`** — the target's declaration of which artifacts it needs: each entry's `path`, `kind`, generation `strategy` a-priori default, and the source facts that feed it. The production contract for the engine and the recognition contract for `ProjectLayoutRef`.

- **Generation strategy** — the per-artifact decision: `copy` (Agent-Skills `SKILL.md`, verbatim), `deterministic` (1:1 template, no model call), or `ai` (constrained AI generation through `AgentProviderRef`). The deterministic-vs-AI split is the keystone idea.

- **`MaterializedArtifact`** — a produced artifact: its `ArtifactSpec`, the generated bytes, and a `generated: true` mark (never a fact). Born `Untrusted`.

- **`Untrusted<T>` brand** — the type-level construction barrier the produced artifact carries until the policy gate clears it; reused verbatim from the agent's `Output = Untrusted<OutputPayload>`.

- **Eval-gate** — the layered, ordered correctness gate: L1 typecheck (always) → L2 the runtime's own validator (always) → L3 golden eval (before commit). Distinct from, and sequenced before, the policy gate.

- **Cache key / `dataVersion`** — the materialization cache key `(target, dataVersion, seed)`; `dataVersion` a content hash of the gathered fact subset (not a git SHA), per artifact.

- **Build cache** — the `ever.output/`-class, gitignored, configurable output folder where uncommitted artifacts live and from which the runtime is launched; never `.ever/`.

- **Commit mode** — the `commit: true` opt-in that writes a clearly-marked generated artifact (banner + `linguist-generated` + drift line) into the tree, reviewable like a lockfile, golden-eval-required, never the source of truth.

- **Provenance record** — the machine- and human-readable answer to "what produced this, from what, with which gate verdict" — target, strategy, source facts, `seed`/`dataVersion`, model (if AI), gate layers/verdict, `Untrusted`/`Trusted` status — surfaced by `0 why <artifact>`.

- **The four invariants** — code never required (HARD RULE); P1 holds (generated artifact is a build artifact); the user may bring code; a pure-deterministic export target is the deterministic special case of one engine.

## Out of Scope

- **The policy gate and the sandbox** — banned-pattern analysis, allowlists, SRI pinning, the `node:vm`/Worker/WASM execution boundary, `egress: deny`. Owned by the security feature; the eval-gate **reacts to** the policy gate's verdict and **runs inside** the sandbox, it does not implement either.
- **The engine the artifacts feed** — the `AgentProviderRef` (v1) / proposed `AgentRuntimeRef` (v2) lifecycle (boot/attach/run, sessions, channels, schedules). Materialization is the step *before* the engine runs; it feeds the engine, it is not the engine.
- **`ProjectLayoutRef`** — the dual/multi-layout recognition (`.ever/` default, the recognized convention layouts as-is, the `ever.yml layout:` override, precedence + logging). Owned by the layout feature; materialization consumes the resolved fact locations.
- **The `GroundingProviderRef` and the `CacheProviderRef`** — owned elsewhere; the engine reuses both, it does not define grounding or the cache machinery.
- **Each runtime's own validator command** — the L2 command (the selected runtime's own validity check, run through its public CLI/build surface) is owned by that runtime; this feature owns only the **invocation wiring** that shells out to it through its public surface and folds the verdict in. It never reimplements a runtime's validity rules.
- **The risk-tier model and the `risk_tier → gate-mode` mapping** — owned by the compliance feature; the eval-gate consumes the mapping as a strictness input (a `high`/`critical` tier can make golden mandatory regardless of `commit`), it does not define the tiers.
- **The per-runtime concrete wirings** — which exact slots each guest's manifest names, the launch invocations (in-process vs service vs loader), and the `runtime:` vs granular `providers:` spelling — owned by the per-runtime plugin features; this feature fixes the seam, lifecycle, and policy they all share.
- **The hosted regenerate loop's Platform plumbing** — the watch `classify()/decide()` + re-bake wiring that drives regenerate-on-change for hosted repos. Owned by the hosted-execution feature; this spec defines the local loop and the `dataVersion`-drift contract it ties into.
- **The HOW** — the exact template language, the constrained-decode kit per artifact, the precise build-cache directory name, the retry-budget number, the provenance serialization format, and the `0 why` rendering — deferred to the plan.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to the design, or a Constitution principle — no invented behavior and no invented section numbers.
- [ ] The feature is **native-phrased throughout**: no external runtime / framework / vendor product names appear; every capability is described as a native Ever Zero feature in generic terms.
- [ ] There is exactly **one** seam (`MaterializationProviderRef`) and **one** engine with two modes (deterministic + AI) — not a separate deterministic-adapter subsystem (invariant 4).
- [ ] The deterministic-vs-AI split is specified: deterministic templating (no model call) where a 1:1 map exists; constrained AI generation through `AgentProviderRef` where not; Agent-Skills `SKILL.md` copied verbatim.
- [ ] Every produced artifact is born `Untrusted` and clears the eval-gate **and** the policy gate before run/cache/commit; both modes clear the identical two gates (no per-strategy exemption).
- [ ] The eval-gate is layered/ordered: typecheck (always) + the runtime's own validator (always, via its public surface) + golden (before commit); a failing layer never silently materializes.
- [ ] The cache key is `(target, dataVersion, seed)`; `dataVersion` is a content hash (not a git SHA), per artifact; a hit skips generate + eval-gate.
- [ ] Default is cache-only in a configurable, gitignored `ever.output/`-class build cache (never `.ever/`); `commit: true` is opt-in, golden-required, marked, reviewable like a lockfile, never the source of truth.
- [ ] The four invariants are explicitly honored: code never required; P1 holds (build artifact, not fact); the user may bring code; a pure-deterministic export target = the deterministic special case.
- [ ] Scope is held to the seam + manifest contract + six-step lifecycle + cache/commit/regenerate + provenance; the policy gate, sandbox, engine, layout resolver, grounding, cache machinery, and each runtime's validator are consumed, not re-implemented.
- [ ] OSS-only / additive: the native default path is preserved; the engine lies dormant unless a code-shaped guest is opted in; nothing existing is removed or broken.
- [ ] Constitution Principles 1, 3, 4, 5, 6, 10 are explicitly honored.
- [ ] All `[NEEDS CLARIFICATION]` items are listed below and are genuine gaps, not avoidable omissions.

## Clarifications

- [NEEDS CLARIFICATION: **No-facts-to-derive-from for a required artifact.** When a selected guest's manifest requires an artifact (e.g. a tool module) for which the repo provides no source facts at all, does the engine emit a typed honest "not yet implemented" deterministic skeleton that passes the gate, or surface a hard error that blocks the guest from booting? The design names the deterministic-skeleton fallback for AI *failure*; the no-facts-at-all case is the boundary and is not yet pinned.]
- [NEEDS CLARIFICATION: **Missing L2 validator toolchain.** When the selected runtime's own validator command is not installed on the host, does L2 fail closed (treat the unrunnable validator as a gate failure that blocks materialization) or degrade to L1-typecheck-only with a reported pending status? The honest-seam rule (never silently fake a capability) argues for fail-closed-and-report; the exact degradation contract is deferred.]
- [NEEDS CLARIFICATION: **Final `ever.yml` spelling — `runtime:` sugar vs granular `providers:`.** The design uses a top-level `runtime: <guest>` as sugar; the design §3.6 uses granular `providers: { agent, materialize, channel }`. Both are proposed; whether the host parser canonically expands `runtime:` into the granular `providers:` selection (and where that expansion lives) is settled by the per-runtime features, not here.]
- [NEEDS CLARIFICATION: **L2 semantic cache layer — ship in v1 or defer.** The L1 exact layer delivers "never regenerate"; the optional L2 semantic layer (reuse a prior AI generation when the *meaning* of inputs is unchanged, then re-gate) is conservative and advisory. Whether the v1 materialization cache ships only L1 or also the L2 semantic recovery is unresolved.]
- [NEEDS CLARIFICATION: **Build-cache eviction policy.** The build cache is keyed per `(target, dataVersion, seed)` and snapshots accumulate as facts evolve; the eviction/retention policy for stale snapshots (size cap, age, keep-last-N) is not specified and is deferred to the plan.]
