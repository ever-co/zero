# Data Model: Export adapters for external frameworks (`@ever-zero/export-*`)

**Spec**: ./spec.md · **Contracts**: ./contracts/ · **Repo**: ever

> The entities, types, and `ever.yml` config shapes the export adapters introduce. All of it is
> **proposed** (no such types exist in the repos today); it ships as a family of opt-in
> `@ever-zero/export-<target>` plugins that register **`MaterializationTarget`s** against the
> generation layer (037) and surface through `0 export <target>` (042). This is an **integration**
> feature, so — uniquely — the external frameworks are **named** (the `@ever-zero/export-*` plugin
> exception): Claude Code, the OpenAI Agents SDK, Gemini, CrewAI, Cursor,
> Copilot, Codex, GitHub Models. Niche/commercial targets (e.g. Lyzr) are out of scope. The
> illustrative TypeScript lives in `contracts/export-adapters.ts`; the runtime-validated config
> payload is `contracts/export-adapters.schema.json`. **A materialized export is always a build
> artifact written OUTSIDE the data repo, never a fact** (Principle 1); export is **one-way** (Ever Zero
> → a framework artifact), born `Untrusted` (Principle 6), with an **honest fidelity map**
> (Principle 5).

## 1. Entity overview

| Entity | What it is | Lifetime / where it lives | Key refs |
|---|---|---|---|
| `@ever-zero/export-<target>` (proposed) | one opt-in plugin per framework; registers a `MaterializationTarget` | installed by `0 add`; selected via `0 export`/`ever.yml` | `packages/plugins/export-*` |
| `ExportAdapter` (proposed) | a 037 `MaterializationTarget` + export specifics (named id, fidelity) | registered by its plugin; resolved at boot | `declareManifest`, `validate?`, `fidelityFor` |
| `ExportTargetId` (proposed) | the named target enum (the integration exception) | compile-time + the `0 export <id>` arg | `EXPORT_TARGETS` |
| `ExportAdapterInfo` (proposed) | an adapter's static spec sheet (label, license, shape, fidelity) | read by `0 adapters` / `--explain` | `AdapterFidelity` |
| `AgentElement` (proposed) | the fixed catalog fidelity is scored over | compile-time constant | `AGENT_ELEMENTS` |
| `AdapterFidelity` / `ElementFidelity` (proposed) | the honest per-element verdict (`full`/`partial`/`absent` + reason) | static decl + per-run | 037 `FidelityMap` |
| `ExportAdapterRegistry` (proposed) | the accumulating set of installed adapters | resolved once at boot | `ExportAdapterRef` |
| `ExportAdapterNeeds` (proposed) | the least-privilege footprint (empty unless `publish`) | declared by the plugin | Principle 9 |
| `ExportAdapterReport` (proposed) | the honest `0 export` outcome (037/042 narrowed) | per `0 export` run | extends 042 `ExportReport` |
| `ExportEverConfig` (proposed) | the optional `ever.yml` `export:` block | parsed by host/CLI | schema-validated |

## 2. The adapter is a generation-layer target (037), nothing more

An export adapter **provides no engine**. It registers as a `MaterializationTarget` (037); the
resolved `MaterializationProvider` does all generation, eval-gating, caching, and committing. The
adapter contributes exactly three things.

| Member | Signature (illustrative) | 037 step | Notes |
|---|---|---|---|
| `ExportAdapter.id` | `ExportTarget` | — | a **named** external id (e.g. `"claude-code"`) — overrides 037's opaque id (integration exception) |
| `ExportAdapter.declareManifest` | `(ctx: TargetContext) => ArtifactManifest` | 1 | **pure** over `TargetContext`; reads recognized-concept presence/shape, never fact bytes; all paths land OUTSIDE the data repo |
| `ExportAdapter.validate?` | `(built, ctx) => Promise<ValidationReport>` | 4 (L2) | invokes the framework's **own** validator via its **public** CLI/SDK; never reimplemented |
| `ExportAdapter.fidelityFor` | `(ctx: TargetContext) => FidelityMap` | — | the honest per-run fidelity; consistent with `info.fidelity`, may sharpen for elements this agent uses |
| `ExportAdapter.info` | `ExportAdapterInfo` | — | the static spec sheet (label, license, shape, declared fidelity, creds-free?) |

Everything else (generate, cacheKey, the bounded retry, commit) is 037's `MaterializationProvider`,
unchanged. The adapter **imports no `@ever-zero/core` seam-crossing framework type** — all framework
specifics stay inside the `@ever-zero/export-<target>` package (the no-leak rule).

## 3. The named target catalog (`ExportTargetId`)

