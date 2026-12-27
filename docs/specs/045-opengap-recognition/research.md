# Research: OpenGap standard recognition (`@ever-zero/plugin-opengap`)

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever · **Phase**: 0 (research → decisions)

> Scope recap: an **opt-in compatibility plugin `@ever-zero/plugin-opengap`** that lets Ever Zero
> **recognize and run agents authored to the external OpenGap open standard** — its git-native
> `agent.yaml` / `SOUL.md` / `RULES.md` / `DUTIES.md` / `AGENTS.md` / `PROMPT.md` /
> `skills/<n>/SKILL.md` / `knowledge/` / `memory/` / `hooks/` / `workflows/` / `compliance/` /
> `agents/<n>/` conventions — **AS-IS, with no file moving**, by registering the concrete
> OpenGap convention against the **native layout-recognition seam (036, `ProjectLayoutRef`)**
> and the **generation/materialization seam (037, `MaterializationProviderRef`)**, plus the
> risk-tier engine (039) for `compliance/`. Ever Zero **supports the standard** (the way an editor
> supports a file format); it does **not** vendor, fork, or reimplement GitAgent's code, and it
> is **never the default** (the native `.ever/` path is). Every decision below is **proposed**;
> citations are to the design, the OpenGap FACTS pack, and the Constitution principles. The OpenGap standard is an
> **external OSS project** (`opengap` CLI / `gitagent` runtime, MIT/Apache); we cite its
> **public, documented file conventions and schemas** only.

---

## Decision 1 — Ship as ONE opt-in integration plugin, never a core default

**Decision.** OpenGap-standard support ships as a single opt-in plugin package,
`@ever-zero/plugin-opengap`, selected by token in `ever.yml` (`providers`/`extensions`). It is
**never** loaded by default and adds **no** behavior to a project that does not select it. The
native `.ever/` path and the generic repo-root recognition that already lands in core (036)
remain the defaults and are untouched by this package.

