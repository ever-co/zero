# Data Model: OpenGap standard recognition (`@ever-zero/plugin-opengap`)

**Spec**: ./spec.md · **Plan**: ./plan.md · **Research**: ./research.md · **Contracts**: ./contracts/

> The entities, types, and config shapes this **opt-in integration plugin** introduces to let
> Ever Zero recognize and run agents authored to the **external OpenGap open standard** (git-native
> `agent.yaml`/`SOUL.md`/skills/memory/hooks/workflows/compliance; reference CLI/runtime
> GitAgent) **as-is**. All are **proposed**. The plugin contributes *convention knowledge* to the
> native seams it rides — **036** (`ProjectLayoutRef` recognition), **037**
> (`MaterializationProviderRef` generation), **039** (the risk-tier engine), **041** (instruction
> assembly) — and defines **no** parallel layout walker, fact store, codegen engine, or gate.
> Authoritative illustrative shapes: `contracts/opengap-recognition.ts`; the runtime-validated
> plugin-config payload: `contracts/opengap-recognition.schema.json`. The OpenGap standard is an
> external OSS project (MIT/Apache); we model only its **public, documented file conventions and
> schemas** — Ever Zero never vendors GitAgent's code (research Decision 10).

## 1. Overview

The plugin's job is **mapping**: given an OpenGap repository on disk, map each of the standard's
files/folders onto the Ever Zero concept the native runtime already consumes, **without moving any
file**. The model has five nouns:

| Entity | What it is | Lifetime |
|---|---|---|
| `OpenGapConvention` | the concrete convention the plugin registers against `ProjectLayoutRef` (036) | constant |
| `OpenGapManifest` | the parsed, validated `agent.yaml` read as declarative facts (never transcribed) | per boot |
| `ConceptMapping` | one OpenGap-file/folder → Ever Zero-concept binding (the per-concept map) | constant table |
| `RecognitionReport` | the honest record of what was recognized / `partial` / `unsupported` | per boot |
| `OpenGapPluginConfig` | the `ever.yml` block that selects + tunes the plugin (secrets by name) | per boot |

The plugin contributes `OpenGapConvention` to the 036 resolver, contributes a
`MaterializationTarget`-side reader to 037 for code-shaped slots, and maps `compliance.risk_tier`
onto the 039 engine. It produces an in-memory binding + a `RecognitionReport`; it writes **nothing**
into the OpenGap fact files (LOAD-BEARING INVARIANT — recognize as-is, research Decision 2).

DIAGRAM: OpenGap repo on disk => @ever-zero/plugin-opengap (reads agent.yaml + files) => registers OpenGapConvention with ProjectLayoutRef (036) => native runtime consumes resolved concepts; code-shaped slots => 037; risk_tier => 039

## 2. The convention the plugin registers (against 036)

### 2.1 `OpenGapConvention` — the concrete binding

| Field | Type | Notes |
|---|---|---|
| `id` | `'opengap'` | the convention id contributed to `ProjectLayoutRef` (036 `Convention` is extensible via this plugin) |
| `fingerprint` | `{ requires: ['agent.yaml', 'SOUL.md'] }` | the standard's required pair signals an OpenGap repo (FACTS §A.1) |
| `pluginGated` | `true` | recognized **only** when `@ever-zero/plugin-opengap` is enabled (opt-in; research Decision 1) |
| `concepts` | `readonly ConceptMapping[]` | the per-concept path map (§3) the resolver uses |

The fingerprint is the standard's own: `agent.yaml` **and** `SOUL.md` are the only two required
files (FACTS §A.1). A lone `SOUL.md` is **not** an OpenGap repo (036 already recognizes a bare
`SOUL.md` as a generic instructions input). When the plugin is **off**, an OpenGap repo is **not**
recognized as `opengap`; 036's generic `repo-root` recognition still applies to the root files it
knows generically, and `.ever/` remains the default (research Decision 1; 036 Decision 8 gating).