The **only** place in the Ever Zero repo where these frameworks are named (the integration exception).
Each id is simultaneously the package suffix `@ever-zero/export-<id>`, the `0 export <id>` argument, and
the `MaterializationTarget.id`.

| `ExportTargetId` | Framework (label) | Shape | Upstream stack (honest) | Typical headline artifact |
|---|---|---|---|---|
| `claude-code` | Claude Code | `skills` | a portable agent project (instructions + Agent-Skills + MCP) | an instructions file + copied `SKILL.md` skills |
| `openai` | OpenAI Agents SDK | `code` | a Python Agents-SDK program | an agent entry + typed tool modules |
| `gemini` | Gemini | `prose` | a Gemini-family agent/config artifact | a config/instruction artifact |
| `crewai` | CrewAI | `code` | a crew/agent definition (YAML/Python) | a crew/agent definition (+ tool bodies) |
| `cursor` | Cursor | `prose` | editor agent rules/instructions | a rules/instructions file |
| `copilot` | GitHub Copilot | `prose` | repo instruction files Copilot reads | an instruction file |
| `codex` | Codex | `prose` | a Codex agent artifact | an agent/instruction artifact |
| `github` | GitHub Models | `prose` | a GitHub Models prompt/config artifact | a prompt/config artifact (+ opt-in publish) |

> **Out of scope (FR-001):** niche/commercial targets such as **Lyzr** (and other long-tail
> exporters). The mechanism stays extensible so any of them could be added later as its own
> `@ever-zero/export-*` plugin, but this feature ships only the big/known set above.

### 3.1 `ExportShape` — drives the manifest + the generation path

| `shape` | Emits (037 `ArtifactKind`) | Generation path | Creds-free end-to-end? | Example targets |
|---|---|---|---|---|
| `prose` | `framework-prompt`, `instructions` | **deterministic** templating only | **yes** | cursor, copilot, github, gemini, codex |
| `skills` | `framework-prompt` + `skill-copy` | deterministic + **`copy`** (verbatim skills) | **yes** | claude-code |
| `code` | `framework-prompt` + `tool-module` + `agent-entry` | deterministic signatures + **AI bodies** | only in offline deterministic-decode test mode | openai, crewai |

## 4. The honest fidelity model

The headline honesty contract (Principle 5). Fidelity is scored at **two** levels over **one** fixed
element catalog, and every non-`full` element carries a reason.

### 4.1 `AgentElement` — the fixed catalog (`AGENT_ELEMENTS`, FR-009)

The spec fixes **exactly these ten** elements (FR-009); every adapter scores all ten.

| `element` | What it is | Common verdict pattern |
|---|---|---|
| `instructions` | identity / instructions | almost always `full` |
| `tools` | tool contracts (+ bodies) | `full` (code targets) / `partial` (prose targets: described, not executable) |
| `skills` | Agent-Skills `SKILL.md` modules | `full` where the target reads `SKILL.md`; else `partial` (inlined) |
| `subagents` | sub-agents | **frequently `absent`** (a most-dropped element) |
| `memory` | persistent memory / state conventions | often `partial`/`absent` |
| `hooks` | lifecycle hooks | **frequently `absent`** (the most-dropped element) |
| `workflows` | declarative step/workflow definitions | `partial`/`absent` (target-dependent) |
| `channels` | inbound messaging surfaces | usually `absent` (export is not a runtime) |
| `sandbox` | sandbox / execution-environment selection | `partial`/`absent` (target fixes its own) |
| `model` | model selection / constraints | `full` or `partial` (target fixes its own model) |

### 4.2 `ElementFidelity` / `AdapterFidelity`

| Type | Field | Meaning |
|---|---|---|
| `ElementFidelity` | `element` | one `AgentElement` |
| `ElementFidelity` | `level` | `'full' \| 'partial' \| 'absent'` |
| `ElementFidelity` | `note?` | **required when `level !== 'full'`** — a one-line truthful reason, reported verbatim (P5) |
| `AdapterFidelity` | `target` | the `ExportTargetId` |
| `AdapterFidelity` | `elements` | one `ElementFidelity` per element the adapter scores |
| `AdapterFidelity` | `toFidelityMap()` | projection into 037's `FidelityMap` (`element -> level`) |

| Fidelity level | Two-level consistency rule |
|---|---|
| **static** (`AdapterFidelity` in `ExportAdapterInfo`) | what the framework *can* express, repo-independent; read by `0 adapters` / `0 export --explain` |
| **per-run** (037 `FidelityMap` in the `ExportReport`) | computed for THIS agent by `fidelityFor(ctx)`; **MUST be consistent** with the static decl, may **sharpen** `full → partial/absent` for elements this agent actually uses |

