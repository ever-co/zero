# `@ever-zero/runtime/materialize` — the generation / materialization engine

> **The keystone of runtime plurality: one engine — the same one that renders the web — that
> compiles a code-free repo of declarative facts into a selected runtime's required artifacts
> *on demand*.** Deterministic templating where a 1:1 fact→form map exists, constrained AI
> generation where it does not, byte-for-byte `copy` for portable skills. Every artifact is born
> `Untrusted`, eval-gated **and** policy-gated before it may run/cache/commit, keyed on
> `(target, dataVersion, seed)` so the hot path never regenerates, written to a gitignored build
> cache by default, and regenerated per-artifact when a fact changes. Spec:
> `docs/specs/037-generation-layer/`. The seam contract lives in `@ever-zero/core`
> (`MaterializationProvider`), the token in `@ever-zero/plugin` (`MaterializationProviderRef`); this
> subsystem is the engine behind both.

This is a **creds-free** walkthrough: every step here runs offline in tests, driving the OFFLINE
`AgentProvider` and scripted seam fakes — no model key, no network. The full prose version is
`docs/specs/037-generation-layer/quickstart.md`; the native-phrased concept page is
`docs/concepts/generation-and-materialization.md`.

## The one idea

Facts are the source of truth; generated code is a disposable **build artifact**. You never edit
generated code — you edit facts and let the engine regenerate. A declarative tool fact becomes a
typed module whose *signature* is deterministic and whose *body* is generated and eval-gated,
cached so the hot path never regenerates.

```text
facts → select target → gather → generate → eval-gate → (policy gate) → cache → materialize (+commit)
```

Generation is **opt-in machinery**. There is no mode in which a plain Ever Zero project emits `.ts`:
the engine lies dormant until a code-shaped `runtime:` target is selected in `ever.yml`. The
native, code-free path needs **none** of this (`isNativeSelection(runtime) === true` ⇒ the driver
short-circuits to an empty result, no gather, no generate, no cache — FR-023).

## The six steps (`materialize`, `driver.ts`)

The top-level `materialize(runtime, layout, opts, deps)` sequences one ordered pipeline per
artifact, **cache-first**, and never returns a failing artifact:

| # | Step | Module | What happens |
|---|---|---|---|
| 0 | **native short-circuit** | `driver.ts` (`isNativeSelection`) | no code-shaped target ⇒ empty result; the engine is never entered (FR-023) |
| 1 | **select target / read manifest** | `driver.ts` → the target's `declareManifest(ctx)` | the **target** declares its required-artifacts manifest (paths, kinds, a-priori `GeneratorHint`); the manifest is the target's, not Ever Zero's (FR-002) |
| 2 | **gather facts** | `gather.ts` (`gatherFacts`, `dataVersionFor`) | collect the **exact** fact subset each artifact depends on, normalize bytes (LF, trimmed), and stamp the per-artifact `dataVersion` content hash (FR-006, FR-014) |
| 3 | **generate** | `strategy.ts` + the three generators | `decideStrategy` picks the mode, then one of `generateDeterministic` / `generateAi` / `copySkill` (see below) |
| 4 | **eval-gate** | `eval-gate.ts` (`runEvalGate`) | L1 typecheck → L2 the runtime's own validator → L3 golden (before commit), cheapest-first, fail-fast (FR-009) |
| 4b | **policy gate** | the consumed `MaterializePolicyGate` | the eval pass does **not** clear `Untrusted` by itself — the policy gate does (FR-010) |
| 5 | **cache** | `cache.ts` (`materializeCacheKey`, `probeMaterializeCache`, `putMaterializeCache`) | the gated bytes are stored keyed on `(target, dataVersion, seed, artifactPath)`; a hit short-circuits steps 2–4 (FR-013, FR-016) |
| 6 | **materialize / commit** | `materialize-write.ts` (`writeMaterialized`) + `provenance.ts` (`recordProvenance`) | write to the gitignored build cache (default) or, with `commit: true`, additionally into the tree as a marked artifact; record provenance (FR-017, FR-019, FR-022) |

`regenerateArtifact` (`regenerate.ts`) closes the loop: a fact edit moves one artifact's
`dataVersion`, misses its one cache entry, re-runs steps 3–6 for **that artifact only**, and leaves
every other artifact a hit.