### 2.2 Precedence (inherited from 036, not redefined)

The plugin does **not** invent precedence. The 036 rule stands per concept: explicit `ever.yml`
`layout:` entry → `.ever/` → the single present convention (here `opengap`) → `.ever/` default.
So if a repo has **both** `.ever/memory/` and OpenGap `memory/`, `.ever/` wins but OpenGap
`memory/` is **dual-read** (memory is exclusive-but-dual; FACTS §C.3 `normalizeMemoryPath`); a
repo with **only** OpenGap files resolves every concept to the OpenGap paths. Every choice is
logged via 036's `ever.layout.binding` event and `0 why layout` (036 Decision 10).

## 3. The per-concept mapping (OpenGap file/folder → Ever Zero concept)

This is the heart of the model: each row is a `ConceptMapping`. Paths are the standard's
documented locations (FACTS §A.1); the Ever Zero concept is the 036 `Concept` the resolver binds.

| Ever Zero `Concept` | OpenGap path(s) (as-is) | Strategy | Merge w/ `.ever/` | Notes |
|---|---|---|---|---|
| `instructions` | `SOUL.md` + `RULES.md` + `DUTIES.md` + `PROMPT.md` + `AGENTS.md` (sections) | assemble (041) | exclusive (`.ever/` wins) | deterministic order, research Decision 4; `AGENTS.md` sectioned |
| `memory` | `memory/` (`MEMORY.md`, `context.md`, `key-decisions.md`, `daily-log/`, `memory.yaml`) | recognize | **dual** (read both) | `normalizeMemoryPath` makes dual-read nearly free (FACTS §C.3) |
| `skills` | `skills/<n>/SKILL.md` | **copy** (verbatim) | **union** | Agent-Skills, byte-identical (research Decision 6; 037 FR-008) |
| `tools` | `tools/<n>.yaml` (+ optional `.py/.sh/.js`) | recognize; **materialize via 037** if a guest needs typed code | exclusive | declarative-first; code never required (research Decision 7) |
| `agents` | `agents/<n>/` (full dir) or `agents/<n>.md` (single file) | recognize (recursive) | exclusive | sub-agents; nested manifest for code-shaped guests (037 `nested`) |
| `hooks` | `hooks/hooks.yaml` + `hooks/{bootstrap,teardown}.md` + `hooks/scripts/` | bridge → hook bus | exclusive | event-name map (§6); scripts gated before exec (research Decision 8) |
| `workflows` | `workflows/*.{yaml,md}` (paper: `skillflows/`) | recognize (deterministic DAG) | exclusive | step DAG; deterministic both sides (FACTS §A.1) |
| `knowledge` | `knowledge/index.yaml` + `*.{md,csv,pdf}` | recognize (ground) | **union** | grounding reads all content folders (P5; 036 union) |
| `compliance` | `compliance/risk-assessment.md` (`risk_tier`) + `regulatory-map.yaml` + `validation-schedule.yaml` + `audit-log.schema.json` | map `risk_tier` → **039** | exclusive | SEC honored; others `partial` (research Decision 9) |

`compliance` is the one concept this plugin adds **beyond** the 036 core concept set (036 binds
instructions/memory/skills/tools/agents/hooks/workflows/knowledge/channels/schedules); the plugin
contributes the `compliance` reader that feeds 039. `channels`/`schedules` have no OpenGap
equivalent (the standard has neither — FACTS §A.1) and are left to the native/other-runtime path.

## 4. `OpenGapManifest` — `agent.yaml` read as facts

`agent.yaml` is OpenGap's only strictly-schema'd file (`additionalProperties: false` at root,
FACTS §A.2). The plugin parses + shape-validates it against the standard's published schema and
maps fields onto the Ever Zero config the runtime already consumes. It is **read as declarative facts**
and **never transcribed** into an `ever.yml` on disk (research Decision 5; P1).

### 4.1 `agent.yaml` → Ever Zero mapping

