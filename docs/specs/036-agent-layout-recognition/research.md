# Research: Agent layout & convention recognition (dual/multi)

**Spec**: ./spec.md · **Repo**: ever · **Phase**: 0 (research → decisions)

> Scope recap: a native `ProjectLayoutRef` that recognizes MULTIPLE agent layouts /
> conventions AS-IS with no file moving — the `.ever/` tree, a generic filesystem agent
> layout (an `agent/` subtree), and repo-root instruction / skill / memory / knowledge /
> sub-agent / hook / workflow conventions. `.ever/` is the default when none is present;
> the active layout/folders are configurable via an `ever.yml` `layout:` map; precedence is
> `ever.yml layout:` → `.ever/` → the single present convention (logged). Every decision
> below is **proposed** — the only layout concept in the repos today is `KernelOptions.root`
> (`packages/kernel/src/config/select.ts`), and `.ever/` is *declared* but never
> *scanned* (`packages/core/src/onramp/dotever.ts`). Citations are to the design and the Constitution principles (P1–P12).

---

## Decision 1 — One always-on native resolver, not a swappable provider

**Decision.** Layout recognition is owned by a single, always-on, no-plugin, resolved-once-
at-boot native resolver minted as `ProjectLayoutRef = defineToken<ProjectLayout>('ever.layout')`.
It is a typed token other code depends on, but — unlike every other `ProviderRef` — there is
exactly **one** resolver and no plugin behind it; what varies per project is the
`ProjectLayout` it produces, not the implementation.

**Rationale.** Resolution is a *bootstrap-order* concern: the kernel cannot read an `ever.yml`
`layout:` block to decide which layout plugin to load, because *finding and parsing* `ever.yml`
is itself a layout question (the file may be any of `ACCEPTED_CONFIG_NAMES`,
`packages/core/src/onramp/contract.ts`). Layout resolution must therefore complete
*before* provider/runtime selection consumes it, which means it cannot be a token-selected
provider. Making recognition a plugin would also make a **default capability** (recognizing
`.ever/`) contingent on a plugin being installed — a violation of OSS-only defaults (an Ever Zero
with no plugins must still find `.ever/`). An always-on native resolver is the only design
that keeps the code-free, plugin-free path fully functional (Constitution P8, P9).

**Alternatives considered.**
- *A `LayoutProviderRef` swappable like `GitProviderRef`* — rejected: a winner-take-all
  provider needs the layout already resolved to be selected, a circular dependency; and it
  would gate `.ever/` recognition on a plugin.
- *Push layout parsing into `@ever-zero/kernel`* — rejected: the kernel reads only a
  `DeclarativeSelection { providers, extensions, secrets? }` and "never opens `ever.yml`
  itself" (`select.ts`). Keeping that contract unchanged is the cleanest additive insertion;
  the host/CLI already parses config and is the correct layer (Decision 4).
- *No seam — keep hardcoding folders in each consumer* — rejected: the memory tool's
  `MEMORY_ROOT`/`normalizeMemoryPath` already proves per-tool path logic does not compose;
  centralizing it is the whole point (Decision 6).

---

## Decision 2 — `locate()` returns many bindings; `resolve()` returns one

**Decision.** The resolved `ProjectLayout` exposes two lookups per concept:
`locate(concept): readonly LayoutBinding[]` returns **all** bindings (dual/multi), and
`resolve(concept): LayoutBinding | undefined` applies precedence to return the single
authoritative one. Dual recognition lives in the *return type*, computed once — not in ad-hoc
per-consumer logic.

**Rationale.** Recognition is dual/multi by design: memory can resolve to `.ever/memory/`
**and** a root `memory/` simultaneously (§4). Set-shaped, content-
addressable concepts (skills, knowledge) read every path; single-source concepts (instructions,
tools, agents) need one. Encoding "many vs one" as two methods over one precedence computation
keeps both behaviors driven off the same rule and removes the temptation for each loader to
re-derive folders. Downstream seams that *merge* sources call `locate`; seams that need a
single source of truth call `resolve`.

**Alternatives considered.**
- *Always return one folder* — rejected: would forbid the free dual-read of
  `.ever/memory/` + `memory/` that is the lowest-cost recognition in the program.
- *Always return a list and make every consumer pick* — rejected: pushes precedence logic
  back into consumers, the exact fragmentation this seam removes.
- *A flag per call (`{ all: true }`)* — rejected: two named methods are clearer at call
  sites and let the types differ (`[]` vs `| undefined`).

---

## Decision 3 — Resolve in `select`/`resolve`, before provider/runtime selection; freeze for the process