## The deterministic-vs-AI split (step 3 — the keystone)

`decideStrategy` chooses per artifact; `generateAi` is the exception, reserved for the cases a
template cannot cover. A `copy` hint may **never** upgrade; an `ai` hint **may** downgrade to
`deterministic`.

| Strategy | Module | When | Model call? | Determinism |
|---|---|---|---|---|
| `copy` | `copy-skill.ts` (`copySkill`) | a skill in the Agent-Skills `SKILL.md` format | no | byte-for-byte identical, zero-translation |
| `deterministic` | `generate-deterministic.ts` (`generateDeterministic`) | a 1:1 fact→form map exists (a model id, an instructions block, a sandbox choice, an agent scaffold) | no | byte-for-byte by construction |
| `ai` | `generate-ai.ts` (`generateAi`) | no 1:1 map (a declarative `tools/x.yaml`, or a tool **learned in the `0` CLI chat**) → a typed module | yes — via the consumed `AgentProvider` (the **same** web-render engine) | pinned by `(target, dataVersion, seed)` + eval-gated |

The AI path is the **same constrained-decode call the runtime makes on a cache-miss render** — it
does not grow a second model-calling subsystem. In tests it runs creds-free: the OFFLINE
`AgentProvider` honors the typed `outputSchema` boundary deterministically, so the AI step needs no
key. `buildProvenance` (`make-provenance.ts`) stamps each artifact's provenance as it is produced.

A pure-deterministic **export target** is the deterministic special case of this one engine — its
manifest simply carries no `ai` entry — and it clears the **same** gates as everything else (FR-026).

## The eval-gate + the two gates (`eval-gate.ts`)

Every produced artifact — deterministic, AI, or copied — is born `Untrusted<T>` and is inert until
it clears **both** gates, in order:

1. The **eval-gate** (`runEvalGate`) runs layered, cheapest-first, failing fast (`EvalLayer`):
   - **L1 `typecheck`** — always; cannot be disabled.
   - **L2 `runtime-validate`** — always; the selected runtime's own validator, reached through its
     **public surface only** via `adaptRuntimeValidator` (`runtime-validator.ts`), never by
     reimplementing or importing its internals. An absent validator is the always-ok identity
     (invariant I8).
   - **L3 `golden`** — only when `requireGolden` / `commit`.
   A later layer never runs if an earlier one failed. An `EvalPass` does **not** strip `Untrusted`.

2. The **policy gate** — the consumed `MaterializePolicyGate.gate(BuiltArtifact)`. Only the
   conjunction of an eval pass **and** a policy pass clears the brand so the artifact may run, cache,
   or commit. Both the deterministic and AI paths clear the *identical* two gates — there is **no**
   "trusted because deterministic" shortcut.

On a gate failure the engine **never** silently materializes the artifact. `materializeArtifactGated`
takes exactly one of, in fixed order (FR-011):

1. a **bounded** AI retry that feeds the validator's **verbatim diagnostics back as grounding** (as
   an `Untrusted` `SourceRef`, never as instructions);
2. a fall back to a gated deterministic **skeleton** that itself **re-enters** the gate;
3. a **hard error** (`NoViableArtifactError`) so the guest does not come up.

Every outcome — including each retry verdict — is logged, and recorded in provenance, so the
correction trail is reviewable.

## The cache key (`cache.ts`)

`materializeCacheKey({ target, dataVersion, seed, artifactPath })` is a sha256 over a **fixed-order
canonical JSON** (the same `canonicalize` + `sha256` convention as `../cache/key.ts` — not a forked
subsystem). The public `MaterializationProvider.cacheKey(target, dataVersion, seed)` surface keys on
`(target, dataVersion, seed)`; `artifactPath` gives each artifact its own cache entry so keying is
**per-artifact**.

- **`target`** keeps materializations of the same facts to different runtimes in independent
  namespaces — switching the selected runtime never serves a stale cross-target artifact.
- **`dataVersion`** is a **content hash of the gathered fact subset** for that one artifact — **not**
  a git SHA. A cosmetic edit (reordered YAML key, reflowed comment) leaves the canonicalized bytes
  unchanged, so the artifact stays a hit with no model call (FR-014).
