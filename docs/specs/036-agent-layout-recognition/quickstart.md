# Quickstart: Agent layout & convention recognition (dual/multi)

**Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> A short, **creds-free** walkthrough of how an author and a plugin developer exercise native
> layout recognition. Everything here is **proposed** (the resolver does not exist in the repos
> today; only `KernelOptions.root` does). No model key, no network, and no secrets are needed —
> recognition is a local, read-only filesystem scan. Phrasing is generic and native: the three
> recognized conventions are the `.ever/` tree (`ever`), repo-root files (`repo-root`), and a
> filesystem agent subtree (`filesystem`).

## 0. The one-line mental model

> Given a repo `root`, Ever Zero reads it once at boot, recognizes the `.ever/` / repo-root /
> filesystem conventions present **as-is with no file moving**, and resolves a per-concept
> source of truth — `.ever/` by default, `ever.yml` `layout:` to override — logging every
> choice so `0 why layout` can explain it.

DIAGRAM: repo on disk => detect(root) => resolved ProjectLayout => 0 why layout explains each concept

## 1. Greenfield — zero config, `.ever/` defaults everywhere

A brand-new repo needs **no `ever.yml`**. Create a `.ever/` tree and Ever Zero recognizes it.

```bash
mkdir my-agent && cd my-agent
mkdir -p .ever/skills/greet .ever/memory
printf 'You are a concise, candid assistant.\n' > .ever/instructions.md
printf -- '---\nname: greet\n---\n# Greet\nSay hello warmly.\n' > .ever/skills/greet/SKILL.md
```

Ask the resolver what it sees — no config, no creds:

```bash
0 why layout
```

```
memory       -> .ever/memory/        [chosen: dotever]
skills       -> .ever/skills/        [chosen: dotever]
instructions -> .ever/instructions.md [chosen: dotever]
tools        -> (none)               [chosen: default-empty]
agents       -> (none)               [chosen: default-empty]
hooks        -> (none)               [chosen: default-empty]
workflows    -> (none)               [chosen: default-empty]
knowledge    -> (any content folder) [chosen: dotever]
  hint: pin any line with `layout: { <concept>: <path|convention> }`
```

No `ever.yml` was written, parsed, or required — `configName` resolves to `undefined` and the
`.ever/` defaults apply (the "config optional when a layout is detected" guarantee).

## 2. A repo-root convention repo — recognized as-is, no files moved

Ever Zero also recognizes instruction/skill/memory/… conventions laid out **at the repo root**. The
signal is the required pair `agent.yaml` **and** `SOUL.md`.

```bash
mkdir root-agent && cd root-agent
printf 'name: support\nversion: 0.1.0\ndescription: a support agent\n' > agent.yaml
printf 'I am Support. I am calm, precise, and never invent facts.\n'    > SOUL.md
printf 'Must always cite a source. Must never guess.\n'                 > RULES.md
mkdir -p skills/triage memory
printf -- '---\nname: triage\n---\n# Triage\nClassify the request.\n'   > skills/triage/SKILL.md
```

```bash
0 why layout
```

```
instructions -> SOUL.md     [chosen: repo-root]  (also saw: RULES.md)
skills       -> skills/      [chosen: repo-root]
memory       -> memory/      [chosen: repo-root]
  hint: add `.ever/` files to override any concept; nothing on disk is moved.
```

Recognition is **read-only**: `agent.yaml`, `SOUL.md`, `RULES.md`, `skills/`, and `memory/` stay
exactly where they are. Ever Zero reads them; it never rewrites or "converts" the repo.

## 3. A mixed repo — precedence resolves it concept-by-concept

Add a `.ever/` tree to the repo-root repo from §2. There is **no** global "this repo is X" flag;
precedence is evaluated per concept: explicit `ever.yml layout:` → `.ever/` → single present
convention.

```bash
# (continuing in root-agent/)
mkdir -p .ever/memory .ever/skills/greet
printf -- '---\nname: greet\n---\n# Greet\n'  > .ever/skills/greet/SKILL.md
```

```bash
0 why layout
```

```
instructions -> SOUL.md                 [chosen: repo-root]  (no .ever/instructions.md)
memory       -> .ever/memory/, memory/  [chosen: dotever]    (root memory/ merged: dual)
skills       -> .ever/skills/, skills/  [chosen: union]      (+ skills/, .ever/ first)
```

Three things to notice:
- **`instructions`** stayed `repo-root` — `.ever/instructions.md` does not exist, so the
  repo-root `SOUL.md` is still authoritative.