**Decision.** `detect(root)` runs in the kernel lifecycle's **`select` → `resolve`** phases,
**before** `model:resolve` binds the winning Agent. The result is cached as a frozen
`LayoutResolution` for the process lifetime; the hot path never re-scans the filesystem.

**Rationale.** Every downstream seam must consume an *already-resolved* layout: the Agent
seam, the proposed materialization layer, and the grounding seam all read the same
`ProjectLayout` rather than re-scanning. The rule is **layout-before-selection**
(`packages/kernel/src/lifecycle/phases.ts` defines the fixed phase order
`load → config → select → resolve → register → …`). Freezing matters for the generation
layer: a materialization cache keyed on `(target, dataVersion, seed)` includes the resolved
fact-set in `dataVersion`, so the layout must be fixed before any materialization runs; a
layout that could shift mid-process would invalidate that cache contract (P4 cache-first).

**Alternatives considered.**
- *Lazy per-request resolution* — rejected: breaks the cache-key invariant and re-scans the
  disk on the hot path.
- *Resolve in `load` (before `config`)* — rejected: the `ever.yml` `layout:` override is
  merged in the `config` deep-merge waterfall, so detection must read the merged override,
  which is available at `select`, not `load`.

---

## Decision 4 — The `ever.yml` `layout:` override is parsed by the host, never by the kernel

**Decision.** The proposed `layout:` map is parsed by the **host/CLI** (the same layer that
already extracts `providers:`/`extensions:` into a `DeclarativeSelection`) and handed to the
resolver as a `LayoutOverrides` map. The kernel's `select.ts` contract does not change; the
layout is resolved *above* the kernel.

**Rationale.** This mirrors the existing selection idiom exactly: the kernel "never opens
`ever.yml` itself"; the host parses config and passes a selection in (`select.ts`). Riding the
same channel makes the feature strictly additive — no kernel change — and is why it can land
before the richer runtime-lifecycle work (P9 lifecycle untouched).

**Alternatives considered.**
- *Teach the kernel to read `layout:`* — rejected: expands the kernel's minimal contract and
  couples it to a layout vocabulary it deliberately does not own.
- *A separate `layout.yml` file* — rejected: adds a second config artifact; P1 prefers one
  declarative `ever.yml`, and `ACCEPTED_CONFIG_NAMES` already enumerates the config surface.

---

## Decision 5 — Precedence: explicit `ever.yml layout:` → `.ever/` → single present convention → default

**Decision.** For each concept independently, the resolver computes the authoritative binding
by a strict total order: (1) an explicit `ever.yml` `layout:` entry wins unconditionally;
(2) else the `.ever/` location, if present, wins; (3) else the single present non-`.ever/`
convention wins; (4) else the concept falls back to its `.ever/` *default path* (for greenfield
writes). There is **no** global "this repo is convention X" flag — a repo may be partly `.ever/`
and partly repo-root, decided concept-by-concept.

**Rationale.** `.ever/` beats foreign conventions at step 2 because it is Ever Zero's own namespace:
if an author has both an Ever Zero tree and a foreign convention for the same concept, the Ever Zero tree
is the more-intentional signal (it was created *for Ever Zero*). Foreign conventions win only when
Ever Zero has no opinion of its own on disk. Per-concept evaluation is what makes "no file moving,
partial layouts Just Work" true: skills can resolve to `.ever/` while tools resolve to the
repo-root convention, each logged independently (§4).

**Alternatives considered.**
- *Repo-root convention beats `.ever/`* — rejected: would let a stray foreign folder shadow a
  Ever Zero author's explicit `.ever/` intent.
- *Whole-repo convention flag* — rejected: forbids legitimate mixed/partial repos and would
  force a wholesale "convert", violating the no-file-moving rule.
- *First-match-wins by scan order* — rejected: non-deterministic and unexplainable.

---

## Decision 6 — Dual-read is the `normalizeMemoryPath` trick, generalized; union only for set-shaped concepts

**Decision.** Concepts whose conventions differ only by *folder* collapse to one
`LayoutBinding` with multiple `paths`. The default when two conventions describe one concept is
**exclusive selection** (`.ever/` wins), with **additive union** reserved for the two
set-shaped, dedup-able, read-only-grounded concepts — **skills** and **knowledge** — where
`.ever/` is listed first and the foreign convention appended.