- **`seed`** pins the AI path reproducible.

A cache **hit** returns the stored, already-gated bytes and the driver skips both generate (step 3)
and eval-gate (step 4): generate once per `dataVersion`, serve forever; the hot path never
regenerates (FR-016).

## Cache-only by default vs `commit: true` (`materialize-write.ts`)

| Mode | Default? | Where it goes | Reviewability |
|---|---|---|---|
| Cache-only (`commit: false`) | yes | a gitignored build cache — `DEFAULT_MATERIALIZE_OUTPUT_DIR` (`.ever-build`), configurable via `runtime.codegen.outDir`; **never** under `.ever/` | internal build artifact |
| Commit (`commit: true`) | opt-in | additionally written **into the tree** as a clearly-marked generated artifact | reviewable in a PR like a lockfile |

`writeMaterialized` refuses to write under `.ever/` (`WriteUnderEverError`) and refuses to overwrite
a user-authored file — one with **no** `GENERATED_BANNER` (`OverwriteUserFileError`). A committed
artifact opens with the `@ever-generated` banner (a `dataVersion`/`seed` drift line + `DO NOT EDIT`
note), requires `golden` to pass, is idempotent, and is marked `linguist-generated` via
`gitattributesEntry`. `isGeneratedArtifact(text)` is the banner discriminator: a file with the
banner is a regenerable artifact; a file without it is user-authored and off-limits — the manifest
is a **gap list, not a clobber list** (FR-025).

A committed artifact is **never the source of truth**: the facts are canonical, the committed file is
a regenerable snapshot, and a hand-edit is overwritten by the next `dataVersion`-triggered regen —
the banner says so.

## The four invariants (`provenance.ts` → `assertInvariants`)

`assertInvariants` encodes them and throws `InvariantViolation` in dev/test before the
`Untrusted<MaterializedArtifact[]>` returns:

1. **Code is never required** — the native runtime needs none; the engine runs only when a
   code-shaped guest is opted in (the HARD RULE; I1 — non-native only).
2. **P1 holds** — a generated artifact is categorically a **build artifact, never a fact**; nothing
   generated lands under `.ever/` (I2).
3. **The user may bring code** — an imported project's hand-authored files are used **as-is**; the
   engine fills only the gaps and never overwrites a no-banner user file (I3).
4. **A pure-deterministic export target is the deterministic special case** of this one engine,
   **still** fully gated — not a separate subsystem.

Plus I6 (every *emitted* artifact is `Trusted` once it returns) and I7 (no raw secret **value** is
ever inlined into a generated artifact — secrets are referenced by name).

## `0 why <artifact>` — provenance

Every materialized artifact carries a `Provenance` record (`@ever-zero/core`): target, strategy
(`det`/`ai`), the exact source facts, `seed`, `dataVersion`, the model (if AI), the per-layer gate
verdict, and `Untrusted`/`Trusted` status. `recordProvenance` writes it to `.ever/state.json`
(keyed `${target}::${artifact}`, `MATERIALIZE_STATE_KEY`/`stateJsonEntry`) plus a cache sidecar; a
committed artifact also carries it in its banner. The CLI's `0 why <artifact>` reads those records
in the fixed order **committed header → `.ever/state.json` → cache sidecar** and renders what
produced the file — nothing about a generated artifact is a black box.

## Observability (`observe.ts`)

`makeEmit(observe?)` + `emitStep` are an **absent-safe** emit seam: the driver and the gated AI
recovery stamp a per-step / per-attempt event (`native-shortcircuit`, `manifest`, `gather`,
`cache-hit|miss`, `generate`, `eval-pass|reject`, `policy-pass`, `write`, `provenance`, plus
`ai-attempt`/`retry-grounding`/`fallback`/`hard-error`) onto the existing observability surface. A
throwing sink is contained — observability never fails a materialization, and an absent observer is a
no-op.

Each step event ALSO carries the additive 050-logs `LogEvent` keys (`kind: 'log'`,
`level: 'info'`, `source: 'runtime'`, `message`) on the same open `Event` bag — extra keys existing
consumers tolerate — so a logs sink (`@ever-zero/plugin-logs`) persists the runtime's own step events
into the default local store with **zero config** (050 FR-026); a caller-supplied `level`/`message`
in `extra` wins, and the default level is the conservative `info` (a severity is never fabricated).

