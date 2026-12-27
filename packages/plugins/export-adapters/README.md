# `@ever-zero/export-*` — the export-adapter family

> **Docs-only family overview** for the opt-in `@ever-zero/export-<target>` adapters. Spec:
> `docs/specs/046-export-adapters/`. License: Apache-2.0. This package ships **no code** — the
> adapters are the eight `@ever-zero/export-<target>` packages and the shared `@ever-zero/export-core`
> toolkit listed below.

An **export adapter** takes an Ever Zero agent (defined as facts in your data repo — instructions, tools,
Agent-Skills) and writes it out as **another agent framework's own artifact**. Each adapter is a
**deterministic special case of materialization (spec 037)**: it registers a `MaterializationTarget`
against the already-landed `MaterializationProviderRef` seam and **delegates the entire engine** —
generate, eval-gate, cache, commit, provenance — to `@ever-zero/runtime`'s `materialize` driver. An adapter
owns **no** generation/cache/gate/commit of its own (the anti-"two-engines" rule).

## One-way, opt-in, never a default

- **One-way.** Export writes *out* to a framework's format; it never reads a foreign artifact back
  into the data repo (Principle 1). `ExportAdapterReport.importedAnything` is always `false`.
- **Opt-in.** An adapter does something only when you install its package **and** name its target
  (`0 export <target>` or `ever.yml` `export.target`). With no target named, no `@ever-zero/export-*`
  plugin loads and 037's engine is never entered — the native code-free path is undisturbed.
- **Never a default.** Installing an export package adds **no cost** to the default build and pulls
  **no commercial dependency** onto the OSS-default path (FR-003, NFR-001). Export is additive: it
  adds packages only — it does not modify `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime`/`apps/cli`.

## The eight in-scope targets

| Package | Target id (`0 export <id>`) | Framework | Shape |
| --- | --- | --- | --- |
| `@ever-zero/export-claude-code` | `claude-code` | Claude Code | skills (prose + verbatim Agent-Skills) |
| `@ever-zero/export-openai` | `openai` | OpenAI Agents SDK | code (Python agent + typed tools) |
| `@ever-zero/export-gemini` | `gemini` | Gemini | prose |
| `@ever-zero/export-crewai` | `crewai` | CrewAI | code (crew/agent definition) |
| `@ever-zero/export-cursor` | `cursor` | Cursor | prose (editor rules) |
| `@ever-zero/export-copilot` | `copilot` | GitHub Copilot | prose (repo instruction files) |
| `@ever-zero/export-codex` | `codex` | Codex | prose |
| `@ever-zero/export-github` | `github` | GitHub Models | prose (prompt/config; key-bearing) |

Plus the shared **`@ever-zero/export-core`** toolkit (the honest `FidelityMap` + reporter, the manifest /
artifact builders, the secrets-by-name embed guard, the base `MaterializationProvider` skeleton that
delegates to 037, and the `ever.export` registry ref + target matcher).

**Deliberately skipped** (out of scope, not shipped — never half-faked): niche / commercial-only
targets such as `lyzr` (commercial), `opencode`, `kiro`, `openclaw`, `nanobot`, `gitclaw`. A request
for one of these fails with the standard typed unrecognized-target error naming the available targets
(FR-011) — the mechanism stays extensible (a new adapter is a new package), but only the eight ship.

<!-- TODO(NEEDS-CLARIFICATION, CL-1): system-prompt / "any-LLM" export packaging. A single assembled
system-prompt artifact (the simplest deterministic export, usable by any LLM) is named in the upstream
adapter set. Working decision — DEFER it: this feature's committed scope is the eight named framework
targets. Whether a `@ever-zero/export-system-prompt` ships as a ninth package, or as a thin built-in default
of the export family, is a separate call to confirm. It is intentionally NOT shipped here. -->

## The honest fidelity contract (ten elements)

Every adapter publishes, per the **ten canonical agent elements**, what its target can express —
graded `full` / `partial` / `absent`, with a **required, truthful note on every lossy element**
(the honesty contract; a dropped capability is surfaced with a reason, never silently omitted). The
ten elements (the `subagents` spelling matches the contract verbatim):

`instructions`, `tools`, `skills`, `subagents`, `memory`, `hooks`, `workflows`, `channels`,
`sandbox`, `model`.

`subagents` and `hooks` are the **commonly-lossy** elements across targets; `channels` is usually
`absent` (an exported project is not a runtime). The per-run report partitions every element into
**carried** (`full`) / **downgraded** (`partial`) / **dropped** (`absent`) — see
`@ever-zero/export-core`'s `buildFidelityReport` + the human/machine renderers. The grades project into the
real `@ever-zero/core` `FidelityMap` (reused, never re-minted).

## Untrusted by birth, then two gates

Every exported artifact — including deterministic templates and verbatim skill copies, **no template
exemption** — is born `Untrusted` and is cleared **only** after BOTH gates pass: 037's **eval gate**
and the **policy gate**. The default write target is the **gitignored build cache**; committing the
artifact (as a clearly-marked generated file, reviewable like a lockfile) is **opt-in** and raises the
eval bar (golden-before-commit, honored by 037).

## Secrets by name; creds-free `0 export`

`0 export` itself is **creds-free** with an empty network/secret footprint. Only the key-bearing
targets (`openai`, `gemini`, `github`) reserve a secret **by name** (e.g. `GITHUB_TOKEN`,
`OPENAI_API_KEY`) — and **only** for the opt-in `publish` leg, never for the export. The
`@ever-zero/export-core` embed guard refuses any artifact whose bytes inline a secret-looking value (a
by-name reference is accepted; a blank/whitespace value is treated as **absent**, reported, never
inlined). Each adapter declares least-privilege `ever.needs` (the output dir only, outside `.ever/`;
`network`/`secrets` empty unless `publish: true`).

## The `0 export <target>` front door

Selection reaches the kernel via the existing `materialize:`/`runtime:` declarative-selection
waterfall plus the (future, spec 042) `0 export <target>` resolution. Adapters **register and are
resolved** — they never assume they win. An unknown / out-of-scope / not-installed target is a typed,
actionable error naming the available targets — never a silent substitution, a fabricated artifact, or
a commercial fallback (Principle 5, FR-011).

> Integration phrasing: each external framework's name appears only inside its own
> `@ever-zero/export-<target>` package and that package's README — never in `@ever-zero/core`/`@ever-zero/kernel`/
> `@ever-zero/runtime`/`apps/cli` (NFR-009).
