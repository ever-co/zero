---
title: "ever.yml: runtime, layout, compliance, codegen"
sidebar_position: 50
description: "Reference for the agent-and-runtime ever.yml blocks — runtime: (provider + options), layout: (per-concept recognition override), compliance: (risk tier + audit + kill switch), and runtime.codegen / materialize (cache, commit, outDir) — all declarative, OSS-default, secrets by name."
---

# `ever.yml`: runtime, layout, compliance, codegen

`ever.yml` is the single declarative configuration file for an Ever Zero project. It holds **facts
and selections, never code** (Constitution **Principle 1** — there is no `ever.config.ts`),
and every secret it references is referenced **by name only** (**Principle 9**). The kernel
never opens `ever.yml` itself: the host or the `0` CLI parses the file and passes a typed
selection into the kernel, which resolves each seam **once at boot**.

This page is the field reference for the four blocks that configure the Agent and its runtime:

| Block | Purpose | Owning spec dir | Status |
|---|---|---|---|
| `runtime:` | select the execution engine behind the Agent (provider + options) | `docs/specs/035-runtime-provider/` | implemented |
| `layout:` | override per-concept layout recognition (where facts live) | `docs/specs/036-agent-layout-recognition/` | implemented |
| `runtime.codegen` / `materialize:` | govern on-demand code generation (cache, commit, outDir) | `docs/specs/037-generation-layer/` | implemented |
| `compliance:` | set the governance risk tier (audit, scope, kill switch) | `docs/specs/039-risk-tiers/` | implemented |

:::note
The agent-layout, runtime-seam, generation-layer, and risk-tier blocks below are specified in the
spec dirs cited per section and are **additive** — omit them all and an existing project behaves exactly as before, on the
fully OSS, **code-free** native path. The authoritative shapes are the `contracts/*.schema.json`
files in each spec dir.
:::

Three rules hold across every block:

- **All keys are optional with safe defaults.** A minimal `ever.yml` (or none at all, once a
  layout is detected) is valid; you add a block only to change a default.
- **OSS-only defaults.** The native runtime, `.ever/` layout, cache-only codegen, and the
  `standard` risk tier are the defaults. Any guest runtime, commercial engine, sandbox backend,
  or managed mode is **opt-in only, never a default**.
- **Secrets by name.** Anything sensitive (a model key, an audit transport, a kill-switch
  signal) is a **name** that resolves to an environment variable in the host secret store. A
  value never appears in `ever.yml` (**Principle 9**).

---

## `runtime:` — select the execution engine

The `runtime:` block selects the **runtime provider** that sits behind the Agent — the engine
that owns lifecycle (`boot` / `attach` / `teardown`), yields the request-path facet
(`generate` / `stream` → a validated `Output`), reports an honest capabilities descriptor, and
may expose optional facets for sessions, channels, and schedules. Exactly **one runtime wins
per environment** (winner-take-all per ref), resolved **once at boot**. Omit the block and the
built-in **native runtime** resolves — the OSS-only default, which needs no key, no code, and
no extra config. There is **no silent fallback**: a selected-but-missing runtime fails loud
rather than degrading to native. (Spec: `docs/specs/035-runtime-provider/`.)

### Shorthand vs object form

`runtime:` accepts two equivalent forms:

| Form | YAML | Meaning |
|---|---|---|
| Shorthand | `runtime: <token>` | token only; no runtime-scoped options |
| Object | `runtime: { token: <token>, options: {…} }` | token plus a runtime-scoped options block |

The token is matched against an installed plugin's name the same way every other provider
selection is matched: `@ever-zero/plugin-runtime-<x>`, `ever-plugin-runtime-<x>`, or `<x>`.

```yaml
# ever.yml — native runtime (the default). No `runtime:` key at all.
brand:
  voice: concise, candid
```

```yaml
# ever.yml — token-only selection of a guest runtime (generic token `acme`).
runtime: acme
```

```yaml
# ever.yml — object form: a runtime-scoped options block + a named secret.
runtime:
  token: acme
  options:
    mode: in-process        # runtime-defined; the seam itself mandates no option keys
secrets:
  anthropic: ANTHROPIC_API_KEY   # NAME only — the value lives in the host secret store
```

### Field reference

