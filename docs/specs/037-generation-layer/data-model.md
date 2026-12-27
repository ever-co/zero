# Data Model: Generation / materialization layer (`MaterializationProviderRef`)

**Spec**: ./spec.md · **Contracts**: ./contracts/ · **Repo**: ever

> The entities, types, and `ever.yml` config shapes the generation layer introduces. All of
> it is **proposed** (no such types exist in the repos today); it ships as part of the
> `MaterializationProviderRef` seam and is additive to `@ever-zero/core`/`@ever-zero/plugin`. Generic,
> native phrasing throughout: a *materialization target* is "a selected runtime or export
> adapter" — no product names. The illustrative TypeScript lives in
> `contracts/generation-layer.ts`; the runtime-validated config payload is
> `contracts/generation-layer.schema.json`. Generated code is always a **build artifact**,
> never a fact (Principle 1); generation runs only when a code-shaped target is selected
> (the code-never-required HARD RULE).

## 1. Entity overview

| Entity | What it is | Lifetime / where it lives | Key refs |
|---|---|---|---|
| `MaterializationProvider` (proposed) | the engine behind `MaterializationProviderRef`; runs steps 3-6 | resolved once at boot by `@ever-zero/kernel` | seam contract |
| `MaterializationTarget` (proposed) | a registered target (a code-shaped runtime or export adapter); supplies steps 1 + 4-hook | registered by a plugin; selected via `ever.yml` | `declareManifest`, `validate` |
| `TargetContext` (proposed) | read-only projection a target may see when declaring its manifest | per materialization run | layout view + `ever.yml` selections |
| `ArtifactManifest` (proposed) | a target's required-artifacts list | produced by `declareManifest` (pure) | `ArtifactDescriptor[]` |
| `ArtifactDescriptor` (proposed) | one required artifact: path, kind, hint, required, sourceFacts | the load-bearing work-list unit | `dataVersion` stamped in step 2 |
| `FactRef` / `FactEntry` / `FactBundle` (proposed) | the gathered, normalized, hashed facts an artifact depends on | per run; sidecar to the work list | feeds `dataVersion` |
| `MaterializeKey` (proposed) | the cache key `(target, dataVersion, seed)` | per artifact, per cache entry | `CacheProviderRef` |
| `MaterializedArtifact` (proposed) | a produced artifact, born `Untrusted<T>` | build cache (default) or committed | cleared by the policy gate |
| `EvalVerdict` (`EvalPass`\|`EvalReject`, proposed) | the eval-gate result for a candidate | step 4; recorded in provenance | `EvalGate.evaluate` |
| `Provenance` (proposed) | the audit record every artifact carries | cache sidecar always; banner + manifest when committed | surfaced by `0 why` |
| `MaterializeConfig` (proposed) | the `ever.yml` `runtime.codegen` / `materialize` block | parsed by the host/CLI, passed to the kernel | schema-validated |

## 2. The seam: `MaterializationProvider` and `MaterializationTarget`

One provider wins per environment (exactly like every other `…Ref`), resolved once at boot.
Targets register against it; the same provider serves all targets — only the manifest differs.

| Member | Signature (illustrative) | Step | Notes |
|---|---|---|---|
| `MaterializationProvider.requiredArtifacts` | `(target) => ArtifactManifest` | 1 | delegates to the selected target's `declareManifest` |
| `MaterializationProvider.materialize` | `(facts, target) => Untrusted<MaterializedArtifact[]>` | 3 | the AI/det/copy split; output born `Untrusted` |
| `MaterializationProvider.cacheKey` | `(target, dataVersion, seed) => MaterializeKey` | 5 | reuses `CacheProviderRef`; hot path never regenerates |
| `MaterializationTarget.id` | `string` | — | e.g. `"runtime:a"`, `"export:b"` (generic; no product names) |
| `MaterializationTarget.declareManifest` | `(ctx: TargetContext) => ArtifactManifest` | 1 | **pure** over `TargetContext`; reads shape/presence, not file bytes |
| `MaterializationTarget.validate?` | `(built, ctx) => Promise<ValidationReport>` | 4 (L2) | invokes the runtime's **own** validator via its public CLI surface |

