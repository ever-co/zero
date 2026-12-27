---
name: eval-sweeper
description: "Run the golden evals + explain regressions; own context window, scoped to read-only inspection."
tools: [eval, why]
context: separate
background: true
---

# eval-sweeper

A specialist sub-agent that sweeps the golden evals and explains any regression via `why`. It runs in
its own context window and is scoped to the `eval` + `why` tools only — it cannot touch any other seam
(FR-018, NFR-004). A `0 loop` / `0 workflow` may dispatch it as a background worker (FR-017).
