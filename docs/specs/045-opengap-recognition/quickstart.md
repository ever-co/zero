# Quickstart: OpenGap standard recognition (`@ever-zero/plugin-opengap`)

**Spec**: ./spec.md · **Data model**: ./data-model.md · **Research**: ./research.md · **Contracts**: ./contracts/

> A short, **creds-free** walkthrough: take a repository authored to the **external OpenGap open
> standard** (git-native `agent.yaml` / `SOUL.md` / skills / memory / hooks / workflows /
> compliance; reference CLI/runtime GitAgent) and have Ever Zero **recognize and run it AS-IS** — no
> files moved, no code required, no model key, no network — via the opt-in plugin
> `@ever-zero/plugin-opengap`. Everything here is **proposed** (the plugin does not exist in the repo
> today). The plugin rides the native seams **036** (layout recognition), **037** (generation, for
> code-shaped guests only), and **039** (risk tiers, for `compliance/`); it **supports the
> standard** the way an editor supports a file format and **never vendors GitAgent's code**
> (research Decision 10). OpenGap is opt-in; Ever Zero's native `.ever/` path stays the default.

## 0. The one-line mental model

> Point Ever Zero at an OpenGap repo, add **one** line to `ever.yml` to enable the plugin, and Ever Zero
> reads `agent.yaml` + `SOUL.md`/`RULES.md`/skills/memory/tools/hooks/workflows/`compliance/`
> **exactly where they sit**, assembles the standard's instructions in its documented order, and
> **runs the agent on Ever Zero's native runtime** — no file moved, no code generated, `0 why layout`
> explains every binding.

DIAGRAM: OpenGap repo (agent.yaml + SOUL.md + ...) => enable @ever-zero/plugin-opengap in ever.yml => 0 why layout shows each concept bound to its OpenGap path => 0 run executes it natively

## 1. An OpenGap repo (creds-free fixture)

Create a minimal repo authored to the standard. The only two **required** files are `agent.yaml`
and `SOUL.md` (FACTS §A.1); everything else is optional and recognized as-is.

```bash
mkdir support-agent && cd support-agent

# agent.yaml — the standard's only strictly-schema'd file (read as facts, never rewritten).
cat > agent.yaml <<'YAML'
name: support-agent
version: 0.1.0
description: A calm, precise customer-support agent.
spec_version: 0.1.0
model:
  preferred: "anthropic/claude-sonnet-4-6"
  constraints: { temperature: 0.2 }
skills: [triage]
tools: [search]
compliance:
  risk_tier: standard
YAML

# The OpenGap instruction set (recognized + assembled in the standard's order).
printf 'I am Support. I am calm, precise, and I never invent facts.\n' > SOUL.md
printf 'Must always cite a source. Must never guess.\n'                > RULES.md
printf 'Maker proposes; a human checker approves refunds.\n'           > DUTIES.md

# Skills — Anthropic Agent-Skills SKILL.md (identical format Ever Zero uses; copied verbatim).
mkdir -p skills/triage
printf -- '---\nname: triage\n---\n# Triage\nClassify the request, then route it.\n' > skills/triage/SKILL.md

# A declarative tool — YAML, no code (declarative-over-programmatic; code never required).
mkdir -p tools
printf 'name: search\ndescription: Search the knowledge base.\ninput: { type: object }\n' > tools/search.yaml

# Memory + knowledge, laid out the standard's way.
mkdir -p memory knowledge
printf '# MEMORY\nReturning customers prefer email.\n'      > memory/MEMORY.md
printf 'index:\n  - kb.md\n'                                 > knowledge/index.yaml
printf '# KB\nRefunds within 30 days.\n'                     > knowledge/kb.md

git init -q && git add -A && git commit -qm "support agent (OpenGap)"
```

No Ever Zero files yet — this is a stock OpenGap repo.

## 2. Without the plugin: Ever Zero does NOT claim it's an OpenGap repo

OpenGap recognition is **opt-in**. With no plugin enabled, Ever Zero's **core** recognition (036) still
reads the *generic* root files it knows (a `SOUL.md` as instructions), and `.ever/` is the default
— but the **standard-specific** mapping (the `agent.yaml` manifest, `compliance/`, the hook event
map) is **not** applied.