**Why `declareManifest` is pure.** It reads only *which concepts were recognized and where*
(the resolved layout view) and the `ever.yml` selections — never fact *content*. This makes
"did the required-artifacts set change?" decidable without hashing the world; content reads
happen in step 2 (`gatherFacts`), scoped per artifact.

## 3. `TargetContext` — what a target may see at manifest time

| Field | Type | Meaning |
|---|---|---|
| `layout` | resolved layout view (from `ProjectLayoutRef`, feature 036) | which concepts were recognized and at what resolved location |
| `config` | `{ model?: string; sandbox?: string; … }` | the relevant `ever.yml` `agent:`/model/sandbox selections |
| `capabilities` | `ReadonlySet<string>` | enabled-capability flags, e.g. `"channels"`, `"schedules"` (presence only) |

`declareManifest` computes `required` for conditionally-required artifacts *from this context*
(e.g. a sandbox module becomes `required` only when a non-default sandbox is selected), which
is exactly why step 1 takes `TargetContext`.

## 4. `ArtifactDescriptor` — the work-list unit

The single most load-bearing type. A manifest is a flat list of these; a sub-agent is modeled
as a **nested** `ArtifactManifest`, not a flat descriptor, so recursion is explicit.

| Field | Type | Meaning |
|---|---|---|
| `path` | `string` | target-relative path of the artifact to produce |
| `kind` | `ArtifactKind` | the artifact category (table below) |
| `generatorHint` | `'deterministic' \| 'ai' \| 'copy'` | how the engine should try to produce it (see rules) |
| `required` | `boolean` | true iff the target's own validator fails without it (may be computed from context) |
| `sourceFacts` | `readonly FactRef[]` | the **exact** fact subset this artifact depends on |
| `dataVersion?` | `string` | `undefined` after step 1; **stamped** in step 2 once facts are read |

**`generatorHint` rules (binding).** It is a hint, not a contract: step 3 may *downgrade* an
`ai` hint to `deterministic` if it finds a 1:1 map, but may never *upgrade* a `copy` to `ai`
— `copy` is a hard zero-translation guarantee. `required` draws its authority from the real
validator (step 4), giving a falsifiable definition: delete the artifact, run the validator,
observe whether it fails.

### 4.1 `ArtifactKind` (proposed enum)

| `kind` | Generic meaning | Typical `generatorHint` |
|---|---|---|
| `agent-entry` | the runtime's agent entry module (the default-export "create/define agent" shape) | `ai` |
| `tool-module` | a typed tool module | `ai` (from a YAML/learned spec) or `copy` (user-brought) |
| `channel-module` | an inbound-channel module | `ai` |
| `connection-module` | an external-connection (e.g. MCP/OpenAPI) module | `ai` |
| `schedule-module` | a scheduled-task module | `deterministic` |
| `sandbox-module` | a sandbox-selection module | `deterministic` |
| `instructions` | the assembled identity/instructions artifact | `deterministic` |
| `skill-copy` | a portable `SKILL.md` (+ bundled files) copied **verbatim** | `copy` |
| `route-handler` | an optional HTTP route/guard handler | `deterministic` |
| `framework-prompt` | a single export-adapter artifact (one framework-native file) | `deterministic` |

## 5. Generation modes — the per-artifact decision

| Mode | When | Engine | Seed? | Reproducible by | Gate (default) |
|---|---|---|---|---|---|
| `deterministic` | a 1:1 fact→artifact map exists | a pure template function; **no model call** | no | the pure function | typecheck + runtime-validate |
| `ai` | no 1:1 map (a new code body) | constrained AI generation via `AgentProviderRef.generate` | yes (`GenOpts.seed`) | facts + fixed seed | + golden eval before commit |
| `copy` | a portable artifact (skills) | byte-for-byte copy | no | the bytes themselves | none on the file (it is content, not code) |

