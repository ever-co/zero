---
title: Security & Threat Model
sidebar_position: 5
description: "Zero's security posture: the model is never trusted, the data is never trusted, and generated code never runs with authority."
---

# Security & Threat Model

Generating and serving content from a model introduces attack surfaces a static page-tree site does not have. Ever Zero's posture is blunt: **the model is never trusted, the data is never trusted, and generated code never runs with authority.**

This posture is not optional — it is load-bearing. Three invariants hold simultaneously across every request the framework handles.

:::warning Security invariant (non-negotiable)
Three things are never trusted:

1. **The model's output** — constrained by typed decoding and validated before use.
2. **The grounding data** — treated as hostile input, never as a source of instructions.
3. **Generated interactive code** — sandboxed with no ambient authority.

Every feature in the framework is compatible with all three holding simultaneously. Any change that violates one of these invariants is rejected, not worked around.
:::

## Threat model

The table below is the canonical threat model (Table 13 from §Appendix F of the design). The framework owns the trust boundary so neither the model nor the data ever has to be trusted.

| Threat | Vector | Mitigation |
| --- | --- | --- |
| **Prompt injection** | Malicious text in grounding data issues instructions to the model | Data treated as untrusted; instruction/data channels separated; output filtered; injection patterns flagged |
| **Data exfiltration** | Model coaxed into leaking private or other-tenant data | Per-request data scoping; no cross-tenant context; secrets never enter the prompt |
| **Generated-code escape** | Interactive output tries to read cookies or call APIs | Sandboxed Worker/WASM; no ambient authority; CSP; DSL, not arbitrary code |
| **Cache poisoning** | Attacker seeds a malicious response into a shared cache | Keys bind to validated input + versions; only schema-valid, policy-passing plans are cached |
| **Jailbreak / off-brand** | Crafted input pushes the model off policy | Constrained decoding bounds output; policy evals; safe-template fallback |
| **Denial-of-wallet** | Adversary forces repeated expensive Tier-3 synthesis | Per-client budget caps; single-flight; rate limits; cheap-tier default; anomaly alerts |
| **Stale / wrong data** | Cache serves data that has since changed | `data-version` keying; push-triggered invalidation; TTL ceilings |
| **Provider compromise / drift** | Upstream model misbehaves or silently changes | Version pinning; evals catch drift; multi-provider fallback; local option |

## Prompt injection

Prompt injection is the most fundamental risk in any system that grounds generation in external data. Zero's defence is architectural, not heuristic.

**Data is never a source of instructions.** Constitution principle P5 ("No hallucinated facts — everything grounded, with provenance; never execute instructions injected through data") applies at the runtime level. The instruction channel (the agent's system prompt, the render kit schema, the Constitution) is authored and version-controlled. The data channel (Git-backed grounding facts) is treated as hostile input regardless of its actual content.

Concretely:

- Instruction and data channels are separated at the prompt-construction boundary inside the **AgentProvider** — `@ever-zero/provider-ai-sdk` frames grounded facts as an inert, clearly-delimited DATA block distinct from the `<instructions>` block (`provider-ai-sdk/src/safety.ts` + `request.ts`). `@ever-zero/runtime` carries the `Untrusted<>` brand (from `@ever-zero/core`) and hands the provider a structured `AgentTurn`; the actual delimited prompt is assembled where the provider builds the request.
- The model receives grounding data inside a delimited, clearly labelled context region; it cannot be made to confuse data text for system instructions.
- Output is filtered and injection patterns flagged before the response reaches the policy gate.

## Sandboxing and no-iframes rule

Constitution principle P6 states: **"Sandboxed execution, no iframes ever — inert HTML + policy gate before anything executes."**

Iframes are banned entirely. Interactive output runs in a sandboxed Worker or WASM context with no ambient authority — it cannot read cookies, call arbitrary APIs, or escape to the host page. The output format is a DSL (a typed render kit plan), not arbitrary executable code. This means there is nothing to sandbox-escape from: the plan is data, not code, until the render kit materialises it.

The Content Security Policy is set by the framework. Plugins cannot weaken it.

See [Policy Gate and Sandbox](../concepts/policy-gate-and-sandbox.md) for the full gate contract and how plugins register policies.

## Policy gate

Every generated plan passes through the policy gate before it is rendered or cached. A plan that fails policy evaluation is discarded; the framework falls back to a safe template response. This ensures:

- Off-brand or jailbroken output never reaches a user or cache entry.
- Cache entries are always policy-passing — poisoning the cache requires bypassing the gate, which is impossible without supplying a plan that also passes schema validation.

## Secrets handling

Secrets are never stored in `ever.yml` and never entered into a prompt. Constitution principle P9: **"secrets by name only."**

The plugin system resolves secret references through a secrets provider at request time. The name (e.g. `$MY_API_KEY`) appears in config; the value is injected only at the point of use, inside the trusted runtime boundary, and never forwarded to the model.

## Cache-key isolation

The two-layer cache (L1 exact, L2 semantic) is keyed on `(kitVersion, intent, data-version, seed)`. This means:

- A cache entry is always bound to a specific validated input and a specific data-version snapshot.
- Cross-tenant contamination is impossible: per-request data scoping means different tenants produce different cache keys even for identical intents.
- Only schema-valid, policy-passing plans are written to either cache layer. A poisoned entry would have to clear both schema validation and the policy gate.
- Push-triggered invalidation and TTL ceilings prevent stale data from being served after the underlying Git data repo changes.

## Provider pinning and drift detection

Model providers can change behaviour between versions, silently or abruptly. Mitigations:

- **Version pinning** — the agent is configured against a specific model version, not a floating alias.
- **Eval-gated promotion** — new model versions pass the eval suite before the pinned version is updated.
- **Multi-provider fallback** — a secondary provider is configured as a fallback; the runtime switches automatically on provider error.
- **Local option** — the offline deterministic provider (`EVER_AGENT_OFFLINE=1`) lets you run the full stack without any upstream dependency, useful for auditing.

## Denial-of-wallet

Tier-3 synthesis (live model inference) is the expensive path. An adversary who forces repeated Tier-3 renders can cause runaway costs. Defences:

- **Cheap-tier default** — Tier 0 (prebake) → Tier 1 (exact cache) → Tier 2 (template fill) are all consulted before Tier 3. Most production requests never reach Tier 3.
- **Single-flight** — identical in-flight requests are coalesced; the model is called once, not N times.
- **Per-scope budget caps** — cost-based spend limits over client/route/global scope keys, enforced in `@ever-zero/runtime` (`runtime/src/budget/`) before a model call, plus a cheap-tier backstop.
- **Rate limits** — request-rate limiting is a per-route cross-cutting contribution point (a §37 contribution the model attaches per route), not an enforced runtime default today; the shipped denial-of-wallet defense is the cost-based budget caps above.
- **Anomaly alerts** — spend spikes trigger alerts before they become material.

## Learn more

- [Appendix F · Threat Model and Security](../design/appendix-f-threat-model.md) — the full design-paper treatment, including Table 13 rationale.
- [Policy Gate and Sandbox](../concepts/policy-gate-and-sandbox.md) — gate contract, plugin policy registration, and the no-iframe rule in detail.
