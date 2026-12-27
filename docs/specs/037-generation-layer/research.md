# Research: Generation / materialization layer (`MaterializationProviderRef`)

**Spec**: ./spec.md · **Repo**: ever

> Phase 0 research for feature `037-generation-layer`. Each decision is stated as
> **Decision / Rationale / Alternatives considered**. The keystone capability: a native
> `MaterializationProviderRef` that compiles declarative facts into a selected runtime's
> required artifacts (including code) **on demand** — deterministic templating where a 1:1
> map exists, constrained AI generation (the web-render engine) where not — eval-gated,
> `Untrusted` until the policy gate clears it, cached by `(target, dataVersion, seed)`,
> cache-only by default with opt-in commit, regenerated on fact change. Generation fires
> only when a code-shaped runtime/target is selected in `ever.yml`; the native runtime
> needs zero generated code. Design refs: the design (the generation
> layer; the runtime seams); Constitution Principles 1, 3, 4, 6, 8, 9, 10.
> Anything not yet in the repos is marked **(proposed)**.

## 1. One generation seam, minted natively beside the existing refs

**Decision.** Introduce exactly **one** new provider seam, `MaterializationProviderRef`
(proposed), minted with the same `defineToken<MaterializationProvider>('ever.materialize')`
pattern the existing refs use (`packages/plugin/src/tokens.ts`). Every materialization
**target** — each code-shaped runtime plugin and each export adapter — registers a
`MaterializationTarget` against this one seam. Exactly one materialization provider wins per
environment, resolved once at boot by `@ever-zero/kernel`.

**Rationale.** A second, parallel "codegen subsystem" would duplicate grounding, caching,
and the policy gate, and would put a code generator outside the kernel's resolve/least-
privilege discipline. One seam keeps generation a swappable plugin (Principle 8), selected
by token in `ever.yml` (Principle 9), and lets three very different target shapes (a whole
service tree, a few modules, a single artifact) share one uniform descriptor type — only
the manifest differs per target. It is additive: the seam lives *beside* the existing refs,
never inside the fixed substrate (Vite, Nitro/h3, the kernel).

**Alternatives considered.**
- *Per-runtime bespoke compilers.* Rejected — N generators means N grounding paths and N
  gates; the one-seam model is the additive, swappable choice the Constitution already
  implies for "the agent framework" (Principle 8).
- *Fold generation into `AgentProviderRef`.* Rejected — materialization is the step *before*
  an engine runs; it *feeds* `AgentProviderRef` (v1) / the proposed `AgentRuntimeRef` (v2),
  it is not the request handler. Mixing the two would muddy "the Agent is the handler"
  (Principle 2).
- *No seam; a CLI-only codegen command.* Rejected — generated code must be cached, gated,
  and regenerated on the same lifecycle as a render; that belongs behind a resolved provider,
  not a one-shot command.

## 2. Reuse the web-render engine — do not grow a second generator

**Decision.** The generation pipeline is the **same engine** that renders the web, pointed
at a code output. The six materialization steps map one-to-one onto the runtime's
`route → ground → constrain → project` flow plus cache and promotion: select target ≈ route,
gather facts ≈ ground, generate ≈ constrain/project, eval-gate ≈ the `Output` policy gate,
cache ≈ the two-layer tiers, materialize/commit ≈ deploy/promotion. The AI path is
`AgentProviderRef.generate` with a TypeScript-typed `outputSchema` and a code-shaped
`target` in `providerOptions`; it drains through the same `collectAgentStream`
(`runtime/src/providers.ts:255`) the runtime already uses on a cache miss
(`runtime/src/handle.ts:127-128`, `if (!ctx.hit) ctx = await stages.generate(ctx)`).

**Rationale.** Reusing the render pipeline is what makes this buildable today rather than a
parallel research project: grounding with provenance (Principle 5), constrained decoding to
a typed shape with determinism per seed (Principle 3), the `Untrusted<T>` brand + policy
gate (Principle 6), and data-version-keyed caching (Principle 4) already exist and are
REAL-tested. Generation gets those safety properties by reusing the types, not by
re-deriving them. It is also the *containment* argument: a guest target never redefines
grounding, caching, or the gate — it receives artifacts that already passed Ever Zero's
discipline.

