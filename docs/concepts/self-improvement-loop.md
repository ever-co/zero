---
title: The Self-Improvement Loop
sidebar_position: 10
description: "The agent periodically reviews its own output and improves how it generates, committing eval-gated, reversible changes back to the repo so improvements compound over time."
---

# The Self-Improvement Loop

The most distinctive — and most dangerous — idea in Ever Zero: the site improves itself. Even when the underlying data is unchanged, the agent periodically reviews what it produced and improves *how* it generates, and those improvements persist in the repo so they compound across deploys.

This is "a self-improvement agent that runs this whole thing" (§14): it gets access to the data, reviews what it produced, considers what modern improvements exist, and updates generation — without a human touching code. The agent's evolving instructions and state live in `.ever/` inside the data repo, so the improvement is durable and portable to any runtime.

:::note
The self-improvement loop covers *how the site generates and how it is shaped*. It is distinct from demand-driven route growth, which grows the site's route set from unmet demand. See [Demand and Self-Building](./demand-and-self-building.md) for that mechanism; this page covers what the loop does once routes exist.
:::

## The loop, step by step

The loop runs offline — never on the hot request path — and follows a fixed five-stage cycle (§14):

> **Figure 7 — The self-improvement loop:**
>
> - **Observe** — Engagement, errors, latency, eval scores, user signals -> telemetry.
> - **Review** — An offline agent compares outputs to goals and current best practice.
> - **Propose** — Edits across route set, IA, pages, islands, content & rendering — or the model.
> - **Gate** — Golden-snapshot evals + A/B; reject regressions; safety invariants hold.
> - **Commit** — Versioned write to the repo; reversible; optional human approval.

Every change is eval-gated, versioned, and reversible. Improvement never overrides determinism or safety.

## What the loop may propose

"Improves itself" is broader than tuning a prompt. Reading all data, demand, traffic, and evals together, the loop proposes changes across the dimensions that actually shape a site (§14):

| Dimension | What the loop may propose |
|---|---|
| **Route set / URL structure** | Add demand-synthesised routes for what users tried to reach; retire dead ones |
| **Information architecture & internal linking** | Re-derive the site's semantic structure as a knowledge graph; surface orphan pages and contextual gaps |
| **Page composition** | Which sections a page carries and in what order |
| **Island / component selection & promotion** | Which interactive islands a route uses; when a recurring shape is promoted into the kit (§9.2) |
| **Content** | Fill gaps surfaced by unmet demand; flag stale or low-faithfulness claims for human review |
| **Rendering & performance** | Tier assignment, the prebake set, and cache policy |

## What the loop never does unreviewed

The loop may propose changes to the site's **shape** — routes, IA, layout, island choice, rendering — because each is eval-gated, preview-rendered, versioned, and reversible. It never changes **what a page asserts about the data** without human review; that path always produces a reviewable data diff (§52).

"Improves itself" means: **it tunes its delivery, grows its structure, and fills its gaps — it never fabricates its truth.**

## The signal table (§52)

The loop is not magic; it is a set of measured signals feeding gated actions, all over data and config the modular layers already expose.

| Signal | Source | Action |
|---|---|---|
| What is visited | traffic rollup in `.ever/traffic/` (§8.1) | prebake the hot set; demote cold routes |
| What is correct | eval scores in `.ever/evals/` (§9.1) | block regressions; flag low-faithfulness routes |
| What recurs | generation traces (§15.2) | distill a Tier-2 template; promote toward Tier-0 (§8) |
| What was wanted but missing | demand ledger in `.ever/demand/` (§8.1) | synthesize a new grounded route (gated) |
| How the site is organized | link graph + IA analysis (§14) | propose IA / internal-linking restructure (gated) |

*Table 26 — Signals are data in the repo; actions are bounded promotions, prebakes, and gated growth of the site's shape — never an unreviewed change to what the site says.*

## Eval-gated commits (P10)

Constitution principle P10 states: **self-improvement lands as reviewable, reversible Git commits**. In practice this means:

