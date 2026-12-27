---
title: Operating a Generated Site
sidebar_position: 3
description: Day-2 operations for a Zero site — running the self-improvement loop safely, the prebake/promotion loop as live ops, and rollback without a rebuild.
---

# Operating a Generated Site

A generated, modular site needs an operational story as concrete as its architecture. Ever Zero's answer reuses primitives already defined across the design (§9.1, §15.2, §51, §76, Appendix F): every response is explainable, every promotion is gated, every rollback is a single alias re-point.

:::note Operability invariant (§51)
Non-determinism is acceptable only because every response is **explainable, replayable, and reversible** after the fact. Modularity is acceptable only because every plugin is **isolated, versioned, and least-privileged**. Operations is where both promises are kept.
:::

---

## The five Day-2 primitives

The following five primitives cover every production concern for a generated site (§51):

| Primitive | Mechanism | Design section |
|---|---|---|
| Everything is traced | OTel spans; inputs stored per-response (intent, data/model/kit versions, seed, tier, cache hit) | §15.2, §76.2 |
| Evals are the CI gate | Golden cases in `.ever/evals/`; regressions block promotion, not users | §9.1, §76.1 |
| Budgets cap spend and abuse | Per-client and per-route caps; single-flight; cheap-tier default backstop | §25, Appendix F, §76.5 |
| Rollback is a version pin | Pin the previous (data, model, kit) triple — content via Git, model/kit via config — no code redeploy | §10, §51, §76.4 |
| Plugins are isolated | A failing extension is attributed and contained (§33); its capability degrades, the renderer does not | §33, §51 |

---

## Observability: reading a trace

Every response emits a single OpenTelemetry trace that spans both the render pipeline and the agent call (§76.2). The four numbers an operator watches, and what each signals:

| Signal | Healthy range | What it tells you | Affected by |
|---|---|---|---|
| Tier mix (Tier 0/1 share) | ≥ 90% | Tier-3 share _is_ the cost curve (§25); a rising tail means money leaking | promotion (§76.4), prebake (§76.6) |
| Cache hit rate (exact + semantic) | 90–98% | Master variable of §25; everything downstream follows | data-version churn, traffic shape |
| Faithfulness (p50 and per-route min) | p50 ≥ 0.95, no route < 0.85 | The trust signal; a single low-faithfulness route is the §27 risk made concrete | data quality, model drift |
| Cost per route ($/1 k requests) | tracks Table 7 | Localises spend to a route; denial-of-wallet and poor-fit pages are visible early | budgets (§76.5), prebake |

A representative trace for a Tier-2 cache-miss render (§76.2):

```
TRACE  GET /careers/staff-engineer          [cache: MISS -> tier 2]   412ms
├─ span  http.request                                                  412ms
│  ├─ span  route.resolve            intent=jobs.detail slug=staff-eng    3ms
│  ├─ span  cache.lookup             exact=miss semantic=miss             9ms
│  ├─ span  ground.snapshot          data@v812 sources=[jobs.md,team]    21ms
│  ├─ span  agent.generate           ── the Agent call ──              331ms
│  │  ├─ event  prompt.tokens=2,104  output.tokens=638
│  │  ├─ event  constrain.backend=xgrammar  grammar=kit@v44
│  │  ├─ event  gateway.provider=anthropic  model=claude-… (fallback=0)
│  │  └─ event  cost.usd=0.0019
│  ├─ span  project.html             plan -> inert HTML + 2 islands       38ms
│  ├─ span  eval.sample              faithfulness=0.97 a11y=pass          7ms
│  └─ span  cache.write              key=(intent,data@v812,kit@v44,seed)  3ms
attributes: ever.tier=2  ever.cache=miss  ever.cost_usd=0.0019  ever.route=/careers/[slug]
```

Because every span carries the same provenance keys (data/model/kit versions, seed, tier), a trace is also a replay recipe: pin the triple and reproduce the exact response offline.

The regular operator ritual is reading `cost-per-route` descending. A route sitting in the "$1–4 / 1 k" band of Table 7 is a signal, not a failure — it tells you the route's traffic is too long-tailed for caching to help, and the honest response (§27) may be to hand-build it rather than fight the economics (§76.3).

---

## Two eval surfaces, two gates

The single most common confusion is collapsing two unrelated checks into one "AI eval." §76.1 separates them deliberately; they have different inputs, cadences, gates, and owners:

|  | Render-quality eval (the page) | Trajectory eval (the `0` agent) |
|---|---|---|
| Question | Is what reached the browser _valid, grounded, on-brand, accessible?_ | Did the agent _behave_ — stay in budget, touch the right files, not thrash? |
| Unit under test | a projection: `(intent, data-version, kit, seed) → HTML/MD/JSON` | a CLI run: `prompt → tool-call sequence → repo diff` |
| Inputs | eval corpus in `.ever/evals/`; migration corpus (§24.2) | scripted tasks: "add a contact form", "fix the careers tone" |
| Signals | faithfulness score, golden-snapshot diff, policy/a11y pass, LLM-judge rubric | tool-call count, files touched, turns, errors, wall-clock, pass/fail |
| Where it runs | the render pipeline, in CI and on prod samples | the `@ever-zero/e2e` app, in a sandbox |
| Gates | self-improvement promotion (§14); milestone M1/M5 | CLI/console releases; milestone M2 |
| Owner | the site (corpus lives in the data repo) | the framework (corpus lives in the monorepo) |