**Rationale.** OpenGap is an **external standard with an external reference runtime** (GitAgent
over pi-ai). Per the binding rules, every runtime/standard integration is **opt-in** and the
**OSS-default native path is the default** ("OSS-only
defaults"). Making OpenGap recognition a default capability would couple a fresh Ever Zero to an
external convention vocabulary and (for the *run* path) to the pi-ai-lineage toolchain — exactly
what the OSS-only rule forbids. A plugin keeps the line crisp: a reader of the Ever Zero repo
concludes "Ever Zero is its own framework that can **also** recognize and run OpenGap agents via an
optional plugin," never "Ever Zero is GitAgent" (litmus test).

**Alternatives considered.**
- *Fold OpenGap recognition into core 036* — rejected: 036 deliberately recognizes the
  **generic** repo-root convention (a `SOUL.md`/`RULES.md`/`AGENTS.md` family) **without naming
  the standard** (036 Decision 7). The *concrete* OpenGap mapping — its `agent.yaml` schema, its
  `compliance/` risk-tier files, its `hooks/hooks.yaml` event set — is exactly the
  standard-specific detail that belongs in the named integration plugin, not core.
- *Two plugins (recognize vs run)* — rejected: the recognize and run halves share one manifest
  reader and one provenance story; splitting them doubles the surface for no user benefit. The
  *run* leg is internally staged (Decision 11) but ships in one package.
- *A `create-ever-zero` template that converts an OpenGap repo to `.ever/`* — rejected: conversion
  moves files and discards the standard's git-native audit trail; the whole point is **as-is**
  recognition (Decision 2). A migration tool is a different, non-goal
  feature.

---

## Decision 2 — Recognize the standard AS-IS; never move, rename, or "convert" a file

**Decision.** The plugin recognizes an OpenGap repository **exactly as it sits on disk** and
produces only an in-memory binding into the native runtime. It **never** moves, renames,
deletes, rewrites, or "converts" any OpenGap file, and it never writes into the OpenGap fact
files (`agent.yaml`, `SOUL.md`, `skills/`, `memory/`, …). The on-disk repo a user cloned stays
byte-identical.

**Rationale.** This is the non-destructive guarantee 036 already makes for the generic
convention (036 FR-002), specialized to the named standard. OpenGap's core thesis is
"the agent **is** the git repo; clone it, get the agent" with `git log`/`git blame`/`git revert`
as the audit and rollback surface (FACTS §A "git-native"). Moving or rewriting files would
destroy precisely the property the standard exists to provide, and would violate Ever Zero's own
"recognize as-is, no file moving" rule and the additive rule. Recognition reads; it does not run or rewrite.

**Alternatives considered.**
- *Normalize OpenGap files into `.ever/` shapes on first boot* — rejected: file-moving;
  destroys the git-native audit trail; violates additive-never-remove.
- *Rewrite `agent.yaml` into `ever.yml`* — rejected: two sources of truth and a destructive
  edit; the plugin reads `agent.yaml` as facts, it does not transcribe it.

---

## Decision 3 — Register the concrete OpenGap convention against `ProjectLayoutRef` (036), don't re-implement recognition

**Decision.** The plugin contributes the **concrete OpenGap binding** to the native layout
resolver (036). When enabled, it teaches `ProjectLayoutRef` how an OpenGap repo lays out each
**Concept** (instructions, memory, skills, tools, agents, hooks, workflows, knowledge — plus the
standard's `compliance/`), so the resolver returns `LayoutBinding`s pointing at the real OpenGap
paths. It introduces **no** second layout walker and **no** parallel fact store; it is a
provider of *convention knowledge* to the existing resolver.

**Rationale.** 036 already owns the recognition machinery (per-concept `locate`/`resolve`,
precedence, dual/multi, the `0 why layout` decision record). The 036 generic `repo-root`
convention recognizes the *family* of root instruction files; this plugin supplies the
*standard-specific specifics* — the required `agent.yaml`+`SOUL.md` pair as the OpenGap
fingerprint, the `memory/` substructure (`MEMORY.md`/`context.md`/`key-decisions.md`/
`daily-log/`), the `hooks/hooks.yaml` event mapping, the `compliance/` files. Riding 036 means
OpenGap memory dual-reads with `.ever/memory/` **for free** (the `normalizeMemoryPath` trick,
FACTS §C.3) and OpenGap skills union with `.ever/skills/` **verbatim** (Agent-Skills are
byte-identical, FACTS §A.1). Re-implementing recognition here would fork 036 and break the
single decision-record story.

**Alternatives considered.**
- *A standalone OpenGap loader that bypasses `ProjectLayoutRef`* — rejected: a second walker,
  a second precedence story, and no `0 why layout` integration; duplicates 036.
- *Hard-code OpenGap paths in each consumer* — rejected: the exact fragmentation 036 removed
  (FACTS §C.3; 036 Decision 1).

---

## Decision 4 — Assemble ONE system prompt from the OpenGap instruction files, in the standard's documented order

**Decision.** The plugin reads the OpenGap instruction set — `SOUL.md` (identity),
`RULES.md` (hard constraints), `DUTIES.md` (role/SOD prose), the **agent-instruction sections**
of a sectioned `AGENTS.md`, and `PROMPT.md` (system-prompt assembly) — and assembles them into
Ever Zero's instruction set in a **deterministic, documented order** that mirrors the standard's own
loader order: title → identity (`SOUL`) → hard rules (`RULES`) → duties (`DUTIES`) → fallback
(`AGENTS` sections) → prompt framing (`PROMPT`) → (memory/knowledge/skills/sub-agent blocks are
contributed by their own concepts). The assembled instructions feed the **same** native
instruction-assembly path 041 owns; the plugin supplies ordered *content*, not a new assembler.

**Rationale.** The standard pins a specific assembly order for its files (the GitAgent loader's
deterministic order: title → SOUL → RULES → DUTIES → AGENTS → memory → knowledge → skills →
workflows → sub-agents → examples → compliance, FACTS §B). Honoring that order is what makes a
recognized OpenGap agent behave like the standard intends; choosing a different order would
silently change the agent. Determinism (same files → same assembled prompt) is the
Principle-3-spirit and matches 036 FR-010 / 041. `AGENTS.md` is treated as **sectioned** (036 Decision 9): one file serves both repo-tooling and served-agent instructions,
and only the agent-instruction sections route into assembly.

**Alternatives considered.**
- *Invent an Ever Zero-specific instruction order* — rejected: changes the recognized agent's
  behavior away from the standard; defeats "run it as-is."
- *Concatenate all root markdown blindly* — rejected: non-deterministic and would pull
  repo-tooling guidance into served output (the `AGENTS.md` two-meanings trap, 036 Decision 9).

---

## Decision 5 — `agent.yaml` is read as FACTS and mapped onto `ever.yml`-equivalent config; never transcribed to a file

**Decision.** The plugin parses the OpenGap **`agent.yaml`** manifest (validated against the
standard's published JSON Schema for shape) and maps its fields onto the runtime config Ever Zero
already consumes: `model{preferred, fallback[], constraints{...}}` → the Agent's model selection
(`AgentProvider` model field + `GenOpts`), `runtime{max_turns, temperature, timeout}` → the
corresponding generation options, `skills[]`/`tools[]`/`agents{}` → the concept bindings,
`compliance{}` → the risk-tier engine (Decision 9). `agent.yaml` is read **as declarative
facts** at boot; it is **never** rewritten into an `ever.yml` on disk, and a project may keep
**both** `agent.yaml` (the OpenGap manifest) and `ever.yml` (Ever Zero selection/overrides) side by
side — `ever.yml` selects the plugin and may override; `agent.yaml` supplies the agent's
declared facts.

**Rationale.** `agent.yaml` is OpenGap's only strictly-schema'd file and the manifest the
standard treats as canonical (FACTS §A.2). Reading it as facts (not transcribing it) keeps **one
source of truth** for the agent's declaration and upholds P1 (declarative facts; no generated
config file masquerading as a fact). Mapping rather than importing means Ever Zero honors fields it
understands and **ignores `additionalProperties: false`-rejected unknowns** the way the standard
does, while never claiming to support a field it does not. The `ever.yml` + `agent.yaml`
coexistence mirrors 036's "config optional / both-can-coexist, precedence logged" model.

**Alternatives considered.**
- *Generate an `ever.yml` from `agent.yaml`* — rejected: a destructive write + a second source of
  truth; violates as-is recognition (Decision 2) and P1.
- *Require the user to hand-translate `agent.yaml`* — rejected: defeats "recognize as-is"; the
  whole value is zero manual porting.

---

## Decision 6 — Skills are copied/loaded BYTE-FOR-BYTE; the standard adopts the same Agent-Skills format Ever Zero uses

**Decision.** OpenGap `skills/<n>/SKILL.md` are recognized and used **verbatim, zero-translation**
— loaded into Ever Zero's skills loader as-is on the native path, and **copied byte-for-byte** (never
generated, never AI-touched, never schema-transformed) when a code-shaped guest runtime needs
its skill slot materialized (037 `copy` strategy). No OpenGap-specific skill transform exists.

**Rationale.** OpenGap adopts the **Anthropic Agent-Skills standard** (agentskills.io) **verbatim**
for `skills/` (FACTS §A "adopts Anthropic Agent-Skills"), which is the **identical** format Ever Zero
already uses (`SkillRef`/`SkillManifest`, FACTS §C.1 "NATIVE (identical)"). This is the single
largest free interop win and is already the rule in both 036 (union, byte-identical) and 037
(FR-008, the `copy` strategy that "may NEVER upgrade"). Translating skills would be strictly
worse than copying them and would risk diverging from the shared standard.

**Alternatives considered.**
- *Re-emit skills through the AI generation path* — rejected: forbidden by 037 FR-008 (skills are
  `copy`, never `ai`); pointless given format identity.
- *Maintain an OpenGap→Ever Zero skill adapter* — rejected: there is nothing to adapt; the formats are
  the same standard.

---

## Decision 7 — `tools/<n>.yaml` are recognized as declarative facts; typed code is MATERIALIZED on demand via 037, never required

**Decision.** OpenGap `tools/<n>.yaml` (MCP-compatible tool definitions with input/output JSON
Schema, optionally with a `.py/.sh/.js` impl) are recognized as **declarative tool facts**. On
the **native** Ever Zero runtime they are run from YAML directly (no code needed). When a **code-shaped
guest runtime** is opted in and requires a typed tool module, the **generation layer (037)**
materializes it — deterministic templating where a 1:1 map exists, constrained AI generation
(the web-render engine) where not — eval-gated, `Untrusted` until the policy gate clears it,
cached by `(target, dataVersion, seed)`. If the OpenGap repo **already ships** a tool impl, 037
uses **that file as-is** and generates only what is missing (037 FR-025). Generated code is a
build artifact outside the fact tree; **code is never required** to recognize or run an OpenGap
agent on the native runtime.

**Rationale.** This is exactly the generation-layer contract (037), applied to the standard's
tool files. OpenGap is **declarative-over-programmatic** ("MD for prose, YAML for structure; the
default is data" — no code required, FACTS §A philosophy P3), so a `tools/x.yaml` with no impl is
the common case and the native runtime handles it without codegen — preserving Ever Zero's HARD RULE
that code is never required. When a guest runtime that *needs* typed code is
enabled, 037 is the one engine that produces it; the plugin does not grow a second codegen path.
OpenGap's own "export adapters" are *deterministic* renderers — the **deterministic special case**
of 037's one engine (FACTS §D; 037 FR-026), not a separate subsystem.

**Alternatives considered.**
- *A bespoke OpenGap tool-codegen in this plugin* — rejected: duplicates 037; 037 explicitly owns
  the deterministic-vs-AI split and the cache/gate/commit policy (037 CON-001).
- *Require a tool impl file* — rejected: violates declarative-over-programmatic and the HARD RULE
  (code never required).

---

## Decision 8 — Bridge `hooks/` (`hooks.yaml` + narrative `*.md`) onto Ever Zero's hook bus; recognize, gate before execute

**Decision.** The plugin bridges OpenGap **`hooks/`** — both the structured `hooks.yaml`
(lifecycle event → script, JSON stdin→stdout, `allow|block|modify`) and the narrative
`hooks/{bootstrap,teardown}.md` — onto Ever Zero's existing hook bus. It **maps the standard's event
names** onto Ever Zero's lifecycle/console hook events, **recognizing** the hook definitions as data;
an OpenGap hook **script** is only ever **executed behind Ever Zero's policy gate and sandbox**, never
by the act of recognizing it. Event names with no Ever Zero equivalent are reported as
unmapped/`partial`, never silently dropped.

**Rationale.** OpenGap's ~7 hook events (`on_session_start`, `pre_tool_use`, `post_tool_use`,
`post_response`, `on_error`, `on_session_end`, `agent_spawn`, FACTS §B) overlap Ever Zero's hook bus
(6 console events, FACTS §C.1) but are not identical — an honest bridge maps what maps and
reports the rest (the honest-seam rule, `_CONVENTIONS.md` S3). Crucially, recognition reads hook
files as **data** (036 FR-013 / NFR-004; Principle 5: never execute instructions injected through
data), and *execution* of a recognized hook clears the **policy gate + sandbox** (Principle 6;
037's gate story). This keeps a cloned, untrusted OpenGap repo from running code merely by being
recognized.

**Alternatives considered.**
- *Run OpenGap hook scripts directly via the standard's runner* — rejected: that would execute
  untrusted repo code outside Ever Zero's gate/sandbox (Principle 6 violation) and vendor the runner.
- *Drop hooks Ever Zero can't map* — rejected: violates the honest-seam rule; report `partial` with
  the unmapped event names instead.

---

## Decision 9 — `compliance/` maps onto the native risk-tier engine (039); ship SEC support only, keep the mechanism extensible

**Decision.** OpenGap **`compliance/`** (`risk-assessment.md` with a `risk_tier`,
`regulatory-map.yaml`, `validation-schedule.yaml`, `audit-log.schema.json`) is recognized and its
**`risk_tier`** is mapped onto Ever Zero's native **risk-tier engine (039)** — selecting the engine's
governance posture (permission-mode default, gate disposition, audit, tool-scope, kill-switch).
Ever Zero supports the **generic risk-tier mechanism + the SEC framework only**; other named
frameworks the standard lists (FINRA, Federal Reserve, CFPB, …) are **not shipped as built-ins**,
though the mechanism stays extensible so a framework can be added as data / a separate `047`
package. The `risk_tier` value names are mapped onto Ever Zero's four-tier ladder
(`low | standard | high | critical`); the standard's `medium` (paper) ↔ `standard` (schema)
divergence is normalized to Ever Zero's `standard`.

**Rationale.** This is the binding decision: **"Ever Zero supports risk tiers + SEC only; DROP
FINRA/Fed/CFPB as built-ins (keep the mechanism extensible)"** (FACTS §A.3, §E). 039 already owns the engine and ships `@ever-zero/compliance-sec` separately (SOURCE-MAP). The plugin therefore **consumes** 039 (maps `risk_tier` → posture) and
**does not** define tiers, frameworks, or SOD enforcement itself. Honoring `risk_tier` is what
lets a compliance reviewer keep treating the manifest as a reviewable artifact (the standard's
headline, FACTS §F) while Ever Zero enforces it through the engine it already has.

**Alternatives considered.**
- *Ship all OpenGap-named frameworks* — rejected: directly violates that decision (SEC
  only); FINRA/Fed/CFPB are dropped as built-ins.
- *Implement SOD enforcement here* — rejected: full SOD is deferred; the plugin
  recognizes `DUTIES.md`/`compliance/` SOD prose as advisory, mapping only `risk_tier`.
- *Define a new compliance gate* — rejected: 039 forbids a second gate; the engine **selects and
  tightens** the existing gate.

---

## Decision 10 — Use the standard's PUBLIC surface only; never vendor, fork, or import GitAgent's code

**Decision.** The plugin depends only on the OpenGap standard's **public, documented surface** —
its file/folder conventions, its published JSON Schemas (`agent.yaml`, `audit-log`), and (for the
*run* leg, where used) the standard's public CLI/validator invoked through its documented command
interface. It **never** vendors, copies, forks, or imports the **GitAgent** reference runtime's
source (its `loader.ts`, `tool-loader.ts`, `hooks.ts`, `skills.ts`, …). Where Ever Zero needs a
behavior the reference runtime has (prompt assembly, memory-as-commit), Ever Zero **re-expresses it
natively** behind its own seams so it fits Ever Zero's architecture and looks different.

**Rationale.** Binding rule: **"never vendor/copy runtime code; reimplement ideas natively …
use only the product's public surface (its package/SDK/CLI/protocol or documented file
conventions)"** (§3; "public surfaces only, never vendor/copy
runtime code"). GitAgent is MIT but the modularity-first rule and the no-coupling rule both
forbid pulling its code into Ever Zero. Treating OpenGap as a **standard Ever Zero supports** (a file
format + schemas) rather than a library to embed is what makes the litmus test pass.

**Alternatives considered.**
- *Vendor GitAgent's `loadAgent()` loader* — rejected: forbidden (no vendoring runtime code);
  Ever Zero assembles its own instruction set behind 041 instead (Decision 4).
- *Depend on `@open-gitagent/gitagent` at runtime for the run leg* — rejected by default: an OSS
  dep is still **opt-in only** and must be behind the plugin's least-privilege manifest; the
  default native path must not pull it. (If a run mode uses the standard's public CLI, it is
  invoked through its documented command surface, env-gated, never imported.)

---

## Decision 11 — Internal phasing: recognize-and-run-native first; richer run modes additively (build order OpenGap → Eve → Flue)

**Decision.** The plugin ships in additive internal stages: **v1** = recognize the standard
(register the 036 binding, read `agent.yaml`, assemble instructions, bridge memory/skills/tools/
sub-agents/hooks/workflows/`compliance/`) and **run the recognized agent on Ever Zero's NATIVE
runtime** (no external runtime required, no codegen required); **v2** = the materialization path
for code-shaped slots when a guest runtime is opted in (via 037); **v3** = any richer run-mode
config that drives the recognized agent through the standard's own public surface. v1 keeps
working unchanged as v2/v3 land. OpenGap is **first** in the program's build order (OpenGap → Eve
→ Flue).

