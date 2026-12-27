# Quickstart: exercising the 0 CLI command surface

How a developer verifies feature 005 once built. Every step maps to a spec requirement and a
design-doc anchor. This exercises the **surface** (routing, registers, journalling, plugin
verbs); the engines a verb drives (console loop, render, proxy, scaffold) are other features
and are stubbed/mocked here.

Prereqs: the `ever` monorepo built; the `0` binary linked from `apps/cli`
(`bin: { "0": "./bin/run.js" }`); a throwaway directory.

---

## 1. The two registers (FR-001, FR-002, FR-003 · §70, §70.3)

```bash
# verb register — deterministic one-shot
0 status --json ; echo "exit=$?"     # prints machine-readable status, exits with a code, no prompt
0 --help                              # the full verb tree (matches contracts/command-surface.ts)
```

**Expect.** `0 status` prints JSON and exits 0; it never opens an interactive prompt (FR-002).
`0 --help` lists every core verb in the catalog.

```bash
# console register — bare 0
cd /tmp/fresh-empty-dir && 0          # empty dir → branches to scaffold (feature 011), no model call
```

**Expect.** Bare `0` in an empty dir branches to the scaffold flow; in a dir with content it
autodiscovers; in a detected app it offers in-place init; in an Ever Zero repo it opens the console
(FR-004; §24.7 lines 2251–2253). The branch decision is an immediate filesystem gate.

---

## 2. In-place init (FR-005 · §24.7)

```bash
cd /tmp/existing-app && 0 init
```

**Expect.** Adds `.ever/` + a root `ever.yml` to *this* repo; the existing app is untouched; no
separate repository is scaffolded (FR-005). Re-running surfaces "already an Ever Zero repo".

---

## 3. Conventional operator verbs use the conventional names (FR-006, FR-029 · §70.1)

```bash
0 build
0 deploy --prod
0 promote <deployment>
0 rollback
0 env list
0 logs --follow
```

**Expect.** Names and shapes match the tools they replace (FR-029). Each is a one-shot that
passes through to the resolved `DeployTarget` provider; `0 env` manages secret **references**,
never values (NFR-009). Switching deploy targets changes only `ever.yml` + `0 link`, not the
verbs (NFR-008; §70.5 lines 4777–4779).

---

## 4. Teaching verbs land in the right place AND journal in order (FR-010, FR-011, FR-016 · §38.1)

```bash
cd /tmp/acme        # an initialized Ever Zero repo
0 fact   "SF headcount is 200 now"
0 correct "we no longer ship to California"
0 prefer "lead jobs with team + location"
0 always "cite a source on stats"
0 tone   "warm, plain-spoken"
0 learn  ./brand.pdf
0 connect "postgres://…"      # DSN secret referenced by name, never stored in ever.yml
0 goal   "make /careers convert better"
```

**Expect (destinations, §38.1 Table 30):**
- `fact`/`correct`/`forget` → a reviewable diff in `content/`
- `prefer`/`always`/`never`/`tone` → a diff in `.ever/instructions.md`
- `learn` → `content/` + `.ever/skills/`; `connect` → `.ever/` + a skill
- none of them writes a hand-authored component (FR-011); each is a model-proposed diff, not a
  CRUD field write (NFR-002).

**Expect (journal, FR-016):** `.ever/journal/` now holds **one ordered entry per teaching
command above** (8 entries), each validating against
`contracts/teaching-journal.schema.json`, with `index` strictly increasing in the order run.
`0 why` (next) adds **none**.

```bash
# verify ordering + count
0 status --json | jq '.journal.entryCount'    # = number of teaching verbs run
```

---

## 5. `0 why` is read-only by construction (FR-015, NFR-006 · §70.5)

```bash
git -C /tmp/acme rev-parse HEAD > /tmp/before
0 why /careers
git -C /tmp/acme rev-parse HEAD > /tmp/after
diff /tmp/before /tmp/after && echo "READ-ONLY OK"
```

**Expect.** `0 why` explains provenance (which facts, skills, data source produced the render)
and makes **zero** repo writes — HEAD is unchanged and no journal entry is appended (the
`ReadOnlyCommand` contract bars the write sockets).

---

## 6. Bounded autonomy — `0 loop` cannot run away (FR-017, NFR-004 · §38.2, §76.5)

```bash
0 loop "raise /careers eval to 0.9"            # must refuse without caps, or use repo defaults
0 loop "raise /careers eval to 0.9" --eval-bar 0.9 --max-spend 2.00 --max-tool-calls 50
```

**Expect.** A run will not start without an eval-bar + budget (NFR-004). It stops at the
eval bar or the first ceiling (spend / tool-calls / file-touch) and **surfaces that it
stopped** as a traced event — never a silent continue (§76.5 line 6207).

---

## 7. Automation: workflow, schedule, replay (FR-018, FR-019, FR-020 · §38.2, §71.4)

```bash
0 workflow weekly-refresh            # deterministic steps from .ever/workflows/weekly-refresh
0 schedule "0 learn https://blog.acme/feed" daily
0 replay                             # re-run the journal in order over the current model + kit
0 replay --since <tag>               # partial replay from a tag
0 replay --model anthropic-next      # re-derive onto a named newer model (shipped; FR-033)
0 replay --kit <kit> --fork <repo>   # re-derive onto a new kit / forked repo (shipped)
```

**Expect.** `0 replay` re-runs the recorded teaching intents **in order** and reconstructs the
learned behaviour (FR-020; §71.4 lines 5011–5014). The shipped flag set includes `--since`,
`--model`, `--kit`, and `--fork` (the replay target triple, FR-033). Replay **never auto-promotes**
and **never re-runs side-effecting entries** (`sideEffecting` entries are reported as skipped).