### Render quality: layered defence

Render quality is not one score; it is a layered defence where cheapest, most deterministic checks gate hardest (§76.1):

1. **Schema + policy + a11y assertions** — deterministic and binary; a plan that violates the kit schema, fails axe, or trips a brand-policy rule never renders. Hard gate, not a score.
2. **Faithfulness** — the load-bearing quality signal, because it maps to the existential risk (a confidently-wrong claim, §27). Checked per-claim against the grounding snapshot; reported per-route so the loop can target effort.
3. **Golden snapshots** — pin `(intent, data-version, seed) → projection` and are diffed like code in review. Constrained decoding (§9) is what makes them stable enough to be meaningful. A golden diff is _informative_, not automatically blocking: the reviewer decides whether the change is an improvement or a regression.
4. **LLM-as-judge** — scores tone, completeness, and faithfulness against a rubric. Advisory only; never the sole gate on anything that ships.

### Trajectory eval: grading the agent's process

The `0` console is itself an agent. Trajectory eval scores the _process_, in a sandbox, against a per-task budget, with a pass-rate gate (§76.1). The harness runs through **vitest** (the private `e2e` package) — invoke it with `pnpm --filter e2e test` (or the `eval:gate` script), not as a CLI verb. The block below is **illustrative output**, not a runnable shell session:

```
# pnpm --filter e2e test   (illustrative output for one task)
  task:      "add a contact form to /contact, wired to the email tool"
  sandbox:   ephemeral data repo @ fixture://acme-careers
  budget:    tool_calls<=12  files_touched<=4  turns<=6  wall<=90s
  ─────────────────────────────────────────────────────────────────
  tool_calls   9 / 12    ok
  files        3 / 4     ok   (content/contact.md, ever.yml, .ever/kit/ContactForm.schema)
  turns        4 / 6     ok
  errors       0         ok
  render-eval  PASS      (the resulting /contact passes faithfulness + a11y)
  ─────────────────────────────────────────────────────────────────
  VERDICT  PASS   (corpus pass-rate now 47/50 = 94%, gate >= 90%)
```

A trajectory case _ends_ by handing its produced repo to the render-quality harness. The two surfaces meet exactly once — at the boundary where the agent's process produces an artifact — but remain separate gates with separate budgets.

---

## Operating the self-improvement loop safely

§14 introduced the loop and flagged it as the most dangerous idea in the project; §52 narrowed what it is _allowed_ to change ("it tunes its own delivery, not its own truth"); §62 supplied the mechanism (per-PR preview environments). Operating it safely is the disciplined composition of those three (§76.4).

The loop runs as a pipeline; every stage has a gate:

```
observe ──▶ review ──▶ propose ──▶ PREVIEW ──▶ GATE ──▶ promote ──▶ (rollback)
 traces     offline    a PR to     immutable    evals +   alias       one
 + evals    agent      the data    deploy at    judge +   re-point    command
            (§14)      repo        a URL        human     no rebuild
```

### The four operating rules

**Propose, never push.** The loop's only output is a _pull request against the data repo_ (§14, §62). There is no code path by which the loop mutates production directly. The PR is a diff a human or agent reads — humans read the rendered HTML in the preview; agents diff the Markdown/JSON projection of the same artifact.

**Preview is mandatory, and it is a link, not an iframe.** Each proposal renders into its own immutable preview environment at a unique URL (§62), opened as a link per the no-iframe rule (§9.4). You see the proposed site running before anything moves.

**The eval gate is the render-quality harness, not the trajectory one.** Golden-snapshot diffs are reviewed; faithfulness and policy must not regress; the LLM-judge advises. A regression _blocks the PR, not users_ (§51). This is precisely the M5 gate in §44's plan.

**Promote and rollback are alias re-points.** `0 promote` re-points the production alias at an existing rendered artifact (`ever.output/`); there is no rebuild (§62). `0 rollback` does the reverse. Because data, model, and kit are versioned as a triple (§10, §51), reverting is pinning the previous triple — content via Git, model/kit via config — with no code redeploy.

### Graduated autonomy

The loop's autonomy is graduated, not binary. §14's "ship as a reviewed-PR flow first; graduate to autonomous only where evals are trustworthy" is an operational dial per route, set by the per-route faithfulness history (§76.3):

- A route with a long, stable, high-faithfulness record can have its promotions **auto-merged** once gates pass.
- A freshly-migrated or low-confidence route stays **human-approved**.