**Alternatives considered.**
- *A dedicated template/codegen library (e.g. a string-template engine + an ad-hoc model
  call).* Rejected — it would not inherit the `Untrusted`/gate law or the cache key, and
  would drift from the render path's guarantees.
- *AST-based program synthesis.* Rejected as the default — overkill for the artifact shapes
  in scope (typed tool modules, agent-entry skeletons), and not reusable from the existing
  render engine. The constrained-decode-to-typed-schema path covers the cases at hand;
  AST tooling can be a future provider behind the same seam.

## 3. The deterministic special case vs the AI general case — one rule, per artifact

**Decision.** Step 3 (generate) makes **one mechanical decision per artifact**: *does a 1:1
fact→artifact map exist?* If yes → **deterministic templating** (a pure function `facts →
artifact`, no model call, no seed). If no → **constrained AI generation** (the web-render
engine, pinned by seed, eval-gated). A third trivial mode, `copy`, byte-copies an artifact
verbatim (used for skills, see Decision 4). The decision is per *artifact*, never per
runtime; a single target materialization runs the rule many times.

**Rationale.** Most of a materialization is transcription — a model string becomes a model
field, an instructions blob becomes an instructions string, a schedule entry becomes a
schedule module — and transcription must never spend a model call (or a seed, or a golden
eval). Biasing toward determinism keeps the AI surface small (only genuine code synthesis,
i.e. tool *bodies* and agent entries), makes most output reproducible for free, and runs the
expensive path only where it earns its cost. The deterministic mode is the generalization of
the export-adapter idea: a pure deterministic renderer is the subset of the engine where the
map is total.

**Alternatives considered.**
- *Always use the AI path for uniformity.* Rejected — wasteful, non-reproducible without a
  pinned seed, and needlessly enlarges the eval/gate surface; violates the "deterministic
  output" spirit of Principle 3.
- *Always use templates.* Rejected — impossible for the hard case: there is no fixed table
  from "a tool's input/output schema + a learned behavior" to an idiomatic typed
  implementation body. That genuinely needs constrained generation.
- *A separate deterministic adapter subsystem alongside the AI generator.* Rejected — that
  is two engines. The binding invariant is **one** engine with two modes (plus `copy`) on
  one seam, sharing gather, eval-gate, cache, and materialize.

## 4. Skills are gathered but never generated — the zero-translation free win

**Decision.** Instruction/skill modules in the recognized portable skill format
(`SKILL.md`) are **gathered then copied byte-for-byte** to every target; they are never
routed to the AI path. The descriptor kind is `skill-copy` with `generatorHint: 'copy'`, a
hard zero-translation guarantee; the whole skill directory (including bundled scripts/assets)
is copied as-is.

**Rationale.** The portable skill format is identical across the native runtime and every
code-shaped guest, so there is nothing to translate. Copying is the cheapest, most reliable
artifact in the pipeline; it never widens a target's AI surface, never counts toward
generation cost, and is never a source of generation error. A `skill-copy` descriptor's
`dataVersion` is just that file's hash, so a skill edit re-copies only that one skill.

**Alternatives considered.**
- *Regenerate skills per target.* Rejected — pure waste and a needless error source; the
  format is already universal.
- *Reference skills by path instead of copying.* Rejected for the materialized tree — the
  guest's own toolchain expects the skill files in its slot; copying keeps the materialized
  tree self-contained and the layout the runtime expects intact.

## 5. Per-artifact `dataVersion` (content hash of *that artifact's* fact subset)

**Decision.** `dataVersion` (proposed) is the content hash over **exactly the facts a single
artifact depends on** (its `sourceFacts` subset of the gathered `FactBundle`), folding in
the artifact `kind` and `generatorHint` — **not** a hash of the whole repo and **not** the
git SHA. Facts are normalized (LF-only, trimmed) before hashing; `sourceFacts` are sorted so
key reordering does not change the hash.