- **`memory`** is **dual**: `.ever/` wins (it is Ever Zero's own namespace) but the root `memory/` is
  still listed and read — one binding, two paths.
- **`skills`** is a **union**: both folders are read (`.ever/` first), and identical
  Agent-Skills `SKILL.md` ids dedupe.

## 4. Override precedence with `ever.yml` `layout:` — without moving files

The only reasons to add an `ever.yml` are (a) to enable a runtime, or (b) to override layout
precedence. Here is (b): pin three concepts; the rest auto-detect. All keys are optional.

```yaml
# ever.yml  (root-agent/)
layout:
  instructions: SOUL.md          # keep the repo-root identity file
  memory:       .ever/memory/    # prefer .ever/ over root memory/ (resolution only)
  knowledge:    [ .ever/, knowledge/ ]   # union: read both, .ever/ first
  # skills, tools, agents, hooks, workflows: omitted -> detected defaults
```

```bash
0 why layout
```

```
instructions -> SOUL.md         [chosen: override]
memory       -> .ever/memory/   [chosen: override]   (root memory/ ignored, not moved)
knowledge    -> .ever/, knowledge/ [chosen: override] (union)
skills       -> .ever/skills/, skills/ [chosen: union]
```

The override changes **resolution, never files**: `memory: .ever/memory/` makes `.ever/memory/`
authoritative even though a root `memory/` exists — and the root folder is left untouched on
disk. If you pin a concept to a folder that is not on disk, the override still wins, but the
resolver emits a warning so the disagreement is visible:

```
memory -> .ever/memory/ [chosen: override]  WARN override target not found on disk
```

## 5. A filesystem agent subtree is recognized only with a runtime plugin

A self-contained `agent/` subtree is the `filesystem` convention. Because it implies an
executing guest runtime, it is **plugin-gated**: with no runtime plugin enabled, a bare `agent/`
is left untouched and the resolver falls through to `.ever/`.

```bash
mkdir fs-agent && cd fs-agent
mkdir -p agent/skills/verify
printf 'export default {}\n' > agent/agent.ts     # an entry module
printf -- '---\nname: verify\n---\n# Verify\n'    > agent/skills/verify/SKILL.md
0 why layout
```

```
# No runtime plugin enabled -> agent/ NOT recognized; greenfield .ever/ default.
instructions -> (none)  [chosen: default-empty]
skills       -> (none)  [chosen: default-empty]
  note: an `agent/` subtree was found but is not recognized without a runtime plugin.
```

Enabling a runtime plugin (a `providers:`/`extensions:` decision in `ever.yml`, opt-in and never
the default) is what makes the `filesystem` fingerprint count — at which point `0 why layout`
binds the `agent/` slots. Recognizing `.ever/` never needs a plugin; recognizing `agent/` always
does.

## 6. Consume the resolved layout from code (plugin developers)

Downstream code never hardcodes folders — it asks the layout. Merging consumers (memory readers,
skill loaders) call `locate(concept)` and read every path; single-source consumers call
`resolve(concept)`. Illustrative, proposed:

```ts
// PROPOSED — a consumer reads paths from the layout, never hardcodes them.
import { ProjectLayoutRef } from '@ever-zero/core';

const layout = ctx.get(ProjectLayoutRef);          // resolved once at boot, frozen

// Dual recognition, free: read .ever/memory/ AND memory/ if both present.
for (const b of layout.locate('memory'))
  for (const p of b.paths) await readMemoryFrom(p);

// Single source of truth: .ever/instructions.md OR SOUL.md (+RULES.md).
const instr = layout.resolve('instructions');
if (instr) await loadInstructions(instr.paths);

// Why did a concept resolve the way it did? (same data 0 why layout shows)
console.log(layout.resolve('memory')?.reason);
```

## 7. What you just relied on (and what you did not)

| You relied on | You did NOT need |
|---|---|
| a local, read-only filesystem scan | a model key / any credential |
| `.ever/` recognized with no config | an `ever.yml` (greenfield/detected repos boot without one) |
| repo-root + filesystem conventions recognized as-is | any file to be moved, renamed, or "converted" |
| per-concept precedence (`ever.yml` → `.ever/` → single present) | a global "this repo is convention X" flag |
| every choice logged + `0 why layout` | a separate telemetry channel (reuses `ObservabilityPoint`) |

## 8. Verifying it works (creds-free)

```bash
# 1. Greenfield resolves to .ever/ with no ever.yml.
0 why layout            # expect: dotever / default-empty lines; configName undefined

# 2. Recognition moves nothing.
git status --porcelain  # expect: empty (detect(root) never writes)

# 3. Dual recognition: with both .ever/memory/ and memory/, both appear.
0 why layout            # expect: memory -> .ever/memory/, memory/ [chosen: dotever]

# 4. Override wins; a missing target warns but still wins.
0 why layout            # expect: [chosen: override] (+ WARN if the pinned path is absent)
```

These four checks exercise the full v1 surface — detection, the `.ever/` default, dual
recognition, the `ever.yml` override, the warning path, and the logged explanation — with no
credentials and no network. The deeper algorithm (every fingerprint probe, the edge-case table,
acceptance criteria) is in `./research.md`; the exact illustrative
interfaces are in `./contracts/agent-layout-recognition.ts`.