**Rationale.** The memory tool already roots at `MEMORY_ROOT = ".ever/memory/"` and
`normalizeMemoryPath` already strips a leading `memory/` prefix
(`packages/plugins/provider-ai-sdk/src/memory-tool.ts`); recognizing a root `memory/` is
therefore one binding with two paths, not a new subsystem — the smallest diff in the program.
Skills are Agent-Skills `SKILL.md`, byte-identical wherever they sit, so reading both
`.ever/skills/` and `skills/` is zero-translation; grounding already autodiscovers *any*
content folder (P5), so union for knowledge is the existing behavior. Memory stays *exclusive*
because writes must have one unambiguous target — two write-roots are ambiguous; an author who
truly wants both says so via an explicit `layout:` list.

**Alternatives considered.**
- *Union everything* — rejected: ambiguous writes for memory; conflicting single-identity for
  instructions.
- *Exclusive everything* — rejected: loses the free skills/knowledge merge that grounding
  already performs.
- *A new second memory store for `memory/`* — rejected: both paths resolve to the *same*
  unstorage space via the existing root + `normalizeMemoryPath`; never a fork.

---

## Decision 7 — Generic conventions: `.ever/` tree, repo-root convention set, filesystem agent subtree

**Decision.** The resolver recognizes three generic conventions, named natively:
`'ever'` (the `.ever/` tree, the default), `'repo-root'` (instruction/skill/memory/knowledge/
sub-agent/hook/workflow files laid out directly at the repository root), and `'filesystem'`
(a self-contained filesystem agent layout under an `agent/` subdirectory). The recognized
repo-root instruction filenames are the common open conventions Ever Zero reads natively —
`agent.yaml` (manifest), `SOUL.md` (identity), `RULES.md`, `DUTIES.md`, `PROMPT.md`, and a
sectioned `AGENTS.md`.

**Rationale.** This feature is phrased entirely as *native Ever Zero capability* in generic terms
(Constitution discipline). The repo-root convention is signalled by the required pair
`agent.yaml` **and** `SOUL.md` (a lone `SOUL.md` is recognized only as an Ever Zero *instructions*
input, not as a repo-root layout). The filesystem agent subtree is signalled by an `agent/`
directory containing an entry module, and — because it implies an executing guest runtime — it
counts only when an external runtime plugin is enabled (Decision 8). Concrete mappings to any
specific third-party convention live in the dedicated integration-plugin feature (045), not
here.

**Alternatives considered.**
- *Name specific external conventions here* — rejected: violates native-phrasing discipline;
  that belongs to the integration-plugin spec (045).
- *Treat any root markdown as a layout* — rejected: too broad; the `agent.yaml`+`SOUL.md` pair
  is the precise, low-false-positive signal, and `AGENTS.md` is context-gated (Decision 9).

---

## Decision 8 — The filesystem (`agent/`) convention is plugin-gated; `.ever/` never is

**Decision.** The `agent/`-subtree fingerprint counts **only when an external runtime plugin
is enabled**. A bare `agent/` directory in a repo with no such plugin is *not* recognized as a
filesystem layout — it is left untouched and the resolver falls through to `.ever/`. Recognizing
`.ever/` (and the repo-root convention) never requires a plugin.

**Rationale.** An `agent/` subtree of code implies an executing guest runtime; recognizing it
when no runtime can run it would (a) risk a false positive on an unrelated `agent/` folder and
(b) bake a non-OSS assumption into the default path. Plugin-gating keeps the OSS-only default
free of any external-framework assumption: recognition of `.ever/` is always free; recognition
of the filesystem subtree is always opt-in, exactly tracking whether a runtime is selected
(OSS-only-defaults rule).

**Alternatives considered.**
- *Always recognize `agent/`* — rejected: false-positive risk and an OSS-default violation.
- *Gate `.ever/` too* — rejected: would make the default capability plugin-dependent.

---

## Decision 9 — `AGENTS.md` is context-gated: repo-tooling vs served-agent instruction

**Decision.** `AGENTS.md` is recognized in two distinct senses, discriminated by the *presence
of a detected agent layout* (an `agent.yaml`): at the repo root with no agent layout it is
**repo-tooling guidance** (about the codebase, not fed to a served agent); inside a detected
repo-root agent layout it is a **served-agent instruction input**. The resolver logs which
sense it chose. Ever Zero reads a single sectioned `AGENTS.md` that may carry both general guidance
and agent-instruction sections; the relevant sections route to instruction assembly.

**Rationale.** `AGENTS.md` is the one filename that means two things; recognizing it wrongly
would leak codebase instructions into a served agent or drop real instructions. Gating on
`agent.yaml`-presence is the unambiguous discriminator (the manifest is the signal that a
directory describes a *served* agent). Unifying on one sectioned file avoids a
second instruction artifact (§3.10).