---

## 8. Shadow adoption surface (FR-023, FR-024 · §24.6, §71.3)

```bash
0 shadow https://shop.acme.example
0 shadow promote /products /product/*
```

**Expect.** `0 shadow` registers the proxy session (the proxy/parity loop itself is feature
014). `0 shadow promote` cuts the listed routes over with the origin as fallback and **refuses
to promote a mutation route** (e.g. `/cart`) (FR-024; §71.3 line 4968). Variadic/glob arity
is `[NEEDS CLARIFICATION]` (spec Clarification 6).

---

## 9. Runtime plugin verbs appear without a rebuild (FR-028 · §70.4)

```bash
0 --help | grep -c 'analytics:'      # 0 (not installed)
0 add analytics                      # installs ever-plugin-analytics + wires ever.yml (a data diff)
0 --help | grep 'analytics:report'   # NOW present — no core rebuild
0 analytics report
0 remove analytics                   # cleanly reverses: verb gone, ever.yml line removed
0 --help | grep -c 'analytics:'      # back to 0
```

**Expect.** The contributed `0 analytics report` appears in `0 --help` the moment the plugin
installs and disappears on `0 remove` (FR-028; §70.4 lines 4724–4762) — proving "the CLI grows
without a core change".

---

## 10. `0 ui` is absent until the dashboard plugin is installed (FR-025 · §71.5)

```bash
0 ui                                 # error: unknown command (dashboard not installed)
0 add ui                             # installs ever-plugin-ui (optional)
0 ui ./workspace                     # NOW opens the dashboard in a browser, Git-backed
```

**Expect.** `0 ui` is a runtime plugin verb, not a built-in (FR-025; §71.5 lines 5031–5033).

---

## 10a. v2 data verbs, guidance escape hatch, sub-agents, migration (FR-009a/b/d/e/f · §24.4, §38.1/§38.2)

```bash
# read-only schema/consistency check — top-level; gates CI (non-zero exit on problems)
0 validate ; echo "exit=$?"

# bulk DATA ingest under the SCOPED `0 content` topic (no `content update` — editing content IS teaching)
0 content import ./data/products.csv
0 content validate                   # the same read-only check via the scoped topic

# the named-memory escape hatch — direct edit of durable guidance (NEVER content)
0 memory "Always use British spelling."

# specialist sub-agents under .ever/agents/
0 agents list                        # deterministic, CI-safe one-shot listing
0 agents create eval-sweeper --description 'runs the eval suite' --tools read,eval

# source migration (detected-app branch offers this alongside `0 init`)
0 migrate /blog                      # detect→import→map→verify→cut over; invariant appCodeLines == 0
```

**Expect.** `0 validate` is read-only and exits non-zero when it finds stale/contradictory facts
(FR-009a). `0 content <import|validate>` is the SCOPED data topic — there is **no** `0 content
update` (try it: it errors as unknown); editing content is routed through the teaching verbs
(FR-009d, §24.4). `0 memory <edit>` writes a reviewable diff to `.ever/instructions.md` only and
appends **no** model-interpreted journal entry (FR-009b). `0 agents`/`0 migrate` are the shipped
additive verbs (FR-009e/FR-009f); `0 migrate` writes only confirmed facts (`appCodeLines: 0`).

```bash
# --profile is honored by ANY verb (a declarative ever.yml overlay; secrets stay by name) — FR-031
0 deploy --profile staging
0 status --profile staging --json
```

---

## 11. Headless / CI parity (FR-030 · §70.3)

```bash
# the same teaching, with no console, in a pipeline
# (v2: editing content IS teaching — there is no `0 content update` verb, §24.4/§38.1)
0 fact "raise the SF office headcount to 240"     # the model locates + edits the relevant content
0 fact "we opened a Berlin office, 30 people"
0 eval                               # golden evals as a CI gate
0 deploy --prod
```

**Expect.** Every teaching/eval/deploy step runs headless, prints machine-readable output, and
exits with a status code — drivable from a GitHub Action, cron, Makefile, or another agent,
never opening the TUI (FR-030; §70.3 lines 4690–4716).

---

## Acceptance signals (what "done" looks like)

- [ ] Verb vs bare-`0` register decided with no model call; one-shot verbs never prompt (FR-002).
- [ ] Every teaching verb lands in its declared place and appends exactly one ordered journal
      entry validating against `teaching-journal.schema.json` (FR-010, FR-016).
- [ ] `0 why` produces zero repo writes (FR-015).
- [ ] `0 loop` refuses to start uncapped and surfaces every cap hit (NFR-004).
- [ ] A contributed `0 <topic>:<cmd>` appears in `--help` with no rebuild and `0 remove`
      reverses it (FR-028); `0 ui` absent until `0 add ui` (FR-025).
- [ ] Conventional operator verbs match the Vercel/Git idiom verbatim (FR-029).
- [ ] `0 validate` is read-only and exits non-zero on problems; `0 content` exposes only
      `import|validate` (no `update`); `0 memory <edit>` writes guidance only and appends no
      model-interpreted journal entry (FR-009a/b/d).
- [ ] `0 agents <list|create>` and `0 migrate [<section>]` are present and one-shot; `0 migrate`
      upholds `appCodeLines: 0` (FR-009e/FR-009f).
- [ ] `0 replay` accepts `--since/--model/--kit/--fork` and never re-runs side-effecting entries
      (FR-033); `--profile <name>` is honored by any verb (FR-031).
- [ ] A non-scaffold verb outside an Ever Zero repo returns a clear `not-an-ever-repo` error with a
      non-zero exit (exit 2 in the shipped bodies).
