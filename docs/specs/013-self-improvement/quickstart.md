# Quickstart: Self-improvement loop, teaching journal & replay

**Feature**: `013-self-improvement` · **Plan**: ./plan.md · **Spec**: ./spec.md

How a developer exercises and verifies this feature once built. Each step maps to acceptance scenarios (spec) and FR/NFR ids. Commands use the `0` CLI (oclif verbs — §38.2). Everything happens against a **data repo** (facts), never app code.

> **Prereqs**: an Ever Zero data repo (e.g. the `acme-careers` fixture from Appendix C — `ever.yml` + content folders + `.ever/`); `0` on PATH; an `AgentProvider` configured (AI SDK 6 + Gateway, hosted-first — Appendix L.2). The loop is **opt-in** and **off by default** (FR-012) — steps 1–4 work with it disabled.

> **As-built note (added during the docs↔code alignment pass — additive).** The shipped CLI verbs live in `apps/cli/src/commands/` (`replay.ts`, `loop.ts`, `review.ts`, `goal.ts`) and the journal in `apps/cli/src/journal.ts` (`TeachingJournalStore`). Today the verbs are **surface-complete, runtime-drive-pending (`TODO(M2)`)**: `0 replay` selects/filters/partitions the journal and returns a well-formed `ReplayRun` but reports `evalScores: []` until the M2 re-run-through-Agent lands; `0 review`/`0 loop` return the correct propose/loop result shapes with empty `proposals` until the M2 drive lands (research.md G2). The **v2 self-building** steps (§§8–9 below) are realised by the separate command **`0 synthesize`** from `@ever-zero/plugin-self-building` (feature 028) — the offline genesis → rollup → cluster → ground-check → propose/gap → gate → commit pass — rather than by `0 review` in this build. On-disk journal fields are `index`/`at`/`commit`/`tag`/`author`/`sideEffecting` (research.md D16). Every **Verify** below describes the intended end-state; where a behaviour is M2-pending it is noted at the step.

---

## 1. Teach the site — watch ordered entries land in the journal  (FR-001/002/003/004 · scenario 1)

Issue a few teaching commands (in the console or as verbs):

```bash
0 fact    "We have offices in Berlin, Lisbon, and Austin"
0 correct "Senior Rust is EU-remote, not US-remote"
0 always  "Lead JobsBoard with team + location"
0 tone    "Warm but concise; no corporate filler"
```

Then inspect the journal:

```bash
ls .ever/journal/
# 0001-fact-office-locations.json
# 0002-correct-senior-rust-location.json
# 0003-always-lead-team-location.json
# 0004-tone-warm-concise.json

git log --oneline .ever/journal/        # one commit per teaching (FR-004)
cat .ever/journal/0002-correct-senior-rust-location.json
```

**Verify**
- One file per teaching, named by a monotonic ordinal = **issue order** (FR-002).
- Each entry records the **verb + intent + author + commitRef**, and **no code/patch** (FR-003) — open one and confirm it reads like a description of the teaching, not a diff.
- Each teaching is its **own Git commit** — a diffable, reviewable artifact (FR-004).
- The journal is **append-only**: earlier entries are unchanged after later teachings (FR-005).

---

## 2. Replay over the current model — reconstruct + report eval scores  (FR-006/009 · scenario 2)

```bash
0 replay
```

**Verify**
- The journalled intents are re-applied **in original order** (`fact → correct → always → tone`) and the learned behaviour is reconstructed (FR-006).
- The run prints **golden-eval scores** per scenario (FR-009), e.g.:

```
replay: 4 intents applied (0 side-effecting skipped)
golden evals:  jobs-board 0.94   home 0.91   apply-cta 0.97
```

- `promoted: false` — replay **reconstructs and reports**; it does not auto-adopt (research D6).

---

## 3. Replay onto a new model — judge the target before adopting  (FR-007/009/010 · scenario 3)

```bash
0 replay --model claude-next-x
```

**Verify**
- The **same journal** reconstructs the learned behaviour on the **new model** without re-teaching by hand (FR-007/010).
- New golden-eval scores are reported. If they are **lower** than step 2, you **decline** to adopt — replay never promotes on its own (spec Edge case, research D6). If higher, you adopt via the gated promote flow (step 6+), not automatically.

Portability check (FR-010):

```bash
0 replay --fork ../acme-careers-fork     # reconstruct the same behaviour on a forked repo
```

---

## 4. Replay a subset since a tag  (FR-008 · scenario 4)