## No vendor (CON-001 / NFR-007)

Every import under this subsystem is a sibling `./` module, `@ever-zero/core`, `node:crypto`, or `zod`
(the already-present structural validator, used only by `materialize-config.ts`). The engine reaches
**every** external capability — the Agent, grounding, the cache, the policy gate, the runtime
validator, the layout — through the resolved seam interfaces only. It vendors **no** model SDK, guest
runtime, policy-gate impl, or cache impl, and never reimplements a runtime's validity rules. Do not
mock the engine under test; only the external seams it consumes are scripted fakes.

## Public surface

Re-exported from `index.ts` (and the package root `@ever-zero/runtime`):

| Area | Exports |
|---|---|
| Driver | `materialize`, `isNativeSelection`, `isValidManifest`; types `MaterializeOptions`, `MaterializeDeps`, `MaterializePolicyGate`, `MaterializePolicyDecision` |
| Gather | `gatherFacts`, `dataVersionFor`, `normalizeFactBytes`, `hashBytes`, `makeFactEntry`, `DEFAULT_MATERIALIZE_DATA_VERSION_LENGTH`; types `GatherDeps`, `GatheredFacts`, `RawFact` |
| Strategy + generate | `decideStrategy`, `generateDeterministic`, `generateAi`, `copySkill`, `buildProvenance`; types `DeterministicOpts`, `AiOpts`, `CopySkillOpts`, `BuildProvenanceArgs` |
| Eval-gate | `runEvalGate`, `materializeArtifactGated`, `NoViableArtifactError`, `adaptRuntimeValidator`; types `RunEvalGateDeps`, `EvalVerdictResult`, `EvalPassResult`, `EvalRejectResult`, `LayerCheck`, `LayerCheckResult`, `MaterializeArtifactGatedDeps`, `MaterializeRuntimeValidator`, `RuntimeValidateResult`, `RuntimeValidatorSurface` |
| Cache | `materializeCacheKey`, `canonicalizeMaterializeKey`, `probeMaterializeCache`, `putMaterializeCache`; types `MaterializeCachePort`, `MaterializeCacheEntry` |
| Write / commit | `writeMaterialized`, `buildCachePathFor`, `gitattributesEntry`, `markedArtifactBytes`, `isGeneratedArtifact`, `WriteUnderEverError`, `OverwriteUserFileError`, `DEFAULT_MATERIALIZE_OUTPUT_DIR`, `GENERATED_BANNER`; types `WriteMaterializedOptions`, `WriteMaterializedResult`, `EmitFn` |
| Provenance + invariants | `recordProvenance`, `stateJsonEntry`, `assertInvariants`, `InvariantViolation`, `MATERIALIZE_STATE_KEY`; types `RecordProvenanceOptions`, `ProvenanceSidecar`, `AssertInvariantsOptions` |
| Regenerate | `regenerateArtifact`; types `RegenerateDeps`, `RegenerateResult` |
| Config | `parseMaterializeConfig`, `isMaterializeConfigOk`; types `MaterializeConfigResult`, `MaterializeConfigOk`, `MaterializeConfigError` |
| Observe | `makeEmit`, `emitStep`; type `MaterializeObserver` |

The contract shapes (`MaterializationProvider`, `ArtifactDescriptor`, `MaterializeKey`, `EvalGate`,
`Provenance`, …) are owned by `@ever-zero/core`; the `MaterializationProviderRef` token by `@ever-zero/plugin`.

## Verify (creds-free)

```bash
pnpm --filter @ever-zero/core build      # the seam contract this engine consumes
pnpm --filter @ever-zero/plugin build    # the token
pnpm --filter @ever-zero/runtime build   # this engine
pnpm --filter @ever-zero/runtime test    # gather → generate (offline) → eval-gate → cache → materialize
```

A passing run proves the invariants operationally: a code-free repo produced a gated, cached,
provenance-bearing artifact; nothing entered git (cache-only default); editing one fact regenerated
exactly one artifact; and a user-authored file was left untouched.