A single artifact may be **hybrid** (a deterministic scaffold with AI-filled holes): the
template emits typed holes (`/*__HOLE:id__*/`), each hole is an independent AI call seeded by
`seed ^ hash(holeId)`, and the filled holes are spliced back; the whole module is gated as a
unit.

## 6. Facts: `FactRef`, `FactEntry`, `FactBundle`

| Type | Field | Meaning |
|---|---|---|
| `FactRef` | `source` | one of `'config' \| 'instructions' \| 'tool' \| 'skill' \| 'subagent' \| 'schedule' \| 'sandbox' \| 'connection'` |
| `FactRef` | `key` | e.g. `'tools/search'`, `'agent.model'`, `'sandbox'` |
| `FactEntry` | `ref` | the `FactRef` this entry resolves |
| `FactEntry` | `bytes` | **normalized** content (LF-only, trimmed) — the unit that is hashed |
| `FactEntry` | `hash` | sha256 of `bytes` (the unit of `dataVersion`) |
| `FactEntry` | `origin` | where the layout resolver read it (logged, for surprise-free debugging) |
| `FactBundle` | `entries` | `ReadonlyMap<\`${source}:${key}\`, FactEntry>` (deduplicated) |

**Fact-source catalog (generic).** Every source is an existing Ever Zero concept, resolved through
`ProjectLayoutRef` (feature 036) — the generation layer never re-derives layout precedence.

| Fact source | On-disk form (recognized layouts) | Feeds artifact kinds |
|---|---|---|
| Agent/model config | `ever.yml` `agent:` block, `model` field | `agent-entry`, `schedule-module`, `sandbox-module` |
| Identity / instructions | the resolved instructions view (recognized instruction files merged) | `instructions`, `agent-entry` |
| Tools | a declarative tool fact (`tools/<n>.yaml`) **or** a learned-tool record | `tool-module` |
| Skills | a portable `SKILL.md` (Agent-Skills format) | `skill-copy` (verbatim) |
| Sub-agents | a recognized sub-agent fact | nested `ArtifactManifest` (one `agent-entry` per sub) |
| Schedules | `ever.yml` `schedule:` entries | `schedule-module` |
| Sandbox choice | `ever.yml` sandbox selection | `sandbox-module` |
| Connections | recognized external-connection facts | `connection-module` |

## 7. `dataVersion` — the per-artifact content hash

**Definition.** For one artifact, `dataVersion` is the sha256 over `kind`, `generatorHint`,
and each of its `sourceFacts`' hashes (sorted for order-independence) — **and nothing else**.
It is not a whole-repo hash and not a git SHA.

| Property | Consequence |
|---|---|
| **Locality** | editing one fact changes only the artifacts whose `sourceFacts` include it; everything else stays cache-hot |
| **Order-independence** | reordering keys in `ever.yml` does not change any `dataVersion` (values matter, not textual order) |
| **Kind/hint sensitivity** | flipping a descriptor `deterministic → ai` shifts `dataVersion` and regenerates, even with unchanged facts |
| **Cosmetic-stable** | normalization (LF, trimmed) before hashing means CRLF/whitespace churn does not bust the cache |

A `sourceFacts` ref with no matching `FactBundle` entry is a manifest/gather mismatch and
**throws** (`MissingFactError`) — the engine never generates from a hole.

## 8. Cache: `MaterializeKey` and the two layers

| Field | Type | Why it is in the key |
|---|---|---|
| `target` | `TargetRef` | the same facts materialized to two targets must not collide |
| `dataVersion` | `string` | a fact edit → new hash → miss → regen (per artifact) |
| `seed` | `number` | same facts + same seed → byte-stable output (Principle 3) |
| `artifactPath` | `string` | one entry **per artifact**, not per repo (folded into the hash) |
| `kitVersion?` | `string` | a constrained-decoding kit upgrade can change AI-path output |