```bash
git tag teach-checkpoint                 # mark a point in history
0 always "Show salary band when present"  # one more teaching → 0005-*

0 replay --since teach-checkpoint         # only entries AFTER the tag
0 replay --since 0003                      # OR by journal ordinal (research D5)
```

**Verify** only entries recorded **after** the marker are re-applied (FR-008).

---

## 5. Enable the loop (opt-in) and observe signals  (FR-012/013/014 · scenario 5)

In `ever.yml` (declarative YAML — never code):

```yaml
improve:
  enabled: true
  mode: reviewed-pr            # reviewed-PR flow first (Principle 10)
  evals: .ever/evals
  autonomy:
    default: human-approved    # the auto-promote bar is operator-set (research D9)
```

Accumulate signals (serve some traffic / run evals — features 012/017), then:

```bash
0 review                       # run the observe → review → propose pass (§38.2)
```

**Verify**
- With `enabled: false`, steps 1–4 still work (FR-012) — teaching/journal/replay are independent of the loop.
- The loop draws **only** on `.ever/traffic/`, `.ever/evals/`, and generation traces (FR-014) — it never reaches a live DB.

---

## 6. Open the proposal as a preview link — bi-modal diff  (FR-016/019/020/021 · scenario 6)

`0 review` opens a **PR against the data repo** ("propose, never push" — FR-016) and prints a **unique preview URL**:

```
proposal #1: distill JobsBoard → Tier-2 template (cheaper/faster)
  writes:   .ever/instructions.md
  preview:  https://acme-careers-pr1.preview.sites.example     ← open as a LINK
  humans:   rendered HTML diff
  agents:   Markdown/JSON projection diff
```

**Verify**
- The proposal renders into its **own immutable preview** at a unique URL (FR-019).
- It is opened **as a link, never an iframe** (FR-020, NFR-006).
- The **same artifact** is reviewable as **HTML for humans** and **Markdown/JSON for agents** (FR-021).
- The proposal touches **delivery only** (`.ever/instructions.md` / kit / cache policy / model) and **never a content fact** (FR-017/018) — confirm the diff matches Appendix C.5 ("the data did not change; the generation did").

---

## 7. Pass (or fail) the eval gate  (FR-022/023 · scenarios 7 & 9)

```bash
0 eval --proposal 1            # run the render-quality gate (golden + faithfulness + policy)
```

**Verify**
- A proposal that **regresses** a golden snapshot, faithfulness, or a policy/safety invariant is **blocked** — the gate blocks the **PR, not users** (FR-023, scenario 9).
- A clean proposal **passes**; the LLM judge may advise but is **not the sole gate** (FR-022).

---

## 8. Promote, then roll back — both are alias re-points  (FR-024/025/026 · scenarios 7 & 8)

```bash
0 promote 1                    # land the commit + re-point production alias — NO rebuild
0 rollback                     # pin the previous data/model/kit triple — NO code redeploy
```

**Verify**
- Promote lands a **versioned commit recording the eval justification** (FR-024) and updates production by **re-pointing the alias** at the already-rendered `ever.output/` artifact — no rebuild, no redeploy (FR-025).
- Rollback restores the **prior triple** (content via Git, model/kit via config) **instantly**, returning the site to its prior behaviour (FR-026, scenario 8).

---

## 9. Graduated per-route autonomy  (FR-027 · scenario 10)

```yaml
improve:
  autonomy:
    perRoute:
      /jobs: auto-merge        # long, stable, high-faithfulness route → auto once gates pass
      /careers/new: human-approved   # freshly-migrated → stays human-approved
```

**Verify** a gated-pass proposal on `/jobs` may **auto-merge**, while one on a fresh/low-confidence route stays **human-approved** (FR-027). The exact numeric bar is operator-set — it is **open in the design** (§28, research D9).

---

## 10. Budget-bounded autonomy  (FR-028 / NFR-008 · scenario 11 & budget edge case)

```bash
0 loop "raise /careers eval to 0.9"      # bounded autonomous run toward a stop bar
```

**Verify**
- The run is bounded by an **eval bar and a budget** plus the same **tool-call / file-touch ceilings** as any agent run (FR-028) — it stops at the bar, it does not run away.
- On a **budget cap breach**, the run **degrades to the cheap-tier default** and emits a **traced anomaly event** — never a silent failure (NFR-008).

---

## 11. Side-effects are never replayed  (FR-011 · side-effect edge case)

Teach something side-effecting (a capability/mutation), then replay:

```bash
0 connect "post new roles to our Slack #hiring"   # side-effecting → journalled, flagged
0 replay
# replay: ... (1 side-effecting skipped)
```

