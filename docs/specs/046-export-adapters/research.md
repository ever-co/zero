# Research: Export adapters for external frameworks (`@ever-zero/export-*`)

**Spec**: ./spec.md · **Repo**: ever

> Phase 0 research for feature `046-export-adapters`. Each decision is stated as
> **Decision / Rationale / Alternatives considered**. The capability: a family of **opt-in
> `@ever-zero/export-<target>` plugins** that materialize an Ever Zero agent into ONE external agent
> framework's artifact — **deterministically where a 1:1 fact→artifact map exists**, through the
> same constrained generation Ever Zero uses to render the web where it does not — by registering a
> `MaterializationTarget` against the generation layer (037) and surfacing through `0 export
> <target>` (042). Export is strictly **one-way** interop (Ever Zero → a framework artifact): not a
> runtime, not a round-trip, never a default. Each adapter publishes an **honest fidelity map**
> (what is / isn't expressible in that framework). Targets in scope: **Claude Code, OpenAI Agents
> SDK, Gemini, CrewAI, Cursor, Copilot, Codex, GitHub Models**; niche/commercial (e.g. Lyzr) are
> out of scope. Design refs: the design (the generation layer — the
> deterministic special case *is* an export adapter; export adapters as a
> materialization-target shape; `0 export`); `0 export` and the export packages (`@ever-zero/export-*`). Constitution Principles 1, 3, 5,
> 6, 8, 9, 10, 12. This is an **integration** feature, so — uniquely — it **names** the external
> frameworks (the `@ever-zero/export-*` plugin exception). Anything not yet in the
> repos is marked **(proposed)**.

## 1. Export adapters are a *target shape* on the generation layer — not a new subsystem

**Decision.** An export adapter is **a `MaterializationTarget` (037)**, nothing more: each
`@ever-zero/export-<target>` plugin registers a target against the single `MaterializationProviderRef`
seam, declares a required-artifacts manifest dominated by the 037 `framework-prompt` kind, and lets
the resolved provider do all generation, eval-gating, caching, and (opt-in) committing. The feature
adds **no** parallel "exporter engine."

**Rationale.** The design is explicit that the generation layer's *deterministic special case*
is exactly the export-adapter idea, and that "an adapter in the portable-standard sense ≈ an Ever Zero
materialization target" (037). Reusing 037 means an export inherits — for free —
the `Untrusted`/policy-gate law (Principle 6), the `(target, dataVersion, seed)` cache so the hot
path never regenerates (Principle 4), per-artifact `dataVersion` locality, the bounded-retry
discipline, and the cache-only-by-default-with-opt-in-commit policy (Principle 10). It is additive:
adapters live *beside* the existing plugins, never inside the fixed substrate. 037 already reserved
the hooks — `ArtifactKind` includes `framework-prompt` ("a single export-adapter artifact"),
`Provenance.fidelity` is documented "export adapters only," and `GeneratorHint` includes
`deterministic`.

**Alternatives considered.**
- *A standalone deterministic "renderer" subsystem (a pure `agent → artifact` function library,
  separate from the AI generator).* Rejected — that is two engines. The binding invariant of 037 is
  **one** engine with `deterministic`/`ai`/`copy` modes on one seam; an export adapter is the subset
  where the map is total, plus the AI path for the rare code body (e.g. an OpenAI Agents SDK tool).
- *A CLI-only `0 export` with bespoke per-target code and no seam.* Rejected — an export must be
  cached, gated, and reproducible on the same lifecycle as a render; that belongs behind the
  resolved provider, not a one-shot command. (042's `ExportVerb` already *delegates* to 037.)
- *Fold export into the runtime seam (035).* Rejected — a runtime *runs* an agent; an export
  *emits a file for a foreign tool and stops*. Conflating them would imply Ever Zero supervises the
  foreign framework (it does not) and would muddy "the Agent is the handler" (Principle 2).

## 2. One package per target (`@ever-zero/export-<target>`), each opt-in, none ever a default

**Decision.** Ship **one plugin per framework** — `@ever-zero/export-claude-code`,
`@ever-zero/export-openai`, `@ever-zero/export-gemini`, `@ever-zero/export-crewai`, `@ever-zero/export-cursor`,
`@ever-zero/export-copilot`, `@ever-zero/export-codex`, `@ever-zero/export-github` — each a separate
`packages/plugins/export-*` package, **private / `restricted`**, **opt-in**, installed by `0 add`,
and **never in the default plugin set**. A representative `packages/plugins/export-adapters/README.md`
documents the family.

**Rationale.** Per-target packaging keeps each adapter's footprint, dependency set, and fidelity
honest and independently versionable: an author who only wants a Cursor rules file never pulls a
Python-toolchain dependency a CrewAI/OpenAI adapter might want. It mirrors the deploy-plugin
precedent (`@ever-zero/deploy-{node,vercel,cloudflare}` — one package per target). OSS-only defaults
demand that every adapter is opt-in: exporting to any external framework must be a deliberate `0
add` + `0 export`, never something a fresh project carries (Principle 8/9; Workspace standing rule).

**Alternatives considered.**
- *One mega-package `@ever-zero/export-adapters` bundling all targets.* Rejected for shipping (it would
  drag every target's deps into one install) but **kept as the documentation home** — the
  representative README lives there, and a thin meta-package may re-export the set for convenience.
- *Bake adapters into `@ever-zero/core` or the generation-layer package.* Rejected — that puts vendor
  edges in the core and breaks the "no framework type crosses `@ever-zero/core`" rule (Principle 8).

## 3. The named-product exception applies — but ONLY in these adapter packages

**Decision.** Because each deliverable's *purpose* is to integrate a specific external framework,
the export-adapter **specs, docs, and READMEs name the frameworks** (Claude Code, the OpenAI Agents
SDK, Gemini, CrewAI, Cursor, Copilot, Codex, GitHub Models) — framed exactly as the
`@ever-zero/deploy-vercel` precedent: an external project Ever Zero **exports to** via its **public**
surface, with its license stated, opt-in, never copied/forked/derived. **Everywhere else stays
generic** — the native CLI contract (042) names targets by opaque id (`export:a`), and 037 never
names a product.

**Rationale.** The repository rules carve out exactly this exception and lists "the export adapters
(claude-code/openai/gemini/…)" among the permitted integration plugins. The litmus test holds: a
reader concludes "Ever Zero is its own framework that can ALSO export to these tools." Naming is necessary here — an adapter that materializes a *Cursor* rules file cannot be
documented as "framework a" and remain usable.

**Alternatives considered.**
- *Name the frameworks in the native specs too.* Rejected — forbidden; the
  native generation/runtime specs must read as native capability.
- *Never name them, even in the adapter packages.* Rejected — an export adapter is unusable if you
  cannot say which framework it targets; the rules explicitly permit naming in the integration
  plugin.

## 4. Export is strictly ONE-WAY (Ever Zero → artifact); import is a separate, out-of-scope concern

**Decision.** These adapters only **export**: Ever Zero facts → a framework-native artifact, written
**outside** the data repo. They never read a foreign framework's artifact **back** to mutate the
data repo. Round-trip / import is explicitly **out of scope** (it is the 036/migration concern of
*recognizing* facts, not an export adapter's).

**Rationale.** One-way keeps the trust and facts laws clean: an exported artifact is a *build
output* (Principle 1) and is born `Untrusted` (Principle 6); reading a foreign artifact back as a
*fact* would risk treating un-grounded, possibly-injected content as truth (Principle 5) and would
blur "facts, never code." The portable-standard model the design draws on is itself honest
that "complete bidirectional interop is impossible"; Ever Zero commits to the achievable, honest
direction (out) and declines to fake the other.

**Alternatives considered.**
- *Bidirectional adapters (export + import in one plugin).* Rejected for this feature — import is a
  different pipeline (recognition/extraction, 036 + migration) with different trust handling; an
  export adapter must not silently become a fact-ingestion path.
- *Export then re-import to "verify."* Rejected — verification is the **eval gate** (037 L2: the
  framework's own validator) + the policy gate, not a round-trip.

## 5. Honest fidelity is a first-class, published artifact — never a silent drop

**Decision.** Every adapter publishes fidelity at **two** levels: a **static** declaration
(`AdapterFidelity` — what the framework *can* express, per agent element, independent of any repo,
surfaced by `0 adapters`/`--explain`) and a **per-run** map (037's `FidelityMap`, carried in the
042 `ExportReport`) computed for the specific agent. Both score the **same fixed element catalog**
— `instructions, skills, tools, model, memory, subagents, hooks, channels, schedules, mcp` — as
`full` / `partial` / `absent`, and **every `partial`/`absent` element carries a one-line reason**.
A dropped element is **reported**, never hidden, faked, or upgraded.

**Rationale.** This is Principle 5 made operational for export: the framework cannot fabricate a
capability it lacks, and the user must *see* what was lost before relying on the artifact. The design's source material is explicit that adapters publish a fidelity map and that **hooks and
sub-agents are the most-dropped elements** — so the catalog and the honest "absent + reason" surface
are designed around exactly those lossy cases. 037 already reserved `Provenance.fidelity` for export
targets, so the data has a home in the provenance record `0 why` reads.

**Alternatives considered.**
- *Best-effort export with no fidelity report.* Rejected outright — it would let a user ship an
  agent that silently lost its hooks/sub-agents/schedules; a direct violation of the honesty law.
- *Boolean "supported / unsupported" per target.* Rejected — too coarse; `partial` (e.g. tools
  expressible but without approval gating) is the common, important middle case.
- *A free-form prose caveat.* Rejected — not machine-checkable; the fixed element catalog makes the
  report scriptable (`--json`) and lets `0 export` assert declared-vs-actual consistency.

## 6. Prefer deterministic templating; reserve the AI path for genuine code bodies only

**Decision.** Each adapter declares a **shape** — `prose` (instruction/config files only:
cursor/copilot/github/gemini), `skills` (prose + copied Agent-Skills: claude-code), or `code` (a
program with typed tool/agent modules: openai/crewai). `prose` and `skills` adapters are
**fully deterministic** (templating + `copy`); only a `code` adapter uses the **AI path**, and only
for the artifacts that are genuine code bodies (a typed tool implementation, an agent entry).
**Agent-Skills `SKILL.md` is always `copy` (byte-for-byte, zero-translation).**

**Rationale.** This is 037's per-artifact rule applied to export: transcription (a model string → a
config field, instructions → a prose block) must never spend a model call or a seed, and the
portable skill format is universal so it is copied, never regenerated (037 Decision 4). Biasing to
determinism makes most exports reproducible *for free*, keeps the eval surface small, and means the
common adapters (Cursor, Copilot, GitHub Models) are **fully creds-free** end-to-end. Only the code
frameworks pay the AI path, and even there the *signature* is deterministic with an AI-authored body
— pinned by seed, eval-gated by the framework's own validator, cached.

**Alternatives considered.**
- *Always use the AI path for uniformity.* Rejected — wasteful, non-reproducible without a seed,
  and needlessly enlarges the gate surface for adapters that are pure transcription (Principle 3).
- *Always use templates (no AI).* Rejected — impossible for the `code` shape's tool *bodies*: there
  is no fixed table from a tool's schema + learned behavior to an idiomatic typed implementation;
  that genuinely needs constrained generation (037 Decision 3).

## 7. A materialized export is a build artifact OUTSIDE the data repo — never a fact

**Decision.** Every export is written to a gitignored, `ever.output/`-class dir **outside** the data
repo (`outDir`, defaulting to a gitignored export dir or 037's `runtime.codegen.outDir`); a path
**under `.ever/` is rejected** (schema-enforced). `commit: true` (opt-in) writes it into the tree as
a **clearly-marked generated artifact** (banner + `.gitattributes` `linguist-generated`), reviewable
like a lockfile, **never the source of truth**; committing earns the **stronger gate** (golden eval).

**Rationale.** This is Principle 1 applied to export and is identical to 037's cache-only default
(Decision 9): the fact repo stays facts-only; a generated framework artifact is derived output. The
`.ever/`-rejection is the same reasoning 037 uses — `.ever/` is the fact namespace the hosted watch
classifier treats as structural, so generated output must be a sibling dir. Committing is a
*stronger promise* (it enters history, is reviewed, can be handed to the foreign tool from the tree),
so it earns the stronger gate and the marker discipline (Principle 10).

**Alternatives considered.**
- *Write the export into the data repo (e.g. a `claude-code/` dir committed as facts).* Rejected —
  that makes generated code look like a fact and breaks Principle 1; the export is for an *external*
  tool, consumed outside Ever Zero.
- *Always commit the export.* Rejected — defeats facts-never-code-by-default and the OSS-default
  posture; commit is a deliberate opt-in.

## 8. Validate with the framework's OWN validator via its public surface — never reimplement it

**Decision.** Where a target ships a validator (a `validate`/`lint`/typecheck CLI or SDK), the
adapter's optional 037 **L2 `validate()`** invokes **that framework's own tool through its public
surface only**; Ever Zero never reimplements a framework's validity rules. For `code`-shape targets, L1
(typecheck) also applies; for `prose` targets with no upstream validator, L1 + the policy gate
suffice. Any deliberate non-use of an available upstream validator is **documented**.

**Rationale.** 037 Decision 7 mandates exactly this — the framework is the authority on its own
artifact's validity, and reimplementing its rules would vendor its logic (modularity-first,
Principle 8 spirit; the "official-SDK / public-surface-only" rule). Treating the upstream verdict as
ground truth keeps the adapter thin and correct as the framework evolves, and feeds precise
diagnostics into 037's bounded-retry loop for `code` targets.

**Alternatives considered.**
- *Reimplement each framework's schema/validity checks inside the adapter.* Rejected — vendors
  upstream logic, drifts, and breaks the public-surface-only rule.
- *Skip validation for export (trust the template).* Rejected — the gate is over the *artifact*, not
  the *method*: gathered facts may have been steered by injected data (Principle 5), and a template
  is code that can drift; export is gated exactly like any materialization.

## 9. Export is local + creds-free by default; a network/secret footprint exists ONLY for opt-in publish

**Decision.** `0 export <target>` is **local and creds-free**: it reads recognized facts and writes
one output dir, with an **empty network/secret footprint**. A `publish` leg (e.g. pushing a GitHub
Models config to a remote) is a **separate opt-in** (`publish: true`) that — and only then —
declares network host(s) and **by-name** secrets; `0 export` itself never touches the network.
A blank/whitespace credential on the publish leg is treated as **absent** (fail loud), never sent.

**Rationale.** OSS-only defaults and the creds-free-by-design rule require that the headline verb
needs nothing privileged: the most common exports (Cursor, Copilot, Claude Code, GitHub Models
*file*) are pure local file emission. Gating any network/secret behind an explicit `publish` keeps
the least-privilege `needs` manifest minimal by default (Principle 9) and means the green test suite
needs no credentials.

**Alternatives considered.**
- *Make `0 export` publish directly to the framework's hosted service.* Rejected — couples the
  headline verb to credentials and a network; export and publish are separated so the common case
  is creds-free.
- *Always declare a network footprint "just in case."* Rejected — violates least privilege; the
  footprint is empty unless `publish` is opted in.

## 10. Discovery + selection: an accumulating adapter registry, surfaced by the existing `0` verbs

**Decision.** Installed adapters register into an **accumulating** registry (proposed
`ExportAdapterRef` companion to 037's provider) — **unlike a `…ProviderRef` where exactly one wins**,
many export targets coexist (each a distinct id). The existing CLI surface (042) covers it: `0
export <target>` materializes; `0 adapters` lists installed export adapters and their declared
fidelity; selection sugar is an optional `ever.yml` `export:` block (a `default` + per-target
overrides). Omitting the block changes nothing.

**Rationale.** Export targets are not mutually exclusive resources (you may export the same agent to
Claude Code *and* Cursor), so the one-winner `…Ref` model is wrong for them; an additive set is
correct (Principle 8/9). Reusing 042's `ExportVerb`/`0 adapters` avoids inventing new verbs (already added them), and the `export:` block follows the declarative, all-optional,
secrets-by-name discipline of every other `ever.yml` block (Principle 1/9).

**Alternatives considered.**
- *Model each adapter as a one-winner `…Ref`.* Rejected — would forbid having multiple export
  targets installed at once; export targets are additive, not exclusive.
- *Add a new `0 export-list` / `0 fidelity` verb.* Rejected as redundant — `0 adapters` (042)
  already lists them; the fidelity is reported by `0 export` and readable via `0 why` provenance.

## 11. The CrewAI / OpenAI code shapes reuse the generation layer's hard path — no new codegen

**Decision.** For the two `code`-shape targets (OpenAI Agents SDK — a Python Agents-SDK program;
CrewAI — a crew/agent definition that may include Python), the adapter declares `tool-module` /
`agent-entry` descriptors with `generatorHint: 'ai'` and lets 037's AI path produce the bodies
(constrained generation, seed-pinned, eval-gated by the framework's validator, cached). The adapter
itself writes **no** codegen — it only declares the manifest and the validator hook.

**Rationale.** This is the same containment argument as the Eve/Flue runtime plugins: a target never
redefines grounding, caching, or the gate — it receives artifacts that already passed Ever Zero's
discipline (037 Decision 2). It keeps every export adapter thin and uniform regardless of whether the
target is prose or code, and confines all framework specifics to the adapter package (no codegen
engine duplication).

**Alternatives considered.**
- *Hand-write per-target code emitters inside each `code` adapter.* Rejected — duplicates 037's AI
  path and its safety properties; the adapter declares intent, 037 generates.
- *Refuse `code`-shape targets (export prose only).* Rejected — would drop the OpenAI/CrewAI targets
  that are in scope; the AI path exists precisely for these bodies.

## 12. Provenance + `0 why` extend to exports; fidelity rides in the record

**Decision.** Every exported artifact carries the 037 **provenance record** — including the
export-only `fidelity` field — stored as a cache sidecar always, and as a header banner + manifest
entry when committed. The existing `0 why <artifact>` branch (037 Decision 11) reads it; pointed at
an exported artifact it renders the target, the per-element fidelity, the source facts, the seed, and
the gate verdict.

**Rationale.** Provenance is what makes determinism (Principle 3), reviewability (Principle 10),
honest fidelity (Principle 5), and trust (Principle 6) *checkable* rather than asserted. Reusing the
037 record + `0 why` (additive) means an exported artifact a reviewer sees can answer "which tool is
this for, what did we lose exporting it, and is it gated" with no new surface.

**Alternatives considered.**
- *No provenance on exports.* Rejected — a committed framework artifact must answer "why is this
  here and how lossy is it"; without provenance the fidelity is reported once and then lost.
- *A separate export-only provenance format.* Rejected — 037's record already reserved
  `fidelity` for exactly this; a second format is redundant.

## Open clarifications (carried to spec.md)

- [NEEDS CLARIFICATION: the exact per-target artifact filenames/paths each adapter emits (e.g. the
  precise Cursor rules path, the Copilot instruction file path, the Claude Code project shape) —
  confirm against each framework's CURRENT public convention before locking the templates.]
- [NEEDS CLARIFICATION: whether a thin meta-package `@ever-zero/export-adapters` is published to
  re-export the per-target set for convenience, or whether the family is documentation-only with
  each `@ever-zero/export-<target>` installed individually.]
- [NEEDS CLARIFICATION: the default export `outDir` name — a gitignored `.ever-export/<target>/` is
  proposed; confirm whether it shares 037's `runtime.codegen.outDir` or is a sibling export dir.]
- [NEEDS CLARIFICATION: which targets ship a usable public validator for the 037 L2 hook (e.g.
  OpenAI Agents SDK / CrewAI) vs. which fall back to L1 typecheck + policy gate only.]