| Layer | Scope | Behavior |
|---|---|---|
| **L1 — exact** | all modes | content-addressed by the full key; same key → byte-identical artifact; deterministic/copy artifacts are always L1 |
| **L2 — semantic** | `ai` only (optional) | may reuse a prior generation when input *meaning* is unchanged; a recovered candidate is **re-eval-gated** before use |

A hit skips both generate (step 3) and eval-gate (step 4). L2 never bypasses the gate.

## 9. Eval-gate types: `EvalVerdict`, `EvalProvenance`

| Type | Field | Meaning |
|---|---|---|
| `EvalLayer` | — | `'typecheck' \| 'runtime-validate' \| 'golden'` |
| `EvalPass` | `ok: true` | candidate passed; `artifacts` **still `Untrusted`** until the policy gate |
| `EvalPass` | `ran` | layers actually run (golden may skip) |
| `EvalReject` | `layer` | the **first** layer that failed |
| `EvalReject` | `diagnostics` | **verbatim** tsc/validator/golden output — the retry grounding |
| `EvalReject` | `blocking` | always `true` (eval failures always block) |
| `EvalGate.evaluate` | `(cand, target, opts) => Promise<EvalVerdict>` | runs L1 → L2 → L3 in order |

**Layer table (binding default).**

| Layer | Check | Determinism | Cost | Blocking rule |
|---|---|---|---|---|
| L1 | TypeScript typecheck + schema conformance | deterministic | low (tsc) | **always** |
| L2 | the runtime's own validator (its public CLI) | deterministic (build/discovery) | medium | **always** |
| L3 | golden eval vs recognized calibration cases | model-in-loop | high | **before `commit: true`** (raised by risk tier) |
| (then) | the policy gate (`core/src/policy/gate.ts`) | deterministic, total | low | **always** |

The override surface can only *raise* the floor (e.g. `golden: always`); it cannot disable
L1/L2.

## 10. `MaterializedArtifact` and `Provenance`

| `MaterializedArtifact` field | Type | Meaning |
|---|---|---|
| `path` | `string` | where the artifact is written (build cache by default) |
| `bytes` | `Uint8Array` | the produced content |
| `provenance` | `Provenance` | the audit record (below) |

| `Provenance` field | Type | Answers |
|---|---|---|
| `target` | `string` | which target required it |
| `artifact` | `string` | which file this is |
| `dataVersion` | `string` | what facts-version it was generated from |
| `seed` | `number` | the determinism pin |
| `path` | `'det' \| 'ai'` | deterministic vs AI (the trust split) |
| `generator` | `string` | template id (det) or model ref (ai) |
| `sourceFacts` | `readonly string[]` | the exact fact inputs |
| `validators` | `readonly ValidatorResult[]` | typecheck + runtime-validate (+ golden) results |
| `learnedInChat?` | `string` | the `0`-chat session id, if the source fact was learned there |
| `fidelity?` | `FidelityMap` | export-adapter targets only: per-element Fully/Partial/absent |
| `status` | `'Untrusted' \| 'Trusted'` | the gate verdict |
| `timestamp` | `string` | ISO-8601 generation time |

| `Provenance` storage | When | Form |
|---|---|---|
| Cache-entry sidecar | always | `provenance.json` beside the cached artifact (in the gitignored build cache) |
| File header banner | `commit: true` | a comment block atop the committed file |
| Generation manifest | `commit: true` | one entry per committed artifact (proposed `.ever/generated.json`) |

## 11. The `ever.yml` config block (`MaterializeConfig`)

Declarative YAML, **all keys optional with sane defaults** (Principle 1); the model
credential is **by name** (Principle 9). Omitting the runtime/target selection means none of
it runs (code never required). The key for the output folder is
`runtime.codegen.outDir`; a `materialize:` block carries the rest. The
runtime-validated shape is `contracts/generation-layer.schema.json`.