| `ever.yml` path | Type | Default | Notes |
|---|---|---|---|
| `runtime` (string form) | string token | native runtime | shorthand; winner-take-all per ref |
| `runtime.token` | string token | — | the provider to resolve (object form) |
| `runtime.options` | object | `{}` | runtime-scoped; the runtime validates its own keys |
| `runtime.options.mode` | string | runtime default | a common **run-mode** option (see below) |

`runtime.options` is an opaque, runtime-defined map: the runtime seam mandates **no** keys, and
each runtime plugin validates its own options at boot. A value placed here is threaded into the
runtime's boot context; an unknown option is the runtime's concern, not the kernel's.

### Run modes (`runtime.options.mode`)

Per the runtime-seam model, a runtime plugin may expose a **run-mode** so one provider can run
in more than one configuration without changing the selection. The concrete mode values are
defined by each runtime plugin and documented in that plugin's own README; generically they map
to the booted-engine `kind` the runtime reports:

| Engine `kind` (generic) | Meaning | `baseUrl`? |
|---|---|---|
| `in-process` | runs inside this Node process | no |
| `service` | a separate HTTP service driven over a URL | yes |
| `loader` | assembles one prompt from files, calls a model in-process | no |

> **Honest capabilities.** A runtime reports each optional facet (sessions, channels,
> schedules) as provided or **not provided** — never a silent no-op and never a thrown error.
> The native runtime reports sessions, channels, and schedules all *not provided* today. See
> `docs/specs/035-runtime-provider/` (`RuntimeCapabilities`).

### Host-recognized integration runtimes

The generic `runtime:` selection above is all the **kernel** sees — it never opens `ever.yml`
(Principle 1). The **host** (`apps/cli`) may additively recognize an integration runtime's
options block and canonicalize it into the kernel's `runtime:` selection layer. The first such
recognizer is the opt-in **Flue** runtime ([`@ever-zero/plugin-runtime-flue`](../integrations/runtime-flue.md),
spec 044):

- both `providers.agent: flue` and the top-level `runtime: flue` sugar are accepted and
  canonicalize to the `runtime:` selection layer;
- the `runtime.flue` block (`mode` / `sandbox` / `mcp` / `commit_generated`) and `runtime.codegen`
  are parsed by the host into the kernel's `DeclarativeSelection`.

This recognition is **additive** (`apps/cli/src/config/runtime.ts`): a config without a Flue
selection is unaffected, and the native runtime stays the default. See
`docs/extending/runtime-flue.md` (opt in) and `docs/integrations/runtime-flue.md` (reference).

### Least privilege

A runtime plugin declares the resources it needs — network hosts, secret **names**, and
filesystem grants — and the kernel grants **only** those (default: deny-all network, repo
read-only filesystem, no secrets). This is the plugin's manifest, not an `ever.yml` block; the
only `ever.yml` surface it touches is the `secrets:` map, which maps each required name to an
environment variable.

---

## `layout:` — override per-concept recognition

Zero recognizes the conventions a repository already uses — instructions, memory, skills,
knowledge, tools, sub-agents, hooks, workflows — **as they sit on disk, without ever moving a
file**. Recognition is per concept and runs every boot; the `.ever/` tree is the default, and
detection drives everything when no override is present. You add a `layout:` map only to pin a
concept to a specific location or convention. (Spec: `docs/specs/036-agent-layout-recognition/`.)

The common case is **no `layout:` block at all**:

```yaml
# ever.yml — greenfield / auto-detect. No `layout:` -> .ever/ defaults everywhere.
brand:
  voice: concise, candid
```

### The map: keys and values

`layout:` is a map keyed by **concept**. The core override keys are:

`instructions` · `memory` · `skills` · `tools` · `agents` · `hooks` · `workflows` · `knowledge`

(`channels` and `schedules` are also bound for runtime interplay but are rarely overridden.)
Every key is optional; an omitted concept auto-detects.

Each value may take one of these forms:

| YAML value | Meaning |
|---|---|
| `"memory/"` | a repo-root-relative folder (the convention is inferred from the path) |
| `ever` \| `repo-root` \| `filesystem` | a named convention → that concept's path under that convention |
| `{ from: repo-root, path: m/ }` | an explicit convention with a non-standard path |
| `[ .ever/, knowledge/ ]` | an ordered **union** — read both (only for the set-shaped `skills` and `knowledge`) |
| *absent* | auto-detect via precedence (below) |

The three recognized conventions are generic and native:

| Convention | What it is | Recognized |
|---|---|---|
| `ever` | the `.ever/` tree — Zero's own namespace; the **default** | always on |
| `repo-root` | instruction/skill/memory/… conventions laid out at the repository root | always on |
| `filesystem` | a self-contained agent authored as a directory under an agent subtree | only when an opt-in runtime provider that runs that layout is enabled |

The `filesystem` convention counts **only** when a guest runtime plugin is enabled — a bare
agent subtree is otherwise left untouched and the resolver falls through to `.ever/`, keeping
the default path fully OSS.

### Example

```yaml
# ever.yml — per-concept override: keep a repo-root identity + skills, move memory into .ever/.
layout:
  instructions: SOUL.md            # use the repo-root identity file as the instructions source
  skills:       repo-root          # keep root skills/ (Agent-Skills, zero-translation)
  memory:       .ever/memory/      # override a root memory/ -> RESOLUTION only, never moved
  knowledge:    [ .ever/, knowledge/ ]   # union: read both, .ever/ first
  # tools, agents, hooks, workflows: omitted -> detected defaults
```

### Precedence

When more than one location exists for a concept, the resolver applies a total order and
**logs its choice** (surfaced by `0 why layout`):

1. an explicit `ever.yml` `layout:` entry, then
2. the `.ever/` location, then
3. the single present non-`.ever/` convention, then
4. the `.ever/` default path (greenfield fallback).

Most concepts resolve **exclusively** (one source of truth wins). The two set-shaped concepts —
`skills` and `knowledge` — may resolve as a **union** (both read, `.ever/` first; `SKILL.md`
ids dedupe), because grounding already reads every content folder (**Principle 5**) and skills
are a portable set. No value ever causes a file to be moved, renamed, or "converted"; recognition
reads structure, never writes it.

> **Config becomes optional.** When a layout is detected, `ever.yml` itself becomes optional —
> a greenfield or fully-detected repository can boot with no config file. The accepted config
> file names are `ever.yml`, `.ever.yml`, `ever.json`, `.ever.json`, `ever`, `.ever`
> (`ROOT_CONFIG_NAME` is `ever.yml`).

---

## `runtime.codegen` and `materialize:` — generated code

Zero never **requires** code in the data repo (the HARD RULE). When you select a guest runtime
that is authored as code (its unit is a module rather than a directory of facts), Zero's
**generation / materialization layer** produces just the code that runtime needs, **on demand**,
from the declarative facts — using the same grounding, constrained-decoding, cache, and
eval-gate discipline that renders web responses. Select the native runtime (or no runtime) and
**none of this runs**. Generated code is always a **build artifact, never a fact**
(**Principle 1**); it is born `Untrusted` and stays so until the policy gate clears it
(**Principle 6**). (Spec: `docs/specs/037-generation-layer/`.)

Two blocks govern this. `runtime.codegen` holds the output-folder choice; `materialize:` holds
commit, seed, eval strictness, and regeneration policy.

```yaml
# ever.yml — PROPOSED. All keys optional; OSS defaults; secrets by name.
runtime:
  token: acme                  # a guest runtime selected by name (default: native -> no codegen)
  codegen:
    outDir: .ever-build        # configurable output folder (a gitignored build cache)

materialize:                   # governs eval-gate -> cache -> materialize -> (optional) commit
  commit: false                # DEFAULT cache-only; true -> a marked, reviewable artifact
  seed: 7                      # part of the cache key; pin for reproducible generation
  eval:
    typecheck: always          # L1 — always blocks (cannot be silently disabled)
    runtimeValidate: always    # L2 — the runtime's own validator (its public CLI); always blocks
    golden: on-commit          # L3 — required before commit: true (a risk tier may raise this)
  regenerate: on-fact-change   # on-fact-change (default) | manual
  maxRetries: 2                # bounded AI retry, grounded by the validator's error output

secrets:
  model: MODEL_API_KEY         # the credential for the AI-codegen path — BY NAME (Principle 9)
```

:::caution One `runtime:` key
`codegen` lives **inside** the same `runtime:` mapping that carries `token`/`options` — there is
one `runtime:` key in the file. In the object form, nest `codegen` as a sibling of `token`
(as shown above). The separate `materialize:` block is a top-level key.
:::

### Field reference

