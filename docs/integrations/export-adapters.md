---
title: "Export adapters"
sidebar_position: 5
description: "One-way, opt-in @ever-zero/export-* adapters that materialize an Ever Zero agent into an external framework's own artifact — Claude Code, OpenAI, Gemini, CrewAI, Cursor, Copilot, Codex, GitHub Models — with honest, published fidelity."
---

# Export adapters

The `@ever-zero/export-*` family lets you take a Zero-defined agent **into a tool you already use**. Each adapter materializes your agent — defined by a code-free data repo of facts (instructions, `tools/*.yaml`, Agent-Skills `skills/*/SKILL.md`, sub-agents, hooks, workflows) — into an **external agent framework's own artifact**. You drive it with `0 export <target>`, and you get back an honest report of what survived the trip.

An export is **one-way**, **opt-in**, and **never on the default path**. Installing an `@ever-zero/export-*` package never changes the native Zero runtime, never becomes a default, and never makes code a requirement of your facts repo.

This page describes the family. The full feature is specified in `docs/specs/046-export-adapters/`; the engine it builds on is the generation/materialization layer in `docs/specs/037-generation-layer/`; the `0 export` verb it is driven by is in `docs/specs/042-cli-agent-verbs/`.

## Why these are integration features (and name external products)

Most Zero docs describe every capability as a native Zero feature in generic terms. Export adapters are one of the deliberate exceptions: each adapter's **purpose** is to integrate a specific external framework, so this page — like the per-adapter packages and READMEs — **names the framework**, framed strictly as a one-way export target Zero integrates (the same pattern as `@ever-zero/deploy-vercel`).

The discipline that goes with naming them:

- Each adapter presents its target as an **external OSS framework Zero exports to**, never as something Zero imitates, vendors, forks, or derives from.
- Each adapter uses **only the framework's public, documented conventions** (its file layout, manifest schema, prompt/skill format, or published SDK/CLI) — never the framework's source code.
- Each adapter stays **opt-in**: the native code-free path is the default, and an external framework's artifact is simply another audience the same facts can be projected for.

This litmus test holds throughout: Zero is its own web-and-agent framework that can **also** export to these tools via optional plugins.

## What an export adapter is (and is not)

An export adapter is **not a new engine**. It is the **deterministic special case of the generation/materialization layer** (037). Given a target's required-artifacts manifest and your gathered facts, the materialization engine produces the framework's artifact; the adapter contributes only its target's specifics and **delegates the pipeline, cache, eval-gate, commit policy, and provenance to 037**.

Concretely, an adapter owns exactly:

- a **required-artifacts manifest** — which files/sections the target needs, and the a-priori strategy (`deterministic` / `ai` / `copy`) for each;
- the **deterministic templates** for the elements that map 1:1 to the target's form;
- the **constrained-generation shape/prompt** for the elements 037 must AI-generate (e.g. a `tools/search.yaml` or a tool learned in the `0` CLI chat → the target's typed tool form);
- the **target validator wiring** — letting 037's eval-gate invoke the framework's *own* validator through its public surface (or honestly declaring the target has no machine validator);
- its **honest fidelity map**.

It owns **no** cache, eval-gate, or commit logic of its own — those are 037's, identical for every target.

An export adapter is also **not**:

- **a runtime.** It produces a one-way artifact; it does not *run* your agent. Running an agent on a guest runtime is a separate concern (see `docs/specs/043-plugin-runtime-eve/` and the Flue runtime plugin).
- **an importer.** It materializes Zero facts *into* a target artifact. Recognizing or migrating an external agent *into* Zero facts is owned by the layout-recognition / migration features (`docs/specs/036-agent-layout-recognition/`).
- **the CLI.** `0 export <target>` and its human- and machine-readable reporting belong to 042. These packages add the *targets* the verb drives, not the verb.

## The targets in scope

Eight broadly-used external frameworks ship as targets. Each is a separate opt-in package, `@ever-zero/export-<target>`, under `packages/plugins/`. The target id is simultaneously the package suffix, the `0 export <target>` argument, and the materialization target name.

| Target id | Framework | Shape | Honest upstream stack | Typical headline artifact |
|---|---|---|---|---|
| `claude-code` | Claude Code | `skills` | a portable agent project (instructions + Agent-Skills + MCP) | an instructions file + copied `SKILL.md` skills |
| `openai` | OpenAI Agents SDK | `code` | a Python Agents-SDK program | an agent entry + typed tool modules |
| `gemini` | Gemini | `prose` | a Gemini-family agent/config artifact | a config/instruction artifact |
| `crewai` | CrewAI | `code` | a crew/agent definition (YAML/Python) | a crew/agent definition (+ tool bodies) |
| `cursor` | Cursor | `prose` | editor agent rules/instructions | a rules/instructions file |
| `copilot` | GitHub Copilot | `prose` | repo instruction files Copilot reads | an instruction file |
| `codex` | Codex | `prose` | a Codex agent artifact | an agent/instruction artifact |
| `github` | GitHub Models | `prose` | a GitHub Models prompt/config artifact | a prompt/config artifact (+ opt-in publish) |

> Source: spec 046 §FR-001 and its data-model §3. The "shape" and "upstream stack" columns describe each target honestly; the precise file layout and template language per target are deferred to each adapter's plan/research (spec 046, "Out of Scope").

**Deliberately not shipped (out of scope):** `lyzr` (commercial) and the niche targets `opencode`, `kiro`, `openclaw`, `nanobot`, `gitclaw`. The mechanism stays extensible — a new target is simply a new `@ever-zero/export-*` package — but requesting an unshipped target is a typed unrecognized-target error, never a half-faked stub (spec 046, FR-001 / FR-011; OpenGap facts A.4).

A single assembled `system-prompt` ("any-LLM") export is, in principle, the simplest deterministic export. Whether it ships as its own package or as a thin built-in default of the family is **deferred** (spec 046, Clarification CL-1) — this feature's committed scope is the eight named framework targets above.

### Export shapes

The `shape` of a target drives both its manifest and which generation paths it uses.

| `shape` | Emits | Generation path | Creds-free end-to-end? | Example targets |
|---|---|---|---|---|
| `prose` | a framework prompt / instructions file | **deterministic** templating only | **yes** | `cursor`, `copilot`, `github`, `gemini`, `codex` |
| `skills` | a framework prompt + verbatim skill copy | deterministic + **`copy`** (skills copied byte-for-byte) | **yes** | `claude-code` |
| `code` | a framework prompt + typed tool modules + an agent entry | deterministic signatures + **AI-generated bodies** | only in offline deterministic-decode test mode | `openai`, `crewai` |

Source: spec 046 data-model §3.1.

## How an export runs (six steps, all 037's)

An export rides 037's pipeline unchanged; the adapter only supplies the per-target inputs.

1. **Select target** → the resolved adapter declares the target's required-artifacts manifest.
2. **Gather facts** → the resolved layout's instructions, `tools/*.yaml`, `skills/*/SKILL.md`, sub-agents, hooks, workflows.
3. **Generate**, per element, by the right strategy:
   - **deterministic templating, with no model call**, where the element maps 1:1 to the target's form (identity/instructions, model selection, a tool that already carries a concrete implementation). The same facts produce **byte-identical** output (spec 046, FR-005).
   - **constrained AI generation through 037** where no 1:1 map exists (a declarative `tools/*.yaml`, or a tool learned in the `0` CLI chat, that the target expresses as a typed/code tool). The output is pinned reproducible by `(target, dataVersion, seed)` and eval-gated; the adapter supplies the shape, 037 runs the generation (spec 046, FR-006).
   - **verbatim copy** of Agent-Skills `skills/*/SKILL.md` where the target also uses that format (e.g. `claude-code`) — never generated, never AI-touched, never reshaped (spec 046, FR-007).
4. **Eval-gate** → every artifact is born `Untrusted` and clears L1 (typecheck / schema-validate, always), L2 (the target's own validator where one exists, via its public surface), and L3 (a golden eval before a committed artifact). There is **no** "trusted because it was a deterministic template" shortcut (spec 046, FR-008; 037 FR-026; Principle 6).
5. **Policy gate** → the artifact also clears the policy gate before it can be written, committed, or run (Principle 6).
6. **Cache & write** → keyed by `(target, dataVersion, seed)`; written to the **gitignored build cache** by default (037's `ever.output/`-class output dir, configurable), or — with the commit opt-in — as a clearly-marked generated artifact, reviewable like a lockfile and regenerated when the source facts change.

Because `target` is part of 037's cache key, the same repo exported to two targets (say `claude-code` and `openai`) keeps **independent namespaces** that never collide on `(dataVersion, seed)`, and each export carries its own fidelity report (spec 046, acceptance #10).

If your imported project already hand-authored some of the target's artifacts, 037 uses **your** files as-is and the adapter generates only what is missing — it never overwrites a user-authored file (spec 046, acceptance #12).

## Honest fidelity (the keystone)

Complete bidirectional interop between agent frameworks is impossible, so **every adapter ships a fidelity map** and **every export emits a fidelity report**. The fixed catalog is exactly **ten agent elements**; an adapter scores all ten and gives a one-line reason for every element that is not fully expressed (spec 046, FR-009; data-model §4).

| Element | What it covers | Common verdict pattern |
|---|---|---|
| `instructions` | identity / instructions | almost always **full** |
| `tools` | tool contracts (+ bodies) | **full** on code targets / **partial** on prose targets (described, not executable) |
| `skills` | Agent-Skills `SKILL.md` modules | **full** where the target reads `SKILL.md`; else **partial** (inlined) |
| `subagents` | sub-agents | **frequently absent** — a most-dropped element |
| `memory` | persistent memory / state conventions | often **partial** or **absent** |
| `hooks` | lifecycle hooks | **frequently absent** — the most-dropped element |
| `workflows` | declarative step/workflow definitions | **partial** / **absent**, target-dependent |
| `channels` | inbound messaging surfaces | usually **absent** (an export is not a runtime) |
| `sandbox` | sandbox / execution-environment selection | **partial** / **absent** (the target fixes its own) |
| `model` | model selection / constraints | **full** or **partial** (the target may fix its own) |

Two grading rules make this honest rather than marketing:

- **Static map vs per-run report.** The static fidelity map describes what the *framework* can express, independent of any repo (it is read by `0 adapters` and `0 export --explain`). The per-run report is computed for *your* agent and **must be consistent** with the static map — it may only **sharpen** a `full` down to `partial`/`absent` for an element your agent actually uses (data-model §4.2).
- **No silent drops.** A `partial` or `absent` element **must** carry a reason, and `0 export` surfaces the map verbatim. There is no "best-effort, no report" path (spec 046, NFR-002; Principle 5).

The commonly-lossy elements are **sub-agents and hooks**. They are downgraded or omitted exactly as the fidelity map declares, with an explicit report line — an adapter must never fabricate a sub-agent or hook construct the target lacks (spec 046, acceptance #7b; OpenGap facts A.4).

A skill in the Agent-Skills format exported to a target that does **not** use that format is either expressed in the target's nearest construct **and marked partial**, or marked **not expressible** — never silently reshaped into a lossy approximation as if it were lossless (spec 046, Edge Cases; Principle 5).

> The per-adapter fidelity map is **factual self-description of one export**. It is not a cross-framework comparison, equivalence matrix, or leaderboard — those are out of scope for these docs.

## Trust, secrets, and where artifacts land

- **Born `Untrusted`, two gates, no shortcut.** Every artifact — deterministic, AI-generated, or copied — clears 037's eval-gate **and** the policy gate before it is written, committed, or run (spec 046, FR-008; Principle 6).
- **A build artifact, never a fact.** Output goes outside the data repo: the gitignored build cache by default, or a clearly-marked `@generated` artifact (with a `dataVersion`/`seed` drift line) if you opt into committing it. An adapter must never write into the `.ever/` fact tree (spec 046, FR-008; Principles 1 / 10).
- **Creds-free by default; env-gated only where a target needs it.** A deterministic export needs no credentials. A target whose artifact references a key (`openai`, `gemini`, `github`) takes it **by name** through the secrets boundary; the key is **never inlined** into the artifact or echoed in the report, and a blank/whitespace secret is treated as **absent** (reported), never written as an empty value (spec 046, FR-012; Principle 9).
- **Least privilege.** An adapter is local and creds-free by default; a network/secrets footprint exists **only** for the opt-in publish leg (e.g. a `github` Models endpoint), granted exactly by the kernel (spec 046, FR-015; data-model §8).
- **Unrecognized target ⇒ a typed, actionable error** that names the requested target and the available targets — never a silent substitution, a fabricated artifact, or a fallback to a commercial dependency (spec 046, FR-011; Principle 5).

## Using it

Export adapters are opt-in. With no target named — or no `@ever-zero/export-*` package installed — the native runtime stays the default, the export machinery is never entered, and your code-free project builds and serves exactly as before (spec 046, FR-003; NFR-001).

### From the CLI

```bash
# Export the project's agent into a target's artifact (one-way), through 037.
0 export claude-code        # deterministic where possible; SKILL.md copied verbatim
0 export openai             # OpenAI Agents SDK artifact (Python text)
0 export github             # GitHub Models; key referenced by name

# Inspect what is installed and how lossy each target is (read-only).
0 adapters                  # list installed export adapters + their declared fidelity

# A target you have not installed is a typed error, never a half-faked stub.
0 export lyzr               # -> unrecognized-target error (not shipped)
```

`0 export <target>` reports its outcome in both a human-readable and a machine-readable (bi-modal) form — the produced-artifact list (each with its `path` and generation `strategy`), the gate verdicts, the write location, and the fidelity report — so an agent driving the CLI sees the same truth a human does (spec 046, FR-010; Principle 7).

### Optional `ever.yml` configuration

Selecting a target in `ever.yml` is **sugar** — `0 export <target>` works from an installed adapter with zero config, and omitting the `export:` block changes nothing about the default code-free path. All keys are optional; secrets are **names only**.

```yaml
# ever.yml — all keys optional; OSS defaults; secrets by name. (The export registry + resolver ship:
#   kernel resolve-export-adapters.ts + apps/cli/src/ops/export-driver.ts; spec 046 is Implemented.)
# Omit `export:` entirely and nothing changes (export is opt-in, one-way).
export:
  default: claude-code                 # the target for a bare `0 export` (the arg overrides)
  targets:
    claude-code:
      outDir: .ever-export/claude-code # OUTSIDE the data repo (never under .ever/)
    cursor:
      outDir: .ever-export/cursor
      commit: true                     # opt-in: a marked generated artifact; raises the eval bar (golden)
    openai:
      outDir: .ever-export/openai
      seed: 7                          # pins the AI-path tool bodies (code shape) — reproducible
    github:
      outDir: .ever-export/github
      publish: true                    # OPT-IN publish leg (the only thing that needs network/secrets)
      secrets:
        token: GITHUB_MODELS_TOKEN     # by NAME only; never the value
```

| Key | Default | Governs |
|---|---|---|
| `export.default` | none | the target a bare `0 export` uses |
| `export.targets.<id>.outDir` | gitignored export dir | where the artifact is written (outside `.ever/`) |
| `export.targets.<id>.commit` | `false` | cache-only vs. a committed marked artifact |
| `export.targets.<id>.seed` | impl default | the generation seed in the cache key (the `code` shape's AI path) |
| `export.targets.<id>.publish` | `false` | the opt-in publish leg (the only thing needing network/secrets) |
| `export.targets.<id>.secrets` | none | by-name credentials, for `publish` only |

Source: spec 046 data-model §9. The runtime-validated shape lives in `docs/specs/046-export-adapters/contracts/export-adapters.schema.json`.

## Packaging and boundaries

- Each adapter is a **separate package** under `packages/plugins/` — `@ever-zero/export-claude-code`, `@ever-zero/export-openai`, `@ever-zero/export-gemini`, `@ever-zero/export-crewai`, `@ever-zero/export-cursor`, `@ever-zero/export-copilot`, `@ever-zero/export-codex`, `@ever-zero/export-github` — private / `restricted` publish, never in the default plugin set. A representative `packages/plugins/export-adapters/README.md` documents the family (spec 046, CON-001).
- Each adapter depends on `@ever-zero/core`, `@ever-zero/plugin`, and `@ever-zero/runtime` (the materialization engine surface) and on **its own target's public tooling/schemas only** — never on another export package, and never on `@ever-zero/core` being aware of it.
- **No vendor edge in the core.** No external-framework type, package, version, or artifact shape may cross `@ever-zero/core`'s seams. Each target's conventions live **only** inside its `@ever-zero/export-<target>` package, and the core depends on no export package (spec 046, FR-013 / NFR-005; Principle 8).
- **Additive.** The family adds opt-in packages that *register against* the existing materialization seam (037) and are driven by the existing `0 export` verb (042). Adding or removing an adapter never requires touching `@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/runtime`, or any other plugin (spec 046, FR-014).

## Related

- The generation/materialization engine every adapter delegates to: `docs/specs/037-generation-layer/`.
- The `0 export` / `0 adapters` verbs that drive and inspect exports: `docs/specs/042-cli-agent-verbs/`.
- Recognizing or migrating an external agent *into* Zero (the inbound, non-export direction): `docs/specs/036-agent-layout-recognition/`.
- Running an agent on a guest runtime (a separate concern from export): `docs/specs/043-plugin-runtime-eve/` and the Flue runtime plugin.
- The full export-adapter feature: `docs/specs/046-export-adapters/`.