```yaml
# ever.yml — PROPOSED. All keys optional; OSS defaults; secrets by name.
runtime: a                       # selects a guest target by NAME (default: native → no codegen)

runtime:
  codegen:
    outDir: .ever-build # configurable output folder (gitignored build cache)

materialize:                     # governs steps 4-6
  commit: false                  # C5 — DEFAULT cache-only; true → marked, reviewable artifact
  seed: 7                        # part of the cache key; pin for reproducible generation
  eval:                          # C6 — strictness
    typecheck: always            # L1 — always block (cannot be silently disabled)
    runtimeValidate: always      # L2 — always block (the runtime's own validator)
    golden: on-commit            # L3 — required before commit: true (raised by risk tier)
  regenerate: on-fact-change     # on-fact-change (default) | manual
  maxRetries: 2                  # bounded AI retry with the validator's error as grounding

secrets:                         # P9 — referenced BY NAME, never the value
  model: MODEL_API_KEY           # credential for the AI codegen path (step 3)
```

| Key | Default | Governs | Decision |
|---|---|---|---|
| `runtime` | native | whether steps 3-6 run at all | code-never-required |
| `runtime.codegen.outDir` | `.ever-build` (proposed) | the gitignored build-cache dir | The design |
| `materialize.commit` | `false` | cache-only vs committed marked artifact | C5 |
| `materialize.seed` | impl default | the generation seed in the cache key | C7 |
| `materialize.eval.typecheck` | `always` | L1 (cannot be disabled) | C6 |
| `materialize.eval.runtimeValidate` | `always` | L2 (cannot be disabled) | C6 |
| `materialize.eval.golden` | `on-commit` | L3 before commit | C6 |
| `materialize.regenerate` | `on-fact-change` | auto vs manual re-materialization | — |
| `materialize.maxRetries` | impl default | bounded AI retry budget | — |

## 12. State transitions — an artifact's lifecycle

```
ABSENT (manifest slot, no cache entry, no user file)
   => [user file present?] --yes--> USER-AUTHORED (used verbatim; never overwritten)
   => --no--> cache probe (target, dataVersion, seed)
        => HIT  --> CACHED/TRUSTED (served; no generate, no gate)
        => MISS --> GENERATED (Untrusted)
              => eval-gate L1 -> L2 [-> L3 if commit/tier]
                   => REJECT --> bounded retry | det skeleton (re-gated) | hard error (logged)
                   => PASS   --> policy gate
                        => GatePass --> TRUSTED --> cache put --> materialize (build cache)
                              => [commit: true] --> COMMITTED (marked artifact + provenance)
fact edit => dataVersion changes => that one entry invalidated => back to MISS for it only
```

| State | `Untrusted`? | In git? | Editable by author? |
|---|---|---|---|
| USER-AUTHORED | n/a (it is a user file) | yes (their source) | yes (off-limits to the engine) |
| GENERATED | yes | no | no |
| TRUSTED (cache) | no | no (gitignored build cache) | no (regenerated) |
| COMMITTED | no | yes (marked generated) | no (overwritten on regen; drift-checked) |

## 13. Invariants enforced by these types

| # | Invariant | Type-level enforcement |
|---|---|---|
| I1 | code is never required | no descriptor is produced for a native (no-target) selection; manifests exist only behind an opt-in `runtime:` |
| I2 | facts-never-code | every `sourceFacts` ref points at a fact, never a `.ts`; artifacts are outputs, written to the gitignored build cache |
| I3 | deterministic output | `seed` in `MaterializeKey`; cache replays the same `(target, dataVersion, seed)` |
| I4 | committed artifacts reviewable/reversible | `Provenance` banner + `.gitattributes` + generation manifest |
| I5 | user code never overwritten | the manifest is a gap list; no-banner files are off-limits |
| I6 | `Untrusted` until the gate clears | `materialize → Untrusted<MaterializedArtifact[]>`; only the policy gate clears the brand |
| I7 | secrets by name | the model credential is a `secrets:` name, never inlined into config or an artifact |
| I8 | reuse ideas, never code | `validate` invokes the runtime's **public CLI** only; no runtime internals imported |
