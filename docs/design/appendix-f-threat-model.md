---
title: Appendix F · Threat Model and Security
sidebar_position: 45
description: "Generating and serving content from a model introduces attack surfaces a page-tree site does not have. Zero's posture is blunt: the model is never trusted,"
format: md
---

# Appendix F. Threat model and security

Generating and serving content from a model introduces attack surfaces a page-tree site does not have. Ever Zero's posture is blunt: the model is never trusted, the data is never trusted, and generated code never runs with authority.

| Threat | Vector | Mitigation |
| --- | --- | --- |
| Prompt injection | Malicious text in grounding data issues instructions to the model | Data treated as untrusted; instruction/data channels separated; output filtered; injection patterns flagged |
| Data exfiltration | Model coaxed into leaking private / other-tenant data | Per-request data scoping; no cross-tenant context; secrets never enter the prompt |
| Generated-code escape | Interactive output tries to read cookies or call APIs | Sandboxed Worker/WASM; no ambient authority; CSP; DSL, not arbitrary code |
| Cache poisoning | Attacker seeds a malicious response into a shared cache | Keys bind to validated input + versions; only schema-valid, policy-passing plans cached |
| Jailbreak / off-brand | Crafted input pushes the model off policy | Constrained decoding bounds output; policy evals; safe-template fallback |
| Denial-of-wallet | Adversary forces repeated expensive Tier-3 synthesis | Per-client budget caps; single-flight; rate limits; cheap-tier default; anomaly alerts |
| Stale / wrong data | Cache serves data that has since changed | data-version keying; push-triggered invalidation; TTL ceilings |
| Provider compromise / drift | Upstream model misbehaves or silently changes | Version pinning; evals catch drift; multi-provider fallback; local option |

*Table 13 — Threat model. The framework owns the trust boundary so neither the model nor the data ever has to be trusted.*

> **[KEY] Security invariant**
> 
> Three things are never trusted: the model's output (constrained + validated), the grounding data (treated as hostile input), and generated interactive code (sandboxed, no authority). Every feature in this document is compatible with all three holding simultaneously.

