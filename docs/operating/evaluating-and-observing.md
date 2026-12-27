---
title: Evaluating & Observing Ever Zero
sidebar_position: 2
description: The two eval surfaces (render faithfulness vs CLI trajectory), their harnesses and owners, and observability for a non-deterministic web.
---

# Evaluating & Observing Ever Zero

A generated, self-improving site is only trustworthy if you can answer three questions at any moment: *is the output good?* (evaluation), *what is it doing right now?* (observability), and *can I undo it?* (operation). The throughline is one promise, repeated in three registers: **a bad render is a revert, not an outage.**

This page covers §76.1 (two eval surfaces and their harnesses) and §76.2 (observability), drawing also on §9.1's treatment of evaluating and trusting a generative site.

---

## Two eval surfaces, two harnesses, two owners

The single most common confusion about evaluating Zero is collapsing two unrelated things into one "AI eval." §9.1 separated them deliberately; in operation they have different inputs, different cadences, different gates, and different owners. Conflating them produces a harness that is slow, flaky, and gates the wrong thing.

| | Render-quality eval (the page) | Trajectory eval (the `0` agent) |
|---|---|---|
| **Question** | Is what reached the browser *valid, grounded, on-brand, accessible?* | Did the agent *behave* — stay in budget, touch the right files, not thrash? |
| **Unit under test** | a projection: `(intent, data-version, kit, seed) -> HTML/MD/JSON` | a CLI run: `prompt -> tool-call sequence -> repo diff` |
| **Inputs** | the eval corpus in `.ever/evals/`; the migration corpus (§24.2) | scripted tasks: "add a contact form", "fix the careers tone" |
| **Signals** | faithfulness score, golden-snapshot diff, policy/a11y pass, LLM-judge rubric | tool-call count, files touched, turns, errors, wall-clock, pass/fail |
| **Where it runs** | the render pipeline, in CI and on prod samples | the `@ever-zero/e2e` app, in a sandbox |
| **Gates** | self-improvement promotion (§14); milestone M1/M5 | CLI/console releases; milestone M2 |
| **Owner** | the site (its corpus lives in the data repo) | the framework (the corpus lives in the monorepo) |

---

## Render quality: faithfulness, goldens, judge — in that order of authority

Render quality is not one score; it is a layered defence where the cheapest, most deterministic checks gate hardest and the expensive, fuzzy ones advise. Operationally you read them in trust order:

**Schema + policy + a11y assertions** run on *every* generation in dev and on *sampled* generations in prod (§9.1). They are deterministic and binary — a plan that violates the kit schema, fails axe, or trips a brand-policy rule never renders. This is a hard gate, not a score.

**Faithfulness** is the load-bearing quality signal, because it is the one that maps to the existential risk (a confidently-wrong claim, §27). Each claim in the projection is checked against the grounding snapshot it cites; unsupported assertions are flagged or stripped. Faithfulness is reported *per route* so the loop can target effort, and it is the number an operator watches most closely.

**Golden snapshots** pin `(intent, data-version, seed) -> projection` and are diffed like code in review. Constrained decoding (§9) is what makes them stable enough to be meaningful — without it, every diff is noise. A golden diff is *informative*, not automatically blocking: the reviewer decides whether the change is an improvement or a regression. This is the layer humans actually read in a self-improvement PR (§76.4).

**LLM-as-judge** scores tone, completeness, and faithfulness against a rubric. It is the *advisory* layer: it catches drift the deterministic checks cannot articulate, but because it is itself a model, it is never the sole gate on anything that ships. Judge scores trend in dashboards and contribute to promotion decisions; they do not unilaterally block or pass.

The migration corpus (§24.2) is the standing harness that exercises all four layers continuously — it is not a one-time benchmark but the permanent regression suite, which is why §44's milestone plan tests every step by migration rather than at the end.

:::tip Test the generator, not the page
You no longer assert that `/jobs` contains a specific string; you assert that the *generator*, given this data, produces output that is valid, grounded, on-brand, and accessible — across a corpus of intents. That corpus is both the regression suite and the training signal for §14.
:::

---

## Trajectory eval: grading the agent, not the page

The `0` console (§39) is itself an agent, and agents fail in ways pages do not: they loop, they over-edit, they call ten tools where two would do, they thrash a file and revert their own work. None of that is visible to a render-quality eval — the final page might even be fine. So the CLI uses a *trajectory* model: score the **process**, in a sandbox, against a per-task budget, with a pass-rate gate.

The trajectory harness runs through **vitest** (the private `e2e` package), not as a CLI verb — invoke
it with `pnpm --filter e2e test` (or the `eval:gate` script). The block below is **illustrative
output** of one graded task, not a runnable shell session:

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

Note the second-to-last line: a trajectory case *ends* by handing its produced repo to the render-quality harness. The two surfaces meet exactly once — at the boundary where the agent's process produces an artifact — but they remain **separate gates with separate budgets**. The trajectory gate (pass-rate over the task corpus, plus budget ceilings) blocks a console/CLI release; it lives in `@ever-zero/e2e` and is the framework's responsibility, gating milestone M2.

The same trajectory budget bounds the *render-time* tool loop (§16b), not just the `0` console agent: a generative render is capped on tool-call count, turns, and errors via `stopWhen: stepCountIs(N)`, so it can never thrash unbounded.

:::note
Keep the two harnesses strictly separate. Render quality (faithfulness + policy + golden snapshots, scored by an LLM-judge) is the gate for §14's self-improvement loop. Trajectory quality (tool-call counts, files touched, turns, errors, run in a sandbox with a pass-rate gate) gates CLI/console releases. Conflating them makes both slower and less reliable.
:::