**Binding rule.** An adapter MUST score every element it is asked about and MUST NOT omit a lossy
one; a `partial`/`absent` element MUST carry a `note`. `0 export` surfaces the map verbatim and MAY
assert declared-vs-actual consistency. There is **no** "best-effort, no report" path (Principle 5).

## 5. `ExportAdapterInfo` — the static spec sheet

| Field | Type | Meaning |
|---|---|---|
| `target` | `ExportTargetId` | the named target |
| `label` | `string` | the framework's human name (integration scope) |
| `upstreamLicense?` | `string` | the framework's OSS license, stated honestly (integration framing) |
| `shape` | `ExportShape` | `prose` / `skills` / `code` (drives manifest + path) |
| `emits` | `readonly ExportArtifactKind[]` | the 037 `ArtifactKind`s this adapter produces |
| `fidelity` | `AdapterFidelity` | the static per-element declaration |
| `deterministicOffline` | `boolean` | whether a creds-free deterministic export is possible end-to-end |

`ExportArtifactKind` is the export-relevant subset of 037's `ArtifactKind`:
`framework-prompt | skill-copy | tool-module | agent-entry | instructions`.

## 6. Discovery & selection: `ExportAdapterRegistry` + `ExportAdapterRef`

Unlike a one-winner `…ProviderRef`, the export registry is an **accumulating set** — many adapters
may be installed at once (you may export the same agent to several frameworks).

| Member | Signature | Notes |
|---|---|---|
| `ExportAdapterRegistry.list` | `() => readonly ExportAdapterInfo[]` | every installed adapter's spec sheet (read by `0 adapters`) |
| `ExportAdapterRegistry.get` | `(target: ExportTargetId) => ExportAdapter \| undefined` | resolve one; `undefined` ⇒ its plugin is not installed (honest, P5) |
| `ExportAdapterRef` (proposed) | `ProviderRef<ExportAdapterRegistry>` | `defineToken<ExportAdapterRegistry>('ever.export')`; companion to 037's provider |

| Selection surface (042) | Effect |
|---|---|
| `0 export <target> [--out] [--commit] [--seed] [--json]` | materialize for one target; write OUTSIDE the data repo; return the honest report |
| `0 adapters [--json]` | list installed export adapters + their declared fidelity (read-only) |
| `0 why <exported-artifact>` | render the artifact's provenance, incl. its per-element fidelity (037 Decision 12) |
| `ever.yml` `export:` block | optional sugar: a `default` + per-target overrides (omitting it changes nothing) |

## 7. `ExportAdapterReport` — the honest `0 export` outcome

Extends 042's `ExportReport`, narrowed to a named target. Carries **no artifact bytes** — it points
at where they were written (outside the data repo) and how trustworthy/lossy they are.

| Field | Type | Answers |
|---|---|---|
| `target` | `ExportTarget` | which named framework (e.g. `"claude-code"`) |
| `label` | `string` | the framework's human name |
| `outDir` | `string` | where the artifact(s) were written — **outside** the data repo (P1) |
| `artifacts` | `readonly ExportedArtifact[]` | per-artifact path, kind, `status` (`Untrusted`/`Trusted`), `fromCache` (042) |
| `fidelity` | `FidelityMap` | the honest per-element map for this run (037) |
| `elements` | `readonly ElementFidelity[]` | the same fidelity expanded with per-element reasons |
| `gated` | `boolean` | true **only** after BOTH the eval gate (037) AND the policy gate (016) cleared every artifact (P6) |
| `committed` | `boolean` | whether artifacts were committed as marked generated artifacts (P10) |
| `importedAnything` | `false` | always false — export is one-way; nothing was read back into the data repo (P1) |

## 8. Least privilege: `ExportAdapterNeeds`

Export is **local and creds-free by default**; a footprint exists **only** for the opt-in `publish`
leg (Principle 9).

| Field | Type | Default | Populated when |
|---|---|---|---|
| `filesystem` | `readonly string[]` | the `outDir` only (outside `.ever/`) | always (the one output dir) |
| `network` | `readonly string[]?` | **empty** | only `publish: true` (e.g. a GitHub Models host) |
| `secrets` | `readonly string[]?` | **empty** | only `publish: true` — **by NAME** (never values) |

| Invariant | Consequence |
|---|---|
| `0 export` is creds-free | the green test suite needs no credentials; the headline verb never touches the network |
| blank credential = absent | a whitespace/empty `publish` secret is treated as absent (fail loud), never sent as an empty token |
| no `.ever/` write | the `outDir` may never be under `.ever/` (schema-enforced) — an export is not a fact |

## 9. The `ever.yml` `export:` block (`ExportEverConfig`)

