---
title: Part XXIII · Eval & Operations
sidebar_position: 32
description: "A generated, self-improving site is only trustworthy if you can answer three questions at any moment: is the output good? (evaluation), what is it doing ri"
format: md
---

# Part XXIII · Eval & Operations

## 76. Evaluating, observing & operating Zero

A generated, self-improving site is only trustworthy if you can answer three questions at any moment: *is the output good?* (evaluation), *what is it doing right now?* (observability), and *can I undo it?* (operation). §9.1 named the two eval surfaces and §51-§52 sketched the operational invariants; this part takes them to operating depth. The throughline is one promise, repeated in three registers: **a bad render is a revert, not an outage.** Everything below exists to make that sentence literally true.


### 76.1 Two eval surfaces, two harnesses, two owners

The single most common confusion about evaluating Zero is collapsing two unrelated things into one "AI eval." §9.1 separated them deliberately; in operation they have different inputs, different cadences, different gates, and different owners. Conflating them produces a harness that is slow, flaky, and gates the wrong thing.

|  | Render-quality eval (the page) | Trajectory eval (the `0` agent) |
| --- | --- | --- |
| Question | Is what reached the browser *valid, grounded, on-brand, accessible?* | Did the agent *behave* — stay in budget, touch the right files, not thrash? |
| Unit under test | a projection: (intent, data-version, kit, seed) -> HTML/MD/JSON | a CLI run: prompt -> tool-call sequence -> repo diff |
| Inputs | the eval corpus in `.ever/evals/`; the migration corpus (§24.2) | scripted tasks: "add a contact form", "fix the careers tone" |
| Signals | faithfulness score, golden-snapshot diff, policy/a11y pass, LLM-judge rubric | tool-call count, files touched, turns, errors, wall-clock, pass/fail |
| Where it runs | the render pipeline, in CI and on prod samples | the `@ever-zero/e2e` app, in a sandbox |
| Gates | self-improvement promotion (§14); milestone M1/M5 | CLI/console releases; milestone M2 |
| Owner | the site (its corpus lives in the data repo) | the framework (the corpus lives in the monorepo) |


#### Render quality: faithfulness, goldens, judge — in that order of authority

Render quality is not one score; it is a layered defence where the cheapest, most deterministic checks gate hardest and the expensive, fuzzy ones advise. Operationally you read them in trust order:

- **Schema + policy + a11y assertions** run on *every* generation in dev and on *sampled* generations in prod (§9.1). They are deterministic and binary — a plan that violates the kit schema, fails axe, or trips a brand-policy rule never renders. This is a hard gate, not a score.
- **Faithfulness** is the load-bearing quality signal, because it is the one that maps to the existential risk (a confidently-wrong claim, §27). Each claim in the projection is checked against the grounding snapshot it cites; unsupported assertions are flagged or stripped. Faithfulness is reported *per route* so the loop can target effort (§76.4), and it is the number an operator watches most closely (§76.3).
- **Golden snapshots** pin (intent, data-version, seed) -> projection and are diffed like code in review. Constrained decoding (§9) is what makes them stable enough to be meaningful — without it, every diff is noise. A golden diff is *informative*, not automatically blocking: the reviewer decides whether the change is an improvement or a regression. This is the layer humans actually read in a self-improvement PR (§76.4).
- **LLM-as-judge** scores tone, completeness, and faithfulness against a rubric. It is the *advisory* layer: it catches drift the deterministic checks cannot articulate, but because it is itself a model, it is never the sole gate on anything that ships. Judge scores trend in dashboards and contribute to promotion decisions; they do not unilaterally block or pass.

The migration corpus (§24.2) is the standing harness that exercises all four layers continuously — it is not a one-time benchmark but the permanent regression suite, which is why §44's milestone plan tests every step by migration rather than at the end.


#### Trajectory eval: grading the agent, not the page

The `0` console (§39) is itself an agent, and agents fail in ways pages do not: they loop, they over-edit, they call ten tools where two would do, they thrash a file and revert their own work. None of that is visible to a render-quality eval — the final page might even be fine. So the CLI uses a *trajectory* model: score the **process**, in a sandbox, against a per-task budget, with a pass-rate gate.