| `agent.yaml` field | Required? | Maps onto (Ever Zero) | Disposition |
|---|---|---|---|
| `name` (kebab-case) | yes | agent identity / id | honored |
| `version` (semver) | yes | agent version (provenance) | honored |
| `description` | yes | agent description | honored |
| `spec_version` | recommended | recognized standard version (compat check) | honored |
| `model{preferred, fallback[], constraints{...}}` | no | `AgentProvider` model field + `GenOpts` (`temperature`, `max_tokens`, `top_p`) | honored |
| `runtime{max_turns, temperature, timeout}` | no | generation options (`GenOpts`, stop conditions) | honored |
| `skills[]` | no | `skills` concept selection | honored |
| `tools[]` | no | `tools` concept selection | honored (materialize via 037 if code-shaped) |
| `agents{ <n>: { description, delegation{mode, triggers[]} } }` | no | `agents` concept (sub-agent registry) | honored (`router` mode advisory) |
| `extends` (single git URL/path) | no | parent-agent merge (deep-merge child-wins) | honored (read-only resolve; never writes) |
| `dependencies[]` | no | mounted external agents | honored (recognized; least-privilege) |
| `compliance{ risk_tier, frameworks[], ... }` | no | **039** risk-tier engine (§7) | `risk_tier` + SEC honored; other frameworks `partial` |
| `mcp_servers{}` (v0.4) | no | MCP connections (bridge to `@ever-zero/proto-mcp`) | honored where present |
| `a2a{}`, `registries[]`, `financial_governance{}` (v0.4) | no | — | recognized; reported (advisory; `partial`) |
| `identity{}` (Ed25519, additive) | no | provenance/signature metadata | recognized (advisory) |
| `metadata{}`, `tags[]` | no | passthrough metadata | honored |
| *(unknown top-level key)* | n/a | — | **rejected by the standard's schema** (`additionalProperties: false`); reported, never invented |