**Verify** the side-effecting entry is **journalled** (history stays complete) but **never re-run** by replay or the loop (FR-011) — it stays on the origin.

> **As-built note (G1):** in this build, `0 connect` is journalled with `sideEffecting: false` (the shared `teach()` path stamps every verb non-side-effecting), so a `connect` entry would NOT yet be skipped by replay. The fixture/intended behaviour above is tracked as research.md **G1** / task **T059**. The exclusion machinery itself (`isExcluded`, `skippedSideEffecting`) is shipped and correct once the entry is flagged.

---

## 12. (v2) Self-building — grow a grounded route, flag a gap, restructure with care  (FR-031–039 / NFR-011 · scenarios 13–16)

> **As-built:** the v2 shape-growth engine ships as the **`0 synthesize`** command from `@ever-zero/plugin-self-building` (feature 028), not as `0 review` in this build. It runs the offline pass **genesis → rollup → cluster → ground-check → propose/gap → gate → commit**.

Enable self-building (independently opt-in from delivery tuning — FR-039), seed the demand ledger, then run the offline pass:

```yaml
# ever.yml — self-building is its own toggle, default OFF (FR-039)
selfBuild:
  enabled: true
```

```bash
# accumulate unmet demand (route-misses / no-result searches / agent-absent / low-faithfulness)
# the runtime harvests these fire-and-forget into the .ever/demand/ ledger (packages/runtime/src/demand)
0 synthesize                      # the offline rollup → cluster → ground-check → propose/gap → gate → commit pass
```

**Verify**
- A **groundable** demand cluster (the real careers data can answer it faithfully) becomes a `RouteProposal` carrying a **URL + resolved intent + backing grounding query + kit/island layout** (FR-031/032), gated by the four evals (`faithfulness`/`policy`/`a11y`/`linkIntegrity`) and an immutable per-proposal **preview link**, then committed to the route manifest in `.ever/` only on a clean gate (`isRouteProposal` branch; `manifest/route-manifest.ts` `upsertRoute`).
- An **ungroundable** cluster (no backing data / below the faithfulness floor) is logged as a **`ContentGap`** for the operator and **never emitted as a thin page** (FR-033, Principle 5; `isContentGap` branch). The §52 invariant holds: it tunes delivery, grows structure, fills gaps — never fabricates truth.
- **Route creation is held to a STRICTER gate** than a prebake/IA tweak — a higher faithfulness bar AND reviewed-PR by default (`gate/autonomy.ts` `faithfulnessBarFor`/`reviewModeFor`); a freshly-synthesised route stays human-approved (FR-037).
- A shape change passes the **same** gate + preview as a delivery tune and is **instantly reversible** — `retireRoute` is a reversible data diff to `.ever/routes/`, so growth is not one-way (FR-035, spec Edge case).
- **URL stability:** the gate's `linkIntegrity` eval blocks a proposal that would **orphan or dangle** a crawlable URL, and `RouteManifestEntry.indexing: 'index'|'noindex'` guards indexing (NFR-011). The explicit `redirectFrom`/canonical emission on a *changed indexed* URL is owned by the deploy/alias layer (010-deploy-targets) — the open `[NEEDS CLARIFICATION]` (plan.md Phase 0 item D-v2-14, spec Clarification / task T043d).
- With `selfBuild.enabled: false`, the shape arm does **no work** while teaching, journal, replay, and delivery tuning still function — and vice-versa (FR-039).

---

## Done — acceptance summary

| Scenario | Step | Key FR |
|---|---|---|
| 1 teaching journalled in order | 1 | FR-001/002/003/004 |
| 2 replay reconstructs + reports | 2 | FR-006/009 |
| 3 replay over a new model | 3 | FR-007/009/010 |
| 4 `--since` subset | 4 | FR-008 |
| 5 loop observes recorded signals | 5 | FR-012/013/014 |
| 6 preview link, bi-modal diff | 6 | FR-016/019/020/021 |
| 7 eval gate + promote | 7, 8 | FR-022/024/025 |
| 8 instant rollback | 8 | FR-026 |
| 9 gate blocks a regression | 7 | FR-023 |
| 10 graduated per-route autonomy | 9 | FR-027 |
| 11 budget-bounded run | 10 | FR-028/NFR-008 |
| — side-effects excluded | 11 | FR-011 |
| 13–16 (v2) grow grounded routes / flag gaps / restructure with stable URLs | 12 | FR-031–039 / NFR-011 |

If every **Verify** holds, the feature satisfies its spec and Constitution Principle 10: improvement is opt-in, eval-gated, previewed as a link, delivery-only, and instantly reversible — and the education is portable across models via the journal.