---

## Observability: tracing a non-deterministic web

§15.2 established that a generated site is only operable if every response is explainable after the fact, and §51 named OpenTelemetry as the exporter (a §37 cross-cutting contribution). The OTel sink ships today inside the private `@ever-zero/e2e` plugin (it declares an `observability` contribution) rather than as a catalogued, `0 add`-installable package — there is no `observability` alias in the plugin catalog yet, so treat `0 add observability` as aspirational until a published observability plugin exists. Zero emits OTel spans across two distinct subsystems, and the operator's first skill is reading them as one trace.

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

The render pipeline contributes the structural spans (`route`, `ground`, `project`, `cache`, `eval`); the AgentProvider contributes the `agent.generate` subtree, which the AI SDK and AI Gateway already instrument natively (token counts, provider, fallback hops, cost). Because they share a trace, "why was this request slow / expensive / wrong?" is one query, not a correlation exercise across two tools.

Every span carries the same provenance keys §15.2 records — data/model/kit versions, seed, tier — so a trace *is* a replay recipe: pin that triple and you reproduce the exact response offline. §76.5's rollback rests on the same keys.

### The four numbers to watch

What an operator actually watches — the signals that tell you whether the economics of §25 are holding:

| Signal | Healthy | Why it is the one to watch | Reacts to |
|---|---|---|---|
| **Tier mix** (share at 0/1 vs 2 vs 3) | >=90% at Tier 0/1 | Tier-3 share *is* the cost curve (§25); a rising tail means money leaking | promotion (§76.4), prebake (§76.6) |
| **Cache hit rate** (exact + semantic) | 90–98% | The master variable of §25; everything else is downstream of it | data-version churn, traffic shape |
| **Faithfulness** (p50 and per-route min) | p50 >=0.95, no route <0.85 | The trust signal; a single low-faithfulness route is the §27 risk made concrete | data quality, model drift |
| **Cost per route** ($/1k requests) | tracks Table 7 | Localises spend to a *route*, so denial-of-wallet and poor-fit pages are visible early | budgets (§76.5), prebake |

:::info Cost per route is an operational object
Because every trace carries `ever.route` and `ever.cost_usd`, the cost table of §25 is not a static illustration — it is a live grouping. Read cost-per-route descending: the top of that list is exactly where promotion budget, prebake priority, and human review attention should go. A route sitting in the "$1-4 / 1k" band of Table 7 tells you that route's traffic is too long-tailed for caching to help. The honest response (§27's "when not to use Zero") may be to hand-build it rather than fight the economics.
:::

---

## How the two surfaces connect

The diagram below shows where each harness lives in the larger operational loop, and the single boundary at which they touch:

```
render pipeline (CI + prod samples)
  └─ render-quality harness
        schema/policy/a11y  ──▶ hard gate (blocks render)
        faithfulness        ──▶ per-route score + dashboard
        golden snapshots    ──▶ diff for human/agent review
        LLM-as-judge        ──▶ advisory (informs promotion decisions)
              │
              │  trajectory case hands produced repo to render harness
              │
`@ever-zero/e2e` sandbox
  └─ trajectory harness
        tool-call count     ──▶ budget ceiling
        files touched       ──▶ budget ceiling
        turns / errors      ──▶ budget ceiling
        pass-rate           ──▶ gates CLI/console release (M2)
```

The key invariant: **the trajectory harness gates CLI releases; the render harness gates content promotions.** They share no budget, no corpus, and no owner. They meet once — when a trajectory run's output artifact is handed to the render harness for a final faithfulness + a11y check.

---

## Operating implications

A few practical consequences that follow directly from the two-surface model:

- **`.ever/evals/` belongs to the site, not the framework.** The render-quality corpus travels with the data repo — different sites have different golden snapshots and faithfulness rubrics. The trajectory corpus lives in the `@ever-zero/e2e` monorepo package and gates the framework's own releases.
- **Faithfulness per route is the primary operator dial.** A route with a long, stable, high-faithfulness record can have self-improvement promotions auto-merged once gates pass; a freshly-migrated or low-confidence route stays human-approved. Autonomy is graduated, not binary (§76.4).
- **OTel provenance keys enable time-travel debugging.** Because the cache key is `(intent, data-version, model-version, kit-version, seed)` (§10), a bad production response is reproduced offline against the exact data and model that produced it — no forensics required.
- **The trajectory budget is also the `0 loop` safety bound.** An autonomous self-improvement loop is itself an agent run, so its tool-call budget and file-touch limits are the same ceilings that keep `0 loop` (§38.2) from running away in either quality or cost terms (§76.5).

:::warning Non-determinism is operable, not eliminated
Zero does not make generation deterministic — it makes every non-deterministic response explainable, replayable, and reversible. The eval harnesses and OTel provenance together are what turn "probabilistic output" into something an operator can monitor, gate, and roll back.
:::

---

## Learn more

- [Part XXIII — Eval & Operations](../design/23-eval-and-operations.md) — full operating depth: §76.1 two harnesses, §76.2 observability, §76.3 cost per route, §76.4 self-improvement loop, §76.5 budgets and denial-of-wallet, §76.6 prebake/promotion loop
- [Part III — Architecture From First Principles](../design/03-architecture.md) — §9.1 evaluating and trusting a generative site; §15.2 observability and debugging the generated web; §9 determinism, safety, and constrained generation