| `ever.yml` path | Type | Default | Governs |
|---|---|---|---|
| `runtime.codegen.outDir` | string (path) | `.ever-build` | the gitignored build-cache directory for generated artifacts |
| `materialize.commit` | boolean | `false` | cache-only (default) vs committing a marked, reviewable artifact |
| `materialize.seed` | number | impl default | the generation seed; part of the cache key `(target, dataVersion, seed)` |
| `materialize.eval.typecheck` | enum | `always` | L1 typecheck — **always blocks; cannot be disabled** |
| `materialize.eval.runtimeValidate` | enum | `always` | L2 — the runtime's own validator — **always blocks; cannot be disabled** |
| `materialize.eval.golden` | enum | `on-commit` | L3 golden eval — required before `commit: true` |
| `materialize.regenerate` | enum | `on-fact-change` | auto re-materialize on a fact change, or `manual` |
| `materialize.maxRetries` | number | impl default | bounded retry budget for the AI-codegen path |

### Behavior notes

- **Cache-only by default; commit is opt-in.** With `commit: false` (the default) artifacts
  live only in the gitignored build cache at `runtime.codegen.outDir`. Set `commit: true` to
  write a **marked generated artifact** into the repo — reviewable and reversible like a
  lockfile, carrying a provenance banner, never the source of truth.
- **The eval gate floor cannot be lowered.** L1 (typecheck) and L2 (the runtime's own
  validator, invoked through its **public CLI** only) **always** block. The override surface can
  only **raise** the floor (e.g. `golden: always`); it can never disable L1/L2. After the eval
  gate, the policy gate still clears the `Untrusted` brand.
- **Locality of regeneration.** The cache key is per artifact, keyed by a content hash
  (`dataVersion`) over the exact facts that artifact depends on, plus the seed. Editing one fact
  regenerates only the artifacts that depend on it; everything else stays cache-hot. Whitespace
  and line-ending churn do not bust the cache (facts are normalized before hashing).
- **User code is never overwritten.** If you bring real code, Zero uses yours and generates only
  what is missing; an author-owned file is off-limits to the engine.

---

## `compliance:` — risk tier and governance

The `compliance:` block sets a single declarative **risk tier** that coordinates the existing
permission model, the fail-closed policy gate, sub-agent tool scoping, audit, and (at the top
tier) a kill switch. It is governance data the Agent may read and a reviewer may diff
(**Principle 1**); the runtime **decision** records it produces are emitted to a swappable audit
sink and live **outside** the data repo (an audit log is not a fact). Omit the block and the
tier resolves to `standard`. (Spec: `docs/specs/039-risk-tiers/`.)

### The tier

| `risk_tier` | Posture | Default when unset |
|---|---|---|
| `low` | **auto** — allow-by-default gate, permissive mode, broad tools, audit off | — |
| `standard` | **ask** — confirm each consequential action; allow-rules may short-circuit | ✅ used when `compliance:`/`risk_tier` is absent |
| `high` | **ask + audit** — `standard` + mandatory audit + enforced least-privilege tool scope | — |
| `critical` | **deny-by-default + audit + kill switch** — only explicitly-allowed access runs | — |

The mapping from tier to posture is **fixed and monotone**: a higher tier is never looser on any
axis (permission-mode default, gate disposition, audit, tool-scope enforcement, kill switch).
The posture is **engine-owned** — an operator cannot point `critical` at a laxer mode or
disposition. There is an absolute floor: **no tier yields "no gate"** — `low` still runs the
gate, it only relaxes the default decision. An unknown `risk_tier` value is **rejected** at
validation, never silently defaulted.

### Field reference

Field names are snake_case to match the YAML. All keys optional; unknown governance keys are
rejected (fail-closed).

| `ever.yml` path | Type | Default | Notes |
|---|---|---|---|
| `compliance.risk_tier` | enum (`low`/`standard`/`high`/`critical`) | `standard` | the single governance knob |
| `compliance.kill_switch.engaged` | boolean | `false` | declarative engage; armed only at `critical` |
| `compliance.kill_switch.transportSecret` | string (secret **name**) | — | optional out-of-band engage signal, by name (P9) |
| `compliance.audit.sink` | string | — | the audit sink selection at `high`/`critical` |
| `compliance.audit.transportSecret` | string (secret **name**) | — | the sink transport credential, by name (P9) |
| `compliance.frameworks` | (reserved) | — | opaque pass-through to a compliance-**framework** package (see below) |