Declarative YAML, **all keys optional**, secrets **by name** (Principle 9). Selecting a target here
is sugar; `0 export <target>` works from an installed adapter with **zero config**, and omitting
`export:` changes **nothing** about the default code-free path. The runtime-validated shape is
`contracts/export-adapters.schema.json`.

```yaml
# ever.yml — PROPOSED. All keys optional; OSS defaults; secrets by name.
# Omit `export:` entirely and nothing changes (export is opt-in, one-way).
export:
  default: claude-code                 # the target for a bare `0 export` (optional; arg overrides)
  targets:
    claude-code:
      outDir: .ever-export/claude-code # OUTSIDE the data repo (never under .ever/)
    cursor:
      outDir: .ever-export/cursor
      commit: true                     # opt-in: marked generated artifact; raises the eval bar (golden)
    openai:
      outDir: .ever-export/openai
      seed: 7                          # pins the AI-path tool bodies (code shape) — reproducible
    github:
      outDir: .ever-export/github
      publish: true                    # OPT-IN publish leg (the ONLY thing that needs network/secrets)
      secrets:
        token: GITHUB_MODELS_TOKEN     # by NAME only; never the value
```

| Key | Default | Governs | Refs |
|---|---|---|---|
| `export.default` | none | the target a bare `0 export` uses | FR-002 |
| `export.targets.<id>.outDir` | gitignored export dir | where the artifact is written (outside `.ever/`) | FR-002, P1 |
| `export.targets.<id>.commit` | `false` | cache-only vs committed marked artifact | FR-008, P10 |
| `export.targets.<id>.seed` | impl default | the generation seed in the cache key (code shape AI path) | FR-006, P3 |
| `export.targets.<id>.publish` | `false` | the opt-in publish leg (only thing needing network/secrets) | FR-012, FR-015 |
| `export.targets.<id>.secrets` | none | by-name credentials for `publish` only | FR-012, P9 |

## 10. State transitions — an exported artifact's lifecycle

Identical to 037's materialization lifecycle, narrowed to export (one-way, outside the repo).

```
0 export <target>
   => adapter resolved?  --no--> typed failure 'unknown-target' / 'target-unavailable' (never faked, P5)
   => --yes--> declareManifest(ctx)  (pure; paths OUTSIDE the data repo)
        => per artifact: cache probe (target, dataVersion, seed)
             => HIT  --> served from cache (no generate, no gate)        fromCache=true
             => MISS --> generate (deterministic | copy | ai)            born Untrusted
                   => eval-gate  L1 typecheck (code) -> L2 framework validator [-> L3 golden if commit]
                        => REJECT --> bounded retry (code) | det skeleton (re-gated) | hard error (logged)
                        => PASS   --> policy gate (§58)
                             => GatePass --> Trusted --> cache put --> write to outDir (outside repo)
                                   => [commit: true] --> COMMITTED (marked artifact + provenance banner)
   => attach honest FidelityMap (per-element, with reasons) --> ExportAdapterReport
fact edit => that artifact's dataVersion moves => MISS for it only => re-export surgically
```

| State | `Untrusted`? | In git? | In the data repo? |
|---|---|---|---|
| served from cache | no (was gated when produced) | no (gitignored export cache) | **no** (outside the repo) |
| GENERATED | yes | no | no |
| TRUSTED (cache) | no | no (gitignored export cache) | **no** |
| COMMITTED | no | yes (marked generated, outside `.ever/`) | **no** (never a fact) |

## 11. Invariants enforced by these types

| # | Invariant | Enforcement |
|---|---|---|
| I1 | export is one-way | `ExportAdapterReport.importedAnything: false`; no adapter reads a foreign artifact back into the data repo |
| I2 | a materialized export is a build artifact, never a fact | every descriptor path is OUTSIDE the data repo; schema rejects an `outDir` under `.ever/` (P1) |
| I3 | honest fidelity, never a silent drop | `ElementFidelity.note` required for `partial`/`absent`; `0 export` reports the map verbatim (P5) |
| I4 | `Untrusted` until the gate clears | output born `Untrusted`; `gated` true only after eval + policy gates (P6) |
| I5 | deterministic where possible | `prose`/`skills` shapes never spend a model call; only `code` bodies take the seeded AI path (P3) |
| I6 | local + creds-free by default | `ExportAdapterNeeds.network`/`secrets` empty unless `publish: true`; `0 export` never touches the network (P9) |
| I7 | no adapter is a default | every `@ever-zero/export-*` is opt-in, installed by `0 add`, never in the default set (P8/OSS-only) |
| I8 | reuse ideas, never code | `validate` invokes the framework's **public** validator only; no framework internals imported; no codegen engine duplicated (uses 037) |
| I9 | committed exports reviewable/reversible | banner + `.gitattributes` + provenance; overwritten on regen; drift-checked like a lockfile (P10) |