**Rationale.** build order OpenGap → Eve → Flue** ("OpenGap-native recognition … mostly free"). OpenGap recognition is the
cheapest, highest-leverage runtime work because the standard is declarative MD/YAML that maps
almost entirely onto facts Ever Zero already has (FACTS §C "~90% by capability"); the run-native path
needs **no** external runtime and **no** generated code, so it lands first and unblocks the
shared seams (036/037/039) the Eve and Flue plugins reuse. Staging the run modes keeps each
increment additive.

**Alternatives considered.**
- *Ship the full external-runtime run path in v1* — rejected: couples the early, free recognition
  win to the heavier run-mode work and to an opt-in external dep; phasing avoids that.
- *Build Eve/Flue first* — rejected: contradicts the design (OpenGap first).

---

## Decision 12 — Report honest seams; build quietly; do NOT announce the OpenGap alignment

**Decision.** The plugin **reports** every honest seam — what is recognized vs what is `partial`
(unmapped hook events, dropped framework built-ins, code-shaped slots that need 037), and which
legs are creds-free vs env-gated — and **never silently fakes** a capability or a result. The
package and its docs **name the OpenGap open standard** (it is an integration plugin, the named
exception) but stay **factual/capability-only**: no comparative/announcement/marketing copy, and
the broader "Ever Zero runs the OpenGap standard" positioning is **not** announced yet.