```yaml
# ever.yml — high-tier governance: mandatory audit to a named sink.
compliance:
  risk_tier: high
  audit:
    sink: external-log              # the audit sink selection
    transportSecret: AUDIT_TOKEN    # NAME only — the value lives in the host secret store
secrets:
  AUDIT_TOKEN: AUDIT_TRANSPORT_TOKEN
```

```yaml
# ever.yml — critical tier: deny-by-default + audit + an armed kill switch.
compliance:
  risk_tier: critical
  audit:
    sink: siem
    transportSecret: SIEM_TOKEN
  kill_switch:
    engaged: false                  # also toggled by `0 compliance kill` / `0 compliance resume`
    transportSecret: KILL_SIGNAL    # optional out-of-band engage signal (by name)
```

### Behavior notes

- **Audit fails closed.** A `high`/`critical` tier with no resolvable audit sink does not boot
  loose — it fails closed (refuse-to-boot or degrade-to-deny). At mandated tiers, **both allow
  and deny** decisions are recorded; the engine never silently drops a record.
- **Tool scope tightens, never grants.** At `high`/`critical`, the **existing** per-sub-agent
  declared tool scope (`tools: [...]`) is enforced so a tool outside the declared set is
  unreachable. The tier can only **shrink** the effective set; it never adds a tool, and scope
  membership never overrides the gate.
- **Kill switch.** Armed only at `critical`. Engaging it flips the active gate to deny-everything
  for the environment **without a code change or redeploy**; once engaged, no new access clears.
  `engage`/`resume` are themselves audited.
- **The tier value is reviewable in Git.** The `risk_tier` you set is policy history, tracked in
  Git and reversible (**Principle 10**) — distinct from the runtime decision audit log, which is
  emitted to the swappable sink.

### `compliance.frameworks` (reserved)

The risk-tier **engine** is core; each named compliance **framework** ships as a separate,
opt-in package. The first such package ships support for **SEC** only; the mechanism stays
extensible so additional frameworks can be added as data. The `frameworks` key is an **opaque
pass-through** here — its values and semantics are owned by the compliance-framework feature
(`docs/specs/047-compliance-sec/`), not by the risk-tier engine. A framework may only **tighten**
the resolved posture, never loosen the floor. Segregation-of-Duties is **deferred**; v1 ships the
`risk_tier → permission-mode / gate / tool-scope` mapping only.

---

## Putting it together

A guest runtime that needs code, generating into a build cache, recognizing a repo-root identity
file, under high-tier governance — every block declarative, every secret by name:

```yaml
# ever.yml — illustrative end-to-end (generic token `acme`). All blocks are optional.
brand:
  voice: concise, candid

runtime:
  token: acme                  # opt-in guest runtime (native is the default; omit for native)
  options:
    mode: in-process
  codegen:
    outDir: .ever-build        # gitignored build cache for any generated code

materialize:
  commit: false                # cache-only (default); generated code is a build artifact
  seed: 7
  eval:
    typecheck: always
    runtimeValidate: always
    golden: on-commit

layout:
  instructions: SOUL.md        # recognize a repo-root identity file; nothing is moved
  skills: [ .ever/, skills/ ]  # union: read both, .ever/ first

compliance:
  risk_tier: high              # ask + mandatory audit + enforced tool scope
  audit:
    sink: external-log
    transportSecret: AUDIT_TOKEN

secrets:                       # P9 — every credential is a NAME, resolved from the host env
  anthropic: ANTHROPIC_API_KEY
  model: MODEL_API_KEY
  AUDIT_TOKEN: AUDIT_TRANSPORT_TOKEN
```

Inspect what actually resolved from the file:

```bash
0 check               # resolved providers; with no runtime selected -> the native runtime
0 providers list      # enumerate available runtimes + which one is selected
0 why layout          # (proposed) per-concept layout decisions + why each path won
```

### Cross-references

- Runtime seam (`AgentRuntimeRef` / `RuntimeProviderRef`): `docs/specs/035-runtime-provider/`
- Layout recognition (`ProjectLayoutRef`): `docs/specs/036-agent-layout-recognition/`
- Generation / materialization (`MaterializationProviderRef`): `docs/specs/037-generation-layer/`
- Risk tiers & governance: `docs/specs/039-risk-tiers/`
- Compliance framework (SEC): `docs/specs/047-compliance-sec/`

The runtime-validated schemas for every block live in the `contracts/` subdirectory of each spec
dir above (`*.schema.json`); those files are authoritative for exact field types and validation.
