---
title: Appendix I · ever.yml Field Reference
sidebar_position: 48
description: "The top-level keys, what they select, and where each is explained. Every key is either a provider choice (one wins) or a list of contributions (all apply)"
format: md
---

# Appendix I. ever.yml field reference

The top-level keys, what they select, and where each is explained. Every key is either a provider choice (one wins) or a list of contributions (all apply) — the §32 distinction, made concrete.

| Key | Selects | Shape · § |
| --- | --- | --- |
| site | name, locales, base metadata | value · §46 |
| git | the Git host provider | provider · §35 |
| model | model provider + route/fallback + structured mode | provider · §34 |
| grounding | retriever / RAG source | provider · §34 |
| data | data sources (sql / cms / object / search) | providers · §35 |
| extensions | enabled protocol & cross-cutting contributions | contributions · §36–§37 |
| deploy | the delivery target | provider · §37 |
| auth | the auth provider + RBAC policy | provider · §37 |
| kit | the render kit / design system | provider · §9.2, §45 |
| secrets | named references to env / secret manager | value · §33 |
| render | tier policy + budgets + cache TTLs | value · §8, §25 |
| output | render output mode (site / app / mobile) | value · §61 |
| evals | quality gates + thresholds | value · §9.1 |
| improve | self-improvement policy (mode, eval bar) | value · §14, §29 |

*Table 27 — Every top-level key. Provider keys take one id; the extensions key takes a list. The model can edit any of them as a reviewed diff (§46).*