**Rationale.** The honest-seam discipline is the README contract (`_CONVENTIONS.md` S3 "reported,
never silently faked") and Ever Zero's standing rule (offline determinism is a feature; pending seams
report typed `pending`, never fake live capability — `ever/CLAUDE.md` Known Gotchas). Owner
decision **The design: build quietly, do NOT announce the OpenGap/runtime alignment yet**. So: name the standard in this plugin's spec/README/`integrations/`
(the allowed exception), describe capability factually, and keep positioning/announcement out of
the repo.

**Alternatives considered.**
- *Generic phrasing even in this plugin* — rejected: integration plugins are the explicit place
  the standard **must** be named, framed as integration.
- *Marketing the OpenGap support in docs* — rejected: the design says build quietly; capability docs are
  fine, announcement copy is not.

---

## Resolved unknowns / inputs to design

- **Concept ↔ OpenGap-path mapping** (Decisions 3–9): the per-concept table (instructions →
  `SOUL.md`/`RULES.md`/`DUTIES.md`/`PROMPT.md`/`AGENTS.md` sections; memory → `memory/`
  substructure; skills → `skills/<n>/SKILL.md`; tools → `tools/<n>.yaml`; agents →
  `agents/<n>/`|`agents/<n>.md`; hooks → `hooks/hooks.yaml`+`*.md`; workflows →
  `workflows/*.{yaml,md}`; knowledge → `knowledge/index.yaml`+docs; compliance → `compliance/`
  `risk_tier`). → `data-model.md`, `contracts/opengap-recognition.ts`.
- **`agent.yaml` field map** (Decision 5): which manifest fields map onto which Ever Zero config; which
  are honored, which are advisory, which are ignored. → `data-model.md` §`agent.yaml` map.
- **Hook event map** (Decision 8): OpenGap event name → Ever Zero hook event, with the `partial`
  (unmapped) set named. → `data-model.md`, contracts.
- **`risk_tier` normalization** (Decision 9): `low|standard|high|critical` passthrough; paper
  `medium` → `standard`; frameworks: SEC honored, others reported `partial` (extensible). →
  `data-model.md`, `contracts/opengap-recognition.schema.json`.
- **Plugin selection + least-privilege needs** (Decisions 1, 10): the `ever.yml` selection shape
  and the plugin's declared needs (filesystem read of the repo; secrets by name for any
  env-gated run leg; no default external dep). → `quickstart.md`, README.
- **Honest-seam report shape** (Decision 12): the `RecognitionReport` of recognized vs `partial`
  vs `unsupported`, surfaced to `0 why layout` / a plugin status verb. → contracts, data-model §5.