`0 loop` (§38.2) is itself an agent run, so its tool-call budget and file-touch limits are the same ceilings that prevent runaway behaviour — a loop is bounded by an eval bar _and_ a budget.

:::warning The one thing the loop never does unreviewed
The loop tunes delivery, grows structure, and fills gaps. It **never** changes what a page asserts about the data without a human or agent acting through the console (§39) and producing a reviewable data diff. "Improves itself" means: it tunes its delivery, grows its structure, and fills its gaps — it never fabricates its truth (§52).
:::

---

## The prebake/promotion loop as live ops

§8.1 established the architecture — traffic is rolled up into `.ever/traffic/` and the prebaker bakes the head of the demand curve. Operating it is where the design's most distinctive claim becomes a concrete weekly cadence: **production traffic literally turns into a reviewable repo diff** (§76.6).

```
serve ──▶ runtime records per-route demand (count, recency, tier, cost)
      ──▶ scheduled rollup writes .ever/traffic/summary@<date>  (a Git commit)
      ──▶ next warm: prebaker reads it, bakes the hot ~50-200 routes (Tier-0)
      ──▶ cold routes fall back to on-demand, cached on first hit (Tier-1)
      ──▶ a route that went viral is promoted automatically next cycle
      ──▶ a route that went cold drops out of the baked set
```

What makes this an _operational_ asset rather than a black box is that each step is a diffable, versioned artifact (§8.1, §76.6):

**The traffic summary is a commit.** `git log .ever/traffic/` shows how demand shifted release over release. A surprising shift — a route that suddenly carries 30 % of traffic — is visible in the diff before it is a cost surprise.

**The prebake set is reproducible from the repo alone.** The prebaker reads committed traffic and committed data; it never reaches into the production database at build time (§8.1's "no build-to-database coupling"). A _bad_ prebake set is a revert of a commit — the same "revert, not outage" posture as §76.4.

**Effort tracks attention, automatically.** The ranking that decides what to prebake is the same ranking that decides what to improve first (§8.1, §76.4): the most-visited routes get the most eval budget, the tightest distilled templates, and the earliest review. The operator does not manually prioritise — traffic does it.

**It is portable across targets.** Because the signal lives in the repo, the prebake decision travels with it (§15.3, §37). The runtime's own request log is the default source; where a host exposes richer analytics (Cloudflare zone analytics, a VPS access log), Zero ingests them into the same in-repo summary — so the prebake logic is identical everywhere (§8.1).

---

## Budgets and denial-of-wallet

Denial-of-wallet — an adversary forcing repeated expensive Tier-3 synthesis — is the threat named in Appendix F. Three layers defend against it, all observable through the cost-per-route signal (§76.5):

**Per-client and per-route budget caps** bound spend before it happens. When a client or route exceeds its cap, the runtime degrades to the cheap-tier default (a Tier-0/1 cached or template response) rather than synthesising — the visitor still gets a page, the wallet stays shut. A cap hit is a traced event and an anomaly signal, not a silent failure.

**Single-flight + rate limits** collapse a stampede: concurrent identical requests share one generation, and per-client rate limits cap the arrival of _novel_ (cache-missing) intents — the only kind that can cost money. Rate limiting is a §37 cross-cutting contribution attached per route.

**The cheap-tier default is the backstop.** Zero's cache-first ordering (§25, §27) means the expensive path is the exception that must be _earned_, so a budget breach simply removes the exception. The "non-viable" bottom row of Table 7 — call the model every request — is not reachable in a correctly-budgeted deployment: the budget forecloses it.

These same caps bound `0 loop` (§38.2) and the autonomous self-improvement loop (§76.4): a loop is bounded by an eval bar _and_ a budget, so it cannot run away in either quality or cost terms.

---

## The loop signal table

§52 catalogues the five signals feeding the self-improvement loop. Signals are data in the repo; actions are bounded promotions, prebakes, and gated growth — never an unreviewed change to what the site says:

| Signal | Source | Action |
|---|---|---|
| What is visited | traffic rollup in `.ever/traffic/` (§8.1) | prebake the hot set; demote cold routes |
| What is correct | eval scores in `.ever/evals/` (§9.1) | block regressions; flag low-faithfulness routes |
| What recurs | generation traces (§15.2) | distill a Tier-2 template; promote toward Tier-0 (§8) |
| What was wanted but missing | demand ledger in `.ever/demand/` (§8.1) | synthesize a new grounded route (gated) |
| How the site is organised | link graph + IA analysis (§14) | propose IA / internal-linking restructure (gated) |

*Table 26 — The loop. From §52.*

---

## Learn more

- [Part XIII · Operating & Deciding](../design/13-operating-and-deciding.md) — §51 Operating a generated, modular site; §52 What "improves itself" means; §50 Decision guides for provider selection.
- [Part XXIII · Eval & Operations](../design/23-eval-and-operations.md) — §76.1 two eval surfaces; §76.2 observability; §76.4 operating the self-improvement loop safely; §76.5 budgets; §76.6 the prebake/promotion loop as live ops.