```bash
0 why layout
```

```
instructions -> SOUL.md   [chosen: repo-root]   (generic recognition; agent.yaml not interpreted)
skills       -> skills/    [chosen: repo-root]
  note: an OpenGap manifest (agent.yaml) was found. Enable `@ever-zero/plugin-opengap`
        to recognize this repo as the OpenGap standard (opt-in; native path is the default).
```

Ever Zero is honest: it *sees* `agent.yaml` but does not pretend to interpret the standard until you
opt in (research Decision 1, 12).

## 3. Enable the plugin — one line in `ever.yml`

```yaml
# ever.yml  (support-agent/) — the ONLY Ever Zero file you add. agent.yaml stays untouched beside it.
extensions:
  - "@ever-zero/plugin-opengap"     # opt-in: recognize + run the OpenGap standard
opengap:
  runMode: native              # run on Ever Zero's native runtime — no external runtime, no codegen
```

Install it like any plugin (resolves through the catalog; least-privilege):

```bash
0 add @ever-zero/plugin-opengap
```

## 4. With the plugin: recognized AS-IS, every binding explained

```bash
0 why layout
```

```
convention   = opengap   (fingerprint: agent.yaml + SOUL.md)
instructions -> SOUL.md, RULES.md, DUTIES.md   [chosen: opengap]  (assembled in standard order)
memory       -> memory/                         [chosen: opengap]
skills       -> skills/triage/SKILL.md          [chosen: opengap]  (copied verbatim — Agent-Skills)
tools        -> tools/search.yaml               [chosen: opengap]  (run from YAML; no code)
knowledge    -> knowledge/                       [chosen: opengap]  (grounding)
compliance   -> compliance: risk_tier=standard  -> 039 posture: standard
  partial: (none)   unsupported: channels, schedules (no OpenGap equivalent)
  hint: nothing on disk was moved; agent.yaml/SOUL.md/skills/ are byte-identical.
```

Confirm recognition moved nothing:

```bash
git status --porcelain     # expect: empty — recognition is read-only (as-is guarantee)
```

## 5. Run it — on Ever Zero's native runtime, creds-free

Because tools are declarative YAML and skills are verbatim Agent-Skills, the agent runs on Ever Zero's
**native** runtime with **no generated code** and **no model key** (Ever Zero's offline/deterministic
provider answers when `AI_GATEWAY_API_KEY` is absent — `ever/CLAUDE.md`):

```bash
0 run "A customer asks for a refund after 20 days."
```

```
[opengap] instructions assembled: SOUL -> RULES -> DUTIES  (standard order)
[opengap] skill 'triage' loaded verbatim; tool 'search' available from tools/search.yaml
[agent]   (offline deterministic plan) -> classify: refund-request; cite kb.md (within 30 days)
```

No external runtime was started, no code was generated, and `agent.yaml` was read as facts — not
rewritten.

## 6. `compliance/risk_tier` flows into the native risk-tier engine (039)

Add the standard's `compliance/` and Ever Zero maps `risk_tier` onto its native governance posture
(039). Ever Zero ships **risk tiers + SEC only**; other named frameworks are reported `partial`
(extensible), per that decision (research Decision 9).

```bash
mkdir -p compliance
cat > compliance/risk-assessment.md <<'MD'
# Risk Assessment
risk_tier: high
frameworks: [sec, finra]
MD
0 why layout
```

```
compliance -> risk_tier=high -> 039 posture: high (ask + audit + least-privilege tool scope)
  partial: compliance:finra  (framework not a built-in; SEC only — add as a 047 package)
  recognized: compliance:sec
```

Set `opengap.compliance.enforce: strict` in `ever.yml` to let the tier **block** through the 039
engine (default is `advisory` = warn). The plugin **maps** the tier; it never defines tiers,
frameworks, or a second gate (039 owns those).

## 7. Hooks are recognized as data and gated before they ever execute