```
$ ever e2e run tasks/add-contact-form.yaml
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

Note the last-but-one line: a trajectory case *ends* by handing its produced repo to the render-quality harness. The two surfaces meet exactly once — at the boundary where the agent's process produces an artifact — but they remain separate gates with separate budgets. The trajectory gate (pass-rate over the task corpus, plus budget ceilings) blocks a console/CLI release; it lives in `@ever-zero/e2e` and is the framework's responsibility, gating milestone M2. It is a pattern Zero *learns from*, not the render harness wearing a different hat.


### 76.2 Observability: tracing a non-deterministic web

§15.2 established that a generated site is only operable if every response is explainable after the fact, and §51 named OpenTelemetry as the exporter (a §37 contribution, `0 add` observability). Here is what that actually looks like as a running concern. Zero emits OTel spans across two distinct subsystems, and the operator's first skill is reading them as one trace.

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

The render pipeline contributes the structural spans (route, ground, project, cache, eval); the AgentProvider contributes the `agent.generate` subtree, which the AI SDK and AI Gateway already instrument natively (token counts, provider, fallback hops, cost). Because they share a trace, "why was this request slow / expensive / wrong?" is one query, not a correlation exercise across two tools. Every span carries the same provenance keys §15.2 records — data/model/kit versions, seed, tier — so a trace *is* a replay recipe: pin that triple and you reproduce the exact response offline (§76.5's rollback rests on the same keys).

What an operator actually watches — the four numbers that tell you whether the economics of §25 are holding:

| Signal | Healthy | Why it is the one to watch | Reacts to |
| --- | --- | --- | --- |
| Tier mix (share at 0/1 vs 2 vs 3) | >=90% at Tier 0/1 | Tier-3 share *is* the cost curve (§25); a rising tail means money leaking | promotion (§76.4), prebake (§76.6) |
| Cache hit rate (exact + semantic) | 90-98% | The master variable of §25; everything else is downstream of it | data-version churn, traffic shape |
| Faithfulness (p50 and per-route min) | p50 >=0.95, no route <0.85 | The trust signal; a single low-faithfulness route is the §27 risk made concrete | data quality, model drift |
| Cost per route ($/1k requests) | tracks Table 7 | Localises spend to a *route*, so denial-of-wallet and poor-fit pages are visible early | budgets (§76.5), prebake |


### 76.3 The cost per route, made an operational object

§25 argued that cache hit-rate is the master variable; observability is what turns that argument into a dial you can turn. Because every trace carries `ever.route` and `ever.cost_usd`, the cost table of §25 is not a static illustration — it is a live grouping. The operator's regular ritual is reading cost-per-route descending: the top of that list is exactly where promotion budget, prebake priority, and human review attention should go (§76.4 makes effort track attention). A route sitting in the "$1-4 / 1k" band of Table 7 is a signal, not a failure — it tells you that route's traffic is too long-tailed for caching to help, and the honest response (§27's "when not to use Zero") may be to hand-build it rather than fight the economics.


### 76.4 Operating the self-improvement loop safely

§14 introduced the loop and flagged it as the most dangerous idea in the project; §52 narrowed what it is *allowed* to change ("it tunes its own delivery, not its own truth"); §62 supplied the mechanism (per-PR preview environments). Operating it safely is the disciplined composition of those three. The loop runs as a pipeline, and every stage has a gate:

```
observe ──▶ review ──▶ propose ──▶ PREVIEW ──▶ GATE ──▶ promote ──▶ (rollback)
 traces     offline    a PR to     immutable    evals +   alias       one
 + evals    agent      the data    deploy at    judge +   re-point    command
            (§14)      repo        a URL        human     no rebuild
