---
title: Agent security & trust
sidebar_position: 57
description: "How Ever Zero keeps agent execution, generated artifacts, and runtimes safe: untrusted-by-default output, the policy gate, sandboxing, and secrets by name."
---

# Agent security & trust

Ever Zero treats everything a model produces — a render plan, a generated tool, a materialized
runtime artifact — as **untrusted until proven safe**. The same safety discipline that
governs Ever Zero's web rendering governs its agent and runtime features. This page describes the
trust model in native terms; it applies whether a request is served by the built-in runtime
or by an opt-in runtime provider.

## Trust boundaries

Ever Zero draws three boundaries, each enforced independently:

| Boundary | What crosses it | Who enforces |
|---|---|---|
| Host ↔ runtime | a grounded request in; a plan/stream out — never secrets in the prompt | the runtime-provider seam |
| App runtime ↔ sandbox | tool/shell work proxies into an isolated sandbox; no secrets enter it | the sandbox provider |
| Plan ↔ projection | the plan is `Untrusted` until the policy gate clears it | the policy gate |

## Untrusted-by-default output (Principle 6)

Every model output is branded `Untrusted` and is inert until the **policy gate** clears it:
banned-pattern analysis, allowlists, resource budgets, and SRI-pinned dependencies. Nothing
executes before the gate passes. Generated HTML runs server- or edge-side as inert markup
plus signal islands; the rare client logic runs in a CSP-locked Web Worker. **Ever Zero never
uses iframes for isolation.**

## Generated code is a build artifact, gated before use

When a selected runtime needs code, the [generation/materialization layer](./generation-and-materialization.md)
produces it from facts. Generated code is **never trusted on faith**:

- it is **eval-gated** — type-checked and validated by the target runtime's own checks
  (and a golden eval before it is committed);
- it remains `Untrusted` until it clears the policy gate;
- it is a **build artifact** (cached outside the repo; optionally committed as a clearly
  marked, reviewable artifact) — never the source of truth, and never required (the
  code-free path is the default).

This keeps Constitution **Principle 1** (facts, never code) intact while still letting a
runtime that needs code receive it on demand.

## Sandboxed execution

Tool and shell work runs in a **sandbox** behind a swappable seam. The default sandbox is an
in-process VM with no ambient credentials and a deny-by-default posture for sensitive data;
the sandbox host is an `ever.yml` choice, so a project can select a stronger isolation backend
or a runtime's own sandbox. Built-in file/shell tools execute in the trusted app runtime and
**proxy** into the sandbox — the model never sees secrets.

## Secrets by name (Principle 9)

Secrets are referenced **by name** in `ever.yml` and resolved through a secrets provider —
never stored in the data repo, never inlined into a prompt the model sees, and injected into
a runtime's environment or a connection's auth only at the boundary that needs them.

## Risk tiers & governance

A project can declare a [risk tier](./risk-tiers-and-governance.md) that raises the strictness
of the permission mode and policy gate (e.g. deny-by-default with audit and a kill switch at
the highest tier). Compliance frameworks add domain-specific controls as opt-in packages on
top of the risk-tier engine.

## Multi-tenancy

A runtime provider does not, by itself, enforce session ownership or tenant isolation — the
Ever Zero host (and, when hosted, the platform front door) authenticates the caller and maps
tenancy before a session is created, and locks sandbox egress for sensitive tenants.

## Summary

Untrusted-by-default, gate-before-execute, sandbox-with-no-secrets, secrets-by-name, and
risk-tiered governance apply uniformly across the web and agent surfaces and across every
runtime — built-in or opt-in. Safety is a property of the host, not of any individual
runtime.