```bash
mkdir -p hooks
cat > hooks/hooks.yaml <<'YAML'
on_session_start: { script: hooks/scripts/greet.sh }
agent_spawn:      { script: hooks/scripts/spawn.sh }
YAML
0 why layout
```

```
hooks -> hooks/hooks.yaml   [chosen: opengap]
  mapped:  on_session_start -> session-start
  partial: agent_spawn       (no native Ever Zero hook event yet — reported, not dropped)
  note: a recognized hook SCRIPT runs only behind Ever Zero's policy gate + sandbox; recognizing
        a hook never executes it (no instructions executed through data).
```

Recognition reads the hook files; **execution** clears the policy gate + sandbox (Principle 6) —
so a cloned, untrusted OpenGap repo cannot run code merely by being recognized (research Decision
8).

## 8. (Opt-in) A code-shaped guest runtime — code is MATERIALIZED, never required

Only if you opt a **code-shaped guest runtime** in (a separate, opt-in `runtime:` selection) does
Ever Zero need typed code for a slot. Then the **generation layer (037)** materializes it from the
declarative facts — eval-gated, `Untrusted` until the policy gate clears it, cached, and written
to a **gitignored build cache** (never `.ever/`, never your OpenGap files). A tool impl you already
shipped is used as-is; only the missing pieces are generated (037 FR-025).

```yaml
# ever.yml — OPT-IN only; omit this and everything above stays code-free.
runtime: <a-code-shaped-guest>     # selecting a guest is what activates 037 codegen
opengap:
  runMode: materialize
secrets:
  model: MODEL_API_KEY             # NAME only — used solely for the AI codegen path
```

```bash
0 build
```

```
[037] tools/search.yaml -> typed tool module (deterministic where 1:1, AI where not)
[037] eval-gate: typecheck OK + guest validator OK ; Untrusted -> policy gate -> Trusted
[037] cached (target, dataVersion, seed); written to the gitignored build cache (NOT .ever/)
[opengap] skills copied byte-for-byte (never generated)
```

Even here, your `agent.yaml` and `skills/` are untouched, and the generated `.ts` is a build
artifact, never a fact (P1; research Decision 7).

## 9. What you relied on (and what you did not)

| You relied on | You did NOT need |
|---|---|
| a local, read-only scan of the OpenGap files | a model key / any credential (native path) |
| recognition AS-IS (no file moved/renamed/rewritten) | to convert `agent.yaml` into `ever.yml` |
| skills loaded **verbatim** (same Agent-Skills format) | a skill translator / re-generation |
| tools run from YAML on the native runtime | any code in the repo (code never required) |
| `risk_tier` → the native 039 engine (SEC + tiers) | a second compliance gate / all OpenGap frameworks |
| every binding logged + `0 why layout` | a separate telemetry channel (reuses 036's) |
| one opt-in line in `ever.yml` | OpenGap to be an Ever Zero default (the native path is) |

## 10. Verifying it works (creds-free)

```bash
# 1. Opt-in gate: without the plugin, agent.yaml is NOT interpreted as the standard.
0 why layout                 # expect: repo-root generic recognition + a "enable plugin" hint

# 2. With the plugin: convention = opengap; concepts bound to their as-is OpenGap paths.
0 why layout                 # expect: convention=opengap; instructions/skills/tools/... bound

# 3. Recognition moves nothing.
git status --porcelain       # expect: empty (agent.yaml/SOUL.md/skills/ byte-identical)

# 4. Runs on the native runtime with no creds and no codegen.
0 run "refund after 20 days" # expect: offline deterministic plan; no external runtime started

# 5. Honest seams: unmapped hook events / non-SEC frameworks are reported `partial`, not dropped.
0 why layout                 # expect: partial: agent_spawn, compliance:finra (with remedies)
```

These five checks exercise the full creds-free surface — the opt-in gate, as-is recognition, the
native run, and the honest `partial` reporting — with no model key and no network. The deeper
mapping (the full `agent.yaml` field table, the hook event map, the `risk_tier` → 039 posture
table) is in `./data-model.md`; the rationale is in `./research.md`; the illustrative interfaces
are in `./contracts/opengap-recognition.ts`.