**Rationale.** A per-artifact hash gives **locality**: editing one tool's YAML invalidates
that one tool's artifact and nothing else, so regeneration is surgical (one model call, not
the whole project) and the cache stays hot for everything unaffected. Folding `kind`/`hint`
in means a genuine behavior change (e.g. flipping a descriptor `deterministic → ai`)
correctly regenerates even when facts are unchanged. Normalization makes the hash stable
across cosmetic diffs (CRLF churn, trailing whitespace) — the same hygiene discipline the
operator playbook warns about for secrets. The git SHA is the wrong unit: two commits that
leave an artifact's inputs untouched must produce the same `dataVersion` (a hit).

**Alternatives considered.**
- *Whole-repo hash.* Rejected — silently correct but regenerates everything on any edit; the
  per-artifact subset is mandatory for cheap regeneration.
- *Git commit SHA as the version.* Rejected — a cosmetic fact edit (a comment) moves the SHA
  but not the artifact's inputs; keying on SHA would re-run the model needlessly. The SHA can
  *nominate* candidates (hosted watch loop); `dataVersion` makes the final hit/miss call.

## 6. Cache key `(target, dataVersion, seed)`; reuse `CacheProviderRef`; hot path never regenerates

**Decision.** Adopt the cache key **`(target, dataVersion, seed)`**,
implemented on the existing two-layer `CacheProviderRef` machinery — no new cache. `target`
disambiguates so the same facts materialized to two different targets do not collide. The
probe mirrors `runtime/src/handle.ts`'s `if (!ctx.hit)`: **a hit skips both generate (step
3) and eval-gate (step 4)** — there is nothing to typecheck or validate when the bytes were
already cached and gated when first produced. Layer 1 is exact (content-addressed by the full
key); Layer 2 is an optional semantic layer for AI-path artifacts only, and an L2 recovery is
**re-eval-gated** before use (the cache speeds up generation, never trust).