**Alternatives considered.**
- *Two separate files* — rejected: one sectioned `AGENTS.md`.
- *Always treat `AGENTS.md` as served-agent instructions* — rejected: leaks repo-tooling
  guidance into served output.

---

## Decision 10 — Log every binding via the existing `ObservabilityPoint`; back `0 why layout`

**Decision.** The resolver emits exactly one structured decision record per concept on the
existing `ObservabilityPoint` (`{name, emit}`, event `ever.layout.binding`), carrying the
chosen `convention`, `path`, `source` (`config | dotever | detected`), and the alternative
candidates. The same `LayoutDecision` record backs a `0 why layout` author-facing explanation.

**Rationale.** A resolver that silently picks folders is unusable in a system whose pitch is
traceability. Logging hangs off an existing surface (the same point built-in OTel spans use,
`runtime/src/trace/telemetry.ts`) — no new telemetry mechanism. One source, two audiences (the
boot trace for operators, the CLI explanation for authors) is the one-source-every-audience
principle (P7) applied to the resolver. It also gives the hosted tier a hook: the existing
re-bake/watch path classifies `.ever/` structural paths and can record a detected-layout signal
from the same vocabulary (§4.8).

**Alternatives considered.**
- *Silent resolution* — rejected: violates the "log the choice" rule; mystifies authors with
  both folders.
- *A new telemetry channel* — rejected: `ObservabilityPoint` already exists and is the right
  surface (P7).

---

## Decision 11 — Strictest posture: filesystem-read-only over root, no secrets, no network, no writes

**Decision.** `detect(root)` only *reads*: it walks the root, stats files, and reads marker
files. It performs **no writes, no renames, no network**, and never reads secrets. Its
least-privilege manifest declares `filesystem.read: ['<root>/**']` and nothing else.

**Rationale.** `ProjectLayoutRef` is the one component that, by design, reads the *entire* repo
root on *every* boot. That is precisely why its posture is the strictest in the system: a
scan-everything component with write or secret access would be the single most dangerous seam.
Read-only structure-recognition enforces the no-file-moving guarantee at the one place that
could violate it, and keeps layout resolution clear of the by-name-only `secrets:` map (P9).

**Alternatives considered.**
- *Let the resolver "auto-convert" a repo to a canonical layout* — rejected: violates
  no-file-moving and the additive rule.
- *Allow network (e.g. fetch a remote layout)* — rejected: out of scope and against
  least-privilege; recognition is a local, side-effect-free read.

---

## Decision 12 — Ship in two additive stages (v1 resolver, v2 runtime/materialization interplay)

**Decision.** The seam ships v1 = resolver + per-concept bindings + dual recognition + override
map + logging; v2 = layout × runtime/materialization interplay (a selected guest runtime
declares the concepts it needs and the resolver reconciles them with detection and the
artifacts a materialization target generates). This feature (036) owns **v1**; v2 is recorded
as a forward seam and built with the runtime-lifecycle and generation-layer features.

**Rationale.** v1 is the cheap, high-value foundation and is mostly *free* (recognizing the
repo-root convention is "largely a layout-resolver change, not a new engine"). v1 keeps working
unchanged when v2 lands — never-remove, additive-only. Splitting this way lets recognition land
in Phase 0/1 without waiting on the runtime seam.

**Alternatives considered.**
- *Ship v1+v2 together* — rejected: couples a free, early win to later runtime work and delays
  it needlessly.
- *Bake runtime-awareness into v1* — rejected: violates the OSS-default rule (v1 must work with
  no guest runtime) and over-fits the resolver to a runtime it does not need.

---

## Resolved unknowns / inputs to design

- **Concept set** (Decision 2, 6): the eight core concepts the `layout:` map keys — `memory`,
  `skills`, `instructions`, `tools`, `agents`, `hooks`, `workflows`, `knowledge` — plus the
  cross-runtime `channels` and `schedules` the resolver also binds. → `data-model.md`,
  `contracts/agent-layout-recognition.ts`.
- **Config-name vocabulary** (Decision 4): reuse `ACCEPTED_CONFIG_NAMES` /
  `ROOT_CONFIG_NAME = "ever.yml"` verbatim; the resolver mints no new config names.
- **`layout:` value forms** (Decision 5): a bare path, a named convention
  (`ever | repo-root | filesystem`), a `{ from, path }` pair, or an ordered list (union, for
  `skills`/`knowledge` only). → `data-model.md` §value forms,
  `contracts/agent-layout-recognition.schema.json`.
- **Decision-record shape** (Decision 10): `ever.layout.binding` event +
  `LayoutDecision` (`chosen`, `locations`, `considered`, optional `warning`). → contracts.