`extends`/`dependencies` are **resolved read-only** (clone/merge in memory or a build cache, never
rewriting the user's repo); this mirrors the standard's loader behavior (FACTS §B) without
vendoring its code (research Decision 10).

## 5. `RecognitionReport` — the honest seam record

Every boot, the plugin emits a `RecognitionReport`: what it recognized, what is `partial`
(recognized but not fully mapped), and what is `unsupported`. It never silently drops or fakes
(research Decision 12). The same record surfaces to `0 why layout` /
a plugin status verb.

### 5.1 `RecognitionReport`

| Field | Type | Notes |
|---|---|---|
| `convention` | `'opengap'` | the recognized convention |
| `manifest` | `OpenGapManifest \| undefined` | the parsed `agent.yaml` (undefined ⇒ not an OpenGap repo) |
| `recognized` | `readonly ConceptStatus[]` | per-concept: which path(s), which strategy |
| `partial` | `readonly PartialItem[]` | recognized-but-not-fully-mapped (unmapped hook events, non-SEC frameworks, code-shaped slots needing a guest runtime) |
| `unsupported` | `readonly string[]` | seen but outside this plugin's scope (e.g. `channels`/`schedules` — no OpenGap equivalent) |

### 5.2 `ConceptStatus` / `PartialItem`

| Type | Field | Type | Notes |
|---|---|---|---|
| `ConceptStatus` | `concept` | `Concept` | a recognized concept |
| | `paths` | `readonly string[]` | the as-is OpenGap path(s) bound (≥1; >1 = dual/union) |
| | `strategy` | `'recognize' \| 'assemble' \| 'copy' \| 'bridge' \| 'materialize' \| 'map'` | how it is used |
| `PartialItem` | `subject` | `string` | what is partial (e.g. `hooks:agent_spawn`, `compliance:finra`, `tools/x.yaml`) |
| | `reason` | `string` | why (`no Ever Zero hook event`, `framework not built-in (SEC only)`, `needs a guest runtime for typed code`) |
| | `remedy` | `string \| undefined` | the honest next step (`enable a guest runtime`, `add as a 047 framework package`) |

### 5.3 Worked report (a full-standard OpenGap repo, native runtime, no guest)

| concept | paths (as-is) | strategy | note |
|---|---|---|---|
| instructions | `SOUL.md`, `RULES.md`, `DUTIES.md`, `PROMPT.md` | assemble | deterministic order (041) |
| memory | `memory/` | recognize | dual-read with `.ever/memory/` if present |
| skills | `skills/triage/SKILL.md` | copy | verbatim Agent-Skills |
| tools | `tools/search.yaml` | recognize | run from YAML (no code; native) |
| agents | `agents/researcher/` | recognize | sub-agent dir |
| hooks | `hooks/hooks.yaml` | bridge | `agent_spawn` → **partial** (no Ever Zero event) |
| workflows | `workflows/triage.yaml` | recognize | deterministic DAG |
| knowledge | `knowledge/index.yaml` | recognize | union grounding |
| compliance | `compliance/risk-assessment.md` (`risk_tier: high`) | map | → 039 posture `high`; `frameworks: [finra]` → **partial** (SEC only) |

## 6. Hook event map (OpenGap → Ever Zero hook bus)

The bridge maps the standard's ~7 events (FACTS §B) onto Ever Zero's hook bus (FACTS §C.1). Unmapped
events are reported `partial`, never dropped (research Decision 8). Indicative mapping:

| OpenGap event | Ever Zero hook event | Status |
|---|---|---|
| `on_session_start` | session-start | mapped |
| `pre_query` / `user_prompt_submit` | pre-prompt / user-prompt-submit | mapped |
| `pre_tool_use` | PreToolUse | mapped |
| `post_tool_use` | PostToolUse | mapped |
| `post_response` | post-response | mapped |
| `on_error` | on-error | mapped |
| `on_session_end` | session-end | mapped |
| `agent_spawn` | *(no native equivalent yet)* | **partial** (reported) |

A recognized hook **script** runs **only behind the policy gate + sandbox** (Principle 6); a
hook's `allow|block|modify` disposition maps onto the gate's decision; `fail_open: false`
(enforcement) maps onto fail-closed gating. Recognition reads hook files as **data** — it never
executes a hook by recognizing it (Principle 5; 036 NFR-004).

## 7. `compliance.risk_tier` → 039 mapping

| OpenGap `risk_tier` | Ever Zero 039 tier | 039 posture (consumed, not defined here) |
|---|---|---|
| `low` | `low` | permissive default + allow-by-default gate; no audit |
| `standard` (schema) / `medium` (paper) | `standard` | confirm-each-action; the default |
| `high` | `high` | ask + audit + enforced least-privilege tool scope |
| `critical` | `critical` | deny-by-default + audit + scope + kill-switch |

`frameworks`: **SEC** is honored (via `@ever-zero/compliance-sec`, 039/047); every other named
framework (FINRA, Federal Reserve, CFPB, OCC, FDIC, BSA/AML, …) is reported **`partial`** with the
remedy "add as a `047` framework package" — the **mechanism stays extensible**, only the
**built-ins** are SEC-only (research Decision 9; FACTS §A.3/§E). `DUTIES.md` /
`compliance/` SOD prose is recognized **advisory-only** (full SOD deferred). The
plugin **maps** a tier; it never defines tiers, frameworks, or a second gate.

## 8. Config shapes — the `ever.yml` block that selects the plugin

The plugin is **opt-in**: a project selects it in `ever.yml` (research Decision 1). All keys are
optional with sane defaults; secrets are **by name only** (P9). It is declarative YAML (P1).
Runtime-validated by `contracts/opengap-recognition.schema.json`.

### 8.1 `OpenGapPluginConfig`

| Field | Type | Default | Notes |
|---|---|---|---|
| (selection) | `providers`/`extensions` entry `@ever-zero/plugin-opengap` | — | selecting the plugin is what enables `opengap` recognition |
| `runMode` | `'native' \| 'materialize' \| 'standard-cli'` | `native` | `native` runs the recognized agent on Ever Zero's runtime (no external dep, no codegen); `materialize` uses 037 for code-shaped guest slots; `standard-cli` drives via the standard's public CLI (env-gated, opt-in) |
| `compliance.enforce` | `'strict' \| 'advisory'` | `advisory` | mirrors the standard's `enforcement`; `strict` lets `risk_tier`/SEC block (via 039), `advisory` warns |
| `secrets` | `Record<string,string>` | `{}` | **names only** (e.g. a model key for the AI materialize path, or a token for `standard-cli`) — resolved via the secrets provider, never inlined |

### 8.2 Example `ever.yml`

```yaml
# ever.yml — select the OpenGap-standard recognition plugin (opt-in; native by default).
providers:
  # the native runtime stays the default Agent; this plugin adds OpenGap recognition.
extensions:
  - "@ever-zero/plugin-opengap"        # enables `opengap` recognition + run-native
opengap:
  runMode: native                 # run the recognized agent on Ever Zero's native runtime (no codegen)
  compliance:
    enforce: advisory             # `strict` lets risk_tier/SEC block via the 039 engine
secrets:
  model: MODEL_API_KEY            # NAME only — used only if a code-shaped guest needs AI codegen
```

`agent.yaml` (the OpenGap manifest) lives **beside** this `ever.yml`, untouched. With
`runMode: native`, **no** external runtime and **no** generated code are required (research
Decision 7, 11).

## 9. Least-privilege capability (P9)

| Capability | Value | Why |
|---|---|---|
| `filesystem.read` | `['<root>/**']` | read the OpenGap files as-is (recognition is a read) |
| `filesystem.write` | `[]` (fact tree) | **never** writes the OpenGap files; generated code (if any) goes only to 037's gitignored build cache, never `.ever/` or the OpenGap files |
| `network` | `[]` by default | `native` recognition is local; `extends`/`dependencies` git fetch + `standard-cli` are env-gated opt-in |
| `secrets` | by name only | a model key (AI materialize path) or a CLI token (`standard-cli`) — never inlined (P9) |

The default (`runMode: native`) needs only filesystem read; network and secrets are required
**only** for the opt-in legs (`extends`/`dependencies` resolution, the AI materialize path, or
`standard-cli`), each declared and reported honestly (research Decision 12).

## 10. Relationships & invariants

- **The plugin owns mapping, not machinery.** It contributes `OpenGapConvention` to 036, a
  `compliance` reader to 039, and a manifest/skills/tools reader to 037 — it defines **no** second
  layout walker, fact store, codegen engine, gate, or telemetry channel (research Decisions 3, 7,
  9; 037 CON-001; 039 NFR-001).
- **As-is, never moved.** Recognition produces an in-memory binding + a `RecognitionReport`; the
  OpenGap files on disk are byte-identical before and after (LOAD-BEARING INVARIANT; research
  Decision 2; 036 FR-002).
- **Code never required.** `runMode: native` recognizes and runs an OpenGap agent with **zero**
  generated code; generated code appears **only** when a code-shaped guest runtime is opted in,
  and is then a 037 **build artifact** (gitignored cache, `Untrusted` until gated), never a fact
  and never under `.ever/` or the OpenGap files (HARD RULE; P1; 037 FR-024).
- **Public surface only.** The plugin uses the standard's documented conventions/schemas (and, for
  `standard-cli`, its public CLI); it **never** vendors, forks, or imports GitAgent's source
  (research Decision 10).
- **Opt-in, never default.** Selecting `@ever-zero/plugin-opengap` is what makes `opengap` recognition
  count; absent it, nothing changes and `.ever/` stays the default (research Decision 1; OSS-only
  defaults).
- **Honest seams.** Unmapped hook events, non-SEC frameworks, and code-shaped slots are reported
  `partial` with a remedy — never silently dropped or faked (research Decision 12).