**Rationale.** AI codegen of a typed module is expensive (a model call + typecheck + the
runtime's build). The cache pays that once per `(target, dataVersion, seed)`; every later
boot/serve/request reads cached bytes; regeneration fires only when the artifact's own facts
change. This is the exact economic argument and machinery as the render tiers keyed on
`(intent, data-version, seed)` (Principle 4).

**Alternatives considered.**
- *Key on `(dataVersion, seed)` without `target`.* Rejected — two targets of the same facts
  (e.g. a service tree vs a single export artifact) would collide.
- *A bespoke materialization cache.* Rejected — duplicates `CacheProviderRef`; violates
  additive/reuse. The two-layer machinery already exists and is tested.
- *No seed in the key.* Rejected — without a pinned seed the AI path is non-reproducible and
  uncacheable; the seed is what makes "generated code = build artifact" operationally true.

## 7. Eval-gate: typecheck + the runtime's own validator ALWAYS; golden eval before commit

**Decision.** Adopt the strictness policy: a **layered, ordered** gate —
**L1 typecheck** (always block) → **L2 the runtime's own validator** (always block) → **L3
golden eval** against recognized calibration cases (required before `commit: true`, raised by
risk tier). The artifact is born `Untrusted<T>` and stays so through an `EvalPass`; only the
**policy gate** (`core/src/policy/gate.ts`) clears the brand. The override surface can make
the gate *stricter* (e.g. golden always) but cannot turn L1/L2 *off* — raise the floor, never
remove it. L2 invokes the runtime's **real upstream validator** through its public CLI
surface only — Ever Zero never reimplements a runtime's validity rules (modularity-first).

**Rationale.** Cheapest-and-most-deterministic-first makes the gate fail fast and feed the
most precise error back to the bounded-retry path. L1 (typecheck) is fully deterministic and
gives exact file/line diagnostics — the best possible retry grounding. L2 is the runtime's
authoritative verdict on its own artifact (structural rules tsc cannot express). L3 is
calibration, not proof, so it is reserved for the higher-stakes `commit` decision. The two
distinct gates compose: eval proves *correct*, policy proves *safe*; the `Untrusted` brand is
cleared only by the conjunction (Principles 3 and 6).

**Alternatives considered.**
- *A single typecheck gate.* Rejected — a well-typed artifact can still fail the runtime's
  own discovery/build; L2 is required.
- *Always run golden.* Rejected as the default — high cost (model-in-loop); reserved for
  `commit` and for high/critical risk tiers, which raise it.
- *Reimplement each runtime's validator in Ever Zero.* Rejected — that vendors a runtime's logic;
  invoke the real upstream validator and treat its verdict as ground truth.
- *Trust deterministic output by construction (skip the gate for templated artifacts).*
  Rejected — the gate is over the *artifact*, not the *method*: the gathered facts may have
  been steered by injected data (Principle 5) and a template is code that can drift, so the
  deterministic path is gated exactly like the AI path.

## 8. Bounded retry with the validator's error as grounding; never silently ship a failure

**Decision.** On a gate reject, the orchestrator takes one of exactly three actions in fixed
preference order: (1) **retry the AI path** with the verbatim diagnostics fed back as
grounding, up to a **bounded** `maxRetries`; (2) **fall back to a gated deterministic
skeleton** (which itself re-enters the gate); (3) **surface a hard error**. A failing
artifact is **never** cached as good, run, or committed. Every outcome is logged to
`.ever/journal/` (human narrative) and `.ever/state.json` (machine outcome).

**Rationale.** Feeding the compiler/validator error back turns each gate layer into a
corrective signal (a closed loop in the spirit of Principle 10), which is why the gate is
ordered most-precise-first. The budget is bounded because a probabilistic generator that
cannot satisfy a deterministic check after N tries will not on N+1, and each attempt costs a
model call plus a full gate run. The "never silently materialize" rule is the operational
form of Principles 1, 3, and 6 at once.

**Alternatives considered.**
- *Unbounded retry.* Rejected — an infinite regenerate loop with real per-attempt cost.
- *Best-effort "ship it anyway".* Rejected outright — a direct violation of the trust law; no
  such code path exists.
- *Fail hard with no retry.* Rejected as the default — wastes the highest-quality corrective
  signal (the exact diagnostic); retry-with-error-grounding is strictly better, bounded.

## 9. Cache-only by default; `commit: true` opt-in writes a marked, reviewable artifact

**Decision.** Default is **cache-only**: uncommitted artifacts live in a
`ever.output/`-class, **gitignored** build cache — **never** under `.ever/`. `commit: true`
is the opt-in that writes the artifact **into the tree as a clearly-marked generated
artifact**, reviewable in a PR like a lockfile (Principle 10), and **never the source of
truth** (Principle 1). A committed artifact carries three redundant markers (a header banner
with its provenance, a `.gitattributes` `linguist-generated` entry, and a path/segment
convention) plus a generation manifest entry (proposed `.ever/generated.json`); a hand-edit
of a committed generated file is overwritten on the next `dataVersion`-triggered regen and is
caught as drift like a stale lockfile.

**Rationale.** The safe default touches version control not at all — the repo stays
facts-only, generated code lives in a gitignored cache, the runtime consumes it from there,
and Principle 1 is not even at risk. Committing is a *stronger promise* (it enters history,
is reviewed, can be deployed from the tree), so it earns the *stronger* gate (golden eval)
and the marker discipline. Putting generated code under `.ever/` would make it look like a
fact to the hosted watch classifier and risk an author committing it — so the build cache is
a sibling, gitignored dir.

**Alternatives considered.**
- *Always commit.* Rejected — defeats facts-never-code-by-default and the OSS-default
  posture; commit must be a deliberate opt-in.
- *Cache under `.ever/cache/`.* Rejected — `.ever/` is the fact namespace the watch
  classifier treats as structural; a sibling `ever.output/`-class dir keeps the fact repo
  pristine.
- *Single marker (banner only).* Rejected — three independent markers are belt-and-suspenders
  so no human, no GitHub diff view, and no glob/tool can mistake the file for source.

## 10. Configurable output folder; default native + no codegen; secrets by name

**Decision.** The generated-artifact location is configurable in `ever.yml` via
`runtime.codegen.outDir` (proposed), defaulting to a gitignored
`ever.output/`-class build cache (e.g. `.ever-build/`). The entire materialization config
block is **declarative YAML, all keys optional with sane defaults**; the model credential for
the AI path is referenced **by name** under `secrets:` (Principle 9), never inlined.
**Omitting a code-shaped `runtime:`/target selection means none of it runs** — the
code-free, creds-free, OSS-native default path.

**Rationale.** A configurable folder lets a project place generated output where its build
expects without touching the fact tree (Principle 1 stays safe). Declarative-only config is
mandated by Principle 1 ("declarative YAML, never an `ever.config.ts`"). Defaulting to native
+ no codegen makes the engine an opt-in capability, never a tax — the HARD RULE that code is
never *required* (Principle 1 / the code-never-required rule) and OSS-only defaults both hold.

**Alternatives considered.**
- *A fixed, non-configurable output dir.* Rejected — projects have different build layouts;
  The design makes it an `ever.yml` knob.
- *Inline the model key in `ever.yml`.* Rejected — violates Principle 9 (secrets by name
  only, never stored in `ever.yml`).
- *Default to generating for a guest target.* Rejected — would break code-never-required and
  OSS-only defaults; generation must lie dormant until opt-in.

## 11. Provenance + `0 why` for generated artifacts

**Decision.** Every generated artifact carries a **provenance record** (proposed): `target`,
`artifact` path, `dataVersion`, `seed`, `path` (`det`|`ai`), `generator` (template id or
model ref), `sourceFacts`, `validators` (the gate results), optional `learnedInChat`,
optional `fidelity` (export adapters only), `status` (`Untrusted`|`Trusted`), `timestamp`.
It is stored as a cache-entry sidecar always, and additionally as a file header banner + a
generation-manifest entry when committed. The existing `0 why` verb is **extended** (not a
new verb) with a branch that, pointed at a generated artifact, reads and renders its
provenance — the codegen analogue of explaining a rendered page.

**Rationale.** Provenance is what makes the determinism (Principle 3), reviewability
(Principle 10), and trust (Principle 6) *checkable* rather than merely asserted. Extending
`0 why` (additive) reuses the explainability surface operators already know; dispatch is by
argument (a content path → the page explainer; a generated-artifact path → the new branch).

**Alternatives considered.**
- *No provenance.* Rejected — a committed generated artifact a reviewer sees must answer "why
  is this here and how do we know it's good"; without provenance the gate is enforced but not
  auditable.
- *A new `0 explain-codegen` verb.* Rejected — additive-but-redundant; `0 why` is the same
  "explain a rendering" idea over a `.ts` instead of HTML.

## 12. User-brought code is never overwritten — generation fills only gaps

**Decision.** When an imported project already contains a hand-written file that satisfies a
manifest slot, the engine **uses theirs verbatim and generates nothing** for that slot. The
manifest is a **gap list, not a clobber list**; generated files are distinguished from
user files by the header banner (no banner → user-authored → off-limits). A `sourceFacts`
ref must always point at a *fact* (YAML/MD/learned-tool record), never at code; a descriptor
whose `sourceFacts` named a `.ts` would be a bug.

**Rationale.** This is the additive rule applied to generation: bringing code is supported,
never required, never clobbered (Principles 1 and 10). It also keeps facts-never-code intact —
the engine consumes facts and emits build artifacts; it never authors code as a fact.

**Alternatives considered.**
- *Overwrite-on-regen regardless of authorship.* Rejected — destroys user work; violates the
  additive rule.
- *Merge generated + user code.* Rejected — fragile and ambiguous; the clean rule is "user
  file wins, generate only what is absent."

## Open clarifications (carried to spec.md)

- [NEEDS CLARIFICATION: the exact default `outDir` name — `.ever-build/` is proposed; confirm
  it is the binding default for `runtime.codegen.outDir`.]
- [NEEDS CLARIFICATION: whether the semantic L2 cache layer ships in v1 or is deferred —
  v1 may ship L1-exact only and add L2-semantic later, both behind `CacheProviderRef`.]
- [NEEDS CLARIFICATION: the precise list of recognized calibration-case file conventions the
  golden eval (L3) consumes by default.]