```

- **Propose, never push.** The loop's only output is a *pull request against the data repo* (§14, §62). Operationally this is the whole safety story: there is no code path by which the loop mutates production directly. The PR is a diff a human or agent reads — humans read the rendered HTML in the preview, agents diff the Markdown/JSON projection of the same artifact (§62).
- **Preview is mandatory, and it is a link, not an iframe.** Each proposal renders into its own immutable preview environment at a unique URL (§62), opened as a link per the no-iframe rule (§9.4). You see the proposed site running before anything moves.
- **The eval gate is the render-quality harness (§76.1), not the trajectory one.** Golden-snapshot diffs are reviewed; faithfulness and policy must not regress; the LLM-judge advises. A regression *blocks the PR, not users* (§51). This is precisely the M5 gate in §44's plan.
- **Promote and rollback are alias re-points.** `0 promote` re-points the production alias at an existing rendered artifact (`ever.output/`); there is no rebuild (§62). `0 rollback` does the reverse. Because data, model, and kit are versioned as a triple (§10, §51), reverting is pinning the previous triple — content via Git, model/kit via config — with no code redeploy.

The loop's autonomy is graduated, not binary. §14's "ship as a reviewed-PR flow first; graduate to autonomous only where evals are trustworthy" is an operational dial per route, set by the per-route faithfulness history of §76.3: a route with a long, stable, high-faithfulness record can have its promotions auto-merged once gates pass; a freshly-migrated or low-confidence route stays human-approved. The trajectory eval (§76.1) matters here too — an autonomous loop is itself an agent run, so its tool-call budget and file-touch limits are the same ceilings that keep `0 loop` (§38.2) from running away.


### 76.5 Budgets and denial-of-wallet, as a running concern

The threat model (Appendix F) names denial-of-wallet — an adversary forcing repeated expensive Tier-3 synthesis — and §51 listed budgets as the defence. Operating that defence means three layers working together, all observable through the cost-per-route signal of §76.3:

- **Per-client and per-route budget caps** bound spend before it happens. When a client or route exceeds its cap, the runtime degrades to the cheap-tier default (a Tier-0/1 cached or template response) rather than synthesising — the visitor still gets a page, the wallet stays shut. A cap hit is a traced event and an anomaly signal, not a silent failure.
- **Single-flight + rate limits** collapse a stampede: concurrent identical requests share one generation, and per-client rate limits cap the arrival of *novel* (cache-missing) intents — the only kind that can cost money. Rate limiting is itself a §37 cross-cutting contribution the model attaches per route.
- **The cheap-tier default is the backstop.** Zero's cache-first ordering (§25, §27) means the *expensive* path is the exception that must be earned, so a budget breach simply removes the exception. This is why §25's "non-viable" bottom row — call the model every request — is not even reachable in a correctly-budgeted deployment: the budget forecloses it.

These same caps are what make `0 loop` (§38.2) and the autonomous self-improvement loop (§76.4) safe to leave running: a loop is bounded by an eval bar *and* a budget, so it "cannot run away" (§38.2) in either quality or cost terms.


### 76.6 The prebake/promotion loop as live ops: traffic becomes a repo diff

§8.1 established the architecture — traffic is rolled up into `.ever/traffic/` and the prebaker bakes the head of the demand curve. §52's Table 26 named the loop's signals. Operating it is where the design's most distinctive claim becomes a concrete weekly cadence: **production traffic literally turns into a reviewable repo diff.**

```
serve ──▶ runtime records per-route demand (count, recency, tier, cost)
      ──▶ scheduled rollup writes .ever/traffic/summary@<date>  (a Git commit)
      ──▶ next warm: prebaker reads it, bakes the hot ~50-200 routes (Tier-0)
      ──▶ cold routes fall back to on-demand, cached on first hit (Tier-1)
      ──▶ a route that went viral is promoted automatically next cycle
      ──▶ a route that went cold drops out of the baked set
```

What makes this an *operational* asset rather than a black box is that each step is a diffable, versioned artifact (§8.1):

- **The traffic summary is a commit.** You can read `git log .ever/traffic/` and see how demand shifted release over release. A surprising shift — a route that suddenly carries 30% of traffic — is visible in the diff before it is a cost surprise in §76.3.
- **The prebake set is reproducible from the repo alone.** The prebaker reads committed traffic and committed data; it never reaches into the production database at build time (§8.1's "no build-to-database coupling"). So a prebake is reproducible offline, and a *bad* prebake set is a revert of a commit — the same "revert, not outage" posture as §76.4.
- **Effort tracks attention, automatically.** The ranking that decides *what to prebake* is the same ranking that decides *what to improve first* (§8.1, §76.4): the most-visited routes get the most eval budget, the tightest distilled templates, and the earliest review. The operator does not manually prioritise — traffic does it.
- **It is portable across targets.** Because the signal lives in the repo, the prebake decision travels with it (§15.3, §37). The runtime's own request log is the default source; where a host exposes richer analytics (Cloudflare zone analytics at deploy, a VPS's access logs) Zero ingests them into the *same* in-repo summary, so the prebake logic is identical everywhere (§8.1).

The result is a single operational loop that closes the whole part: traffic and evals are *observed* (§76.2–§76.3), the loops *propose* delivery and quality improvements as PRs (§76.4, §76.6), budgets keep proposals and live traffic *bounded* (§76.5), and the two eval harnesses *gate* what ships (§76.1) — with rollback always one alias re-point away. Non-determinism is operable because every response is explainable, replayable, and reversible; modularity is operable because every plugin is isolated and versioned (§51). Operations is where both promises are kept.