- Proposed changes are preview-rendered and scored by the same golden-snapshot / LLM-as-judge harness that gates releases (§9.1).
- A regression in faithfulness, accessibility, or brand policy blocks the commit; it does not reach the repo.
- Every improvement is a diff in `.ever/` — `instructions.md`, `state.json`, `kit/`, `evals/`, or the route manifest. The diff is reviewable and instantly revertable with `git revert`.
- Human approval is optional per policy; the framework defaults to a reviewed pull-request flow and graduates to autonomous only where evals are trustworthy (§14).

:::warning
Auto-modifying a production site is hazardous. The loop must be opt-in, eval-gated, fully versioned for instant rollback, and forbidden from touching the safety/determinism layer. Ship it as a reviewed pull-request flow first; graduate to autonomous only where evals are trustworthy.
:::

## The promotion loop is part of self-improvement

The tier-promotion path is the fastest, lowest-risk sub-loop (§8):

```
[ Tier 3 (synthesize) ] → [ Tier 1 (cache) ] → [ Tier 2 (distill template) ] → [ Tier 0 (prebake) ]
```

When the agent observes the same *shape* of request recurring in generation traces, it distills a reusable Tier-2 template from those generations. Truly stable, high-traffic routes are prebaked at the next warm (Tier 0). Cost and latency therefore *decay over time* as the site is used — the opposite of a system that calls a model on every hit.

This sub-loop is the one most likely to run fully autonomously because its output is purely operational: it makes existing responses cheaper and faster without changing what they say.

## Page composition and instructions

The agent's standing instructions live in `.ever/instructions.md` and `state.json` — versioned alongside the data they govern. When the loop proposes an improvement to page composition (section order, island selection, rendering tier) it writes back to these files, so the next render picks up the change without a code deploy.

The improvement is therefore **portable**: any runtime that checks out the repo inherits the full learning history. Self-improvement is a property of the repo, not a property of one running instance.

## Bootstrapping: the loop's first turn

The same loop runs at genesis (§14). From minimal initial data — a handful of content files, brand tokens, one or two intents — an offline pass derives a *seed IA*: the small set of routes the data obviously implies (a directory index, a few entity pages), committed to `.ever/` as a route manifest.

"Start from almost nothing" is not a separate bootstrap step; it is the first turn of this loop, before any traffic exists. From there the loop's job widens to cover everything in the signal table above.

:::info
**The arc in one line:** seed IA → demand-synthesised routes → continuous re-research.

Shape grows under a gate; truth changes only under review.
:::

## What lives in `.ever/`

Every artifact the loop writes back is committed under `.ever/` — the framework's folder inside the data repo (§13.1):

```
.ever/
  instructions.md    # the agent's standing instructions (loop rewrites to improve page composition)
  state.json         # learned preferences, A/B outcomes
  kit/               # the component kit the loop grows via promotion (§9.2)
  journal/           # replayable history of teaching prompts (§38.1)
  evals/             # golden snapshots + rubrics — the gate the loop must clear
  traffic/           # per-route traffic rollup — the loop's primary signal
  demand/            # unmet-demand ledger — feeds route synthesis (§8.1)
```

All of these are diffable, reviewable, and revertable as ordinary Git history. Traffic stops being ephemeral telemetry trapped in a vendor dashboard and becomes a first-class, auditable input to the next build.

## Bounded autonomy: shape vs. truth

The loop widens the scope of what it may propose without loosening the safety stance — it sharpens exactly where the line sits:

- **Shape** (routes, IA, layout, island choice, rendering) — the loop may propose and, with passing evals, commit. Each change is preview-rendered and gated.
- **Truth** (what a page asserts about the data) — always a human or agent acting through the console (§39), a reviewable data diff. Never the loop acting alone.

This is the `§52` invariant: the loop "tunes its delivery, grows its structure, and fills its gaps — never fabricates its truth."

## Learn more

- [Part III · Architecture From First Principles](../design/03-architecture.md) — §8 (promotion loop), §9.1 (eval harness), §13.1 (`.ever/` folder), §14 (the full self-improvement loop specification)
- [Part XIII · Operating & Deciding](../design/13-operating-and-deciding.md) — §52 (what "improves itself" means, concretely; the signal table)
- [Demand and Self-Building](./demand-and-self-building.md) — how the demand ledger grows the site's route set from unmet demand (the loop's growth arm, not covered on this page)
