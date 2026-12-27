---
title: Glossary
sidebar_position: 9
description: Every term and definition used in the Ever Zero framework, alphabetized for quick reference.
---

# Glossary

The table below defines every term used in the Zero framework documentation and design. Definitions are drawn from Table 10 of the design document — *Working vocabulary for the Ever Zero Protocol* — and are listed alphabetically.

| Term | Meaning in Zero |
| --- | --- |
| AgentProvider | The core renderer contract: the pluggable Agent (generate / stream + structured Output / UI plan); the model is a config field, not the primitive (§34) |
| AI SDK 6 (reference adapter) | Implements AgentProvider for the hosted / gateway path; LangGraph, Mastra, LlamaIndex, vLLM/Ollama/WebLLM are alternative Agent adapters (§34) |
| Bi-modal | Serving humans (UI) and agents (Markdown / data / MCP) from one model core and one definition |
| Capability token / registry | The typed reference by which the core resolves a provider or an extension point (§31) |
| ever.yml / .ever/ | Root config (manifest: models, cache, routes, improvement) and the framework's own folder (instructions, state, generated kit, evals) |
| Component DSL | The typed, approved vocabulary the model emits into (Zod/pydantic/serde), not arbitrary code |
| Constrained decoding | Token-masking generation that guarantees schema/grammar-valid output (XGrammar/llguidance) |
| Data repo | The Git repository of the site's truth and the agent's instructions/state; its hash is the data-version |
| Demand ledger / route synthesis | The `.ever/demand/` record of unmet demand (404s, no-result searches, agent requests for absent resources, low-faithfulness renders); the prebaker bakes the demand head from it and an offline pass synthesizes new grounded routes from clustered misses (§8.1) |
| Deploy adapter | One app → many targets: Vercel, Cloudflare, Node, Docker/k8s, ever.co (§37) |
| Environments / preview | production / preview / development; every self-improvement PR gets a preview URL before promote (§62) |
| Execution placement / client tier | Where generated output runs: server/edge (default) · a Vercel-Sandbox microVM (heavy/untrusted) · a governed client tier (Web Worker → QuickJS-WASM / SES under CSP + Trusted Types) when a client runtime is present — opt-in per route, same policy gate (§9.4, §58.2) |
| GitProvider / DataSource | Pluggable Git host (GitHub/GitLab/Gitea/…) and data-source (SQL/CMS/object/search) adapters (§35) |
| Grounding | Injecting real, versioned data (context + RAG) into the model so output is true, not invented |
| GroundingProvider | The pluggable RAG contract (retrieve + optional rerank), keeping retrieval out of the Agent contract (§34) |
| Intent resolution | Mapping URL + headers + visitor + audience to a render request (replaces file-system routing) |
| Kit overrides / theme | Optional CSS / JS / design tokens in `.ever/kit/` the model renders with, for fine styling control (§58.1) |
| MCP-Apps projection | A fourth projection of the same UI plan: a self-contained `text/html;profile=mcp-app` `ui://` resource a foreign agent host sandboxes per SEP-1865; `@ever-zero/proto-mcp-apps` wires it (§9.4, §36) |
| Memory (.ever/memory/) | A per-site directory the render Agent reads/writes via the Anthropic memory-tool interface — durable render-time recall, distinct from grounding, state.json, and the journal (§16b) |
| Output mode / renderer | site (HTML) · app (islands / SPA) · mobile — a renderer plugin lowers the UI plan to the target (§61) |
| Plugin / extension | A package that adds capability via the kernel — either a provider or a contribution (§31) |
| Projection | Cheap, deterministic rendering of a plan to HTML / Markdown / JSON / MCP per audience |
| Promotion | Automatic movement of hot generations to cheaper tiers as traffic teaches the framework |
| Protocol extension | An optional surface generated from the data schema — REST, GraphQL, tRPC, MCP, MCP-Apps (§36) |
| Provider vs contribution | Provider = one wins by config (Git host, model, deploy); contribution = many accumulate (protocols, middleware) (§32) |
| Render kit | The swappable component vocabulary + projection — the design system — the model renders into (§9.2, §45) |
| Render tiers | Tier 0 prebaked · Tier 1 cached · Tier 2 template-fill · Tier 3 synthesis (≈ SSG/ISR/SSR/+) |
| Render-time tool loop | The budgeted AI-SDK ToolLoopAgent loop (stopWhen + prepareStep) the Agent runs during a render to call tools/skills/memory, capped by the trajectory budget and the policy gate (§16b, §9.1) |
| Self-improvement loop | Observe→review→propose→gate→commit cycle that improves generation over time, state in the repo |
| Skill (SKILL.md) | An open Agent-Skills recipe (SKILL.md) the render Agent loads by progressive disclosure (§16b); integration plugins (auth, analytics) also wrap one to wire a capability at build (§63) |
| Standard Schema | The shared schema interface (Zod/Valibot/…) feeding validation, REST, GraphQL, and MCP alike (§36) |
| Teaching command | A CLI / console verb that coaches the model (fact, correct, prefer, always, learn, goal) — the model edits the repo, not you (§38.1) |
| Two-layer cache | L1 exact-match + L2 semantic (vector) cache keyed on intent + data/model/kit versions |
| UI plan (IR) | The framework-agnostic typed component tree the Agent emits — the json-render JSON IR; A2UI is supported only at the agent-interop boundary (§36). Renderers lower the IR per output mode (§58, §61) |
| Visitor class / cohort | A coarse, privacy-preserving bucket — locale, role, device, referrer cohort — that keys personalization and the cache; a login can set it from thin OAuth claims, never per-individual targeting (§10, §56) |
| Workflow / loop | A defined multi-step routine (workflow) or an autonomous goal-seeking run (loop), bounded by evals + budget (§38.2) |
| 0 CLI / agentic console | The framework binary: conventional verbs plus a chat that teaches the site (Part IX) |

:::note
Section references (e.g. §34, §36) point to the numbered sections of the [Design docs](../design/index.md). Consult that section for authoritative detail.
:::

## Learn more

- [Appendix A — Glossary (design document)](../design/appendix-a-glossary.md) — the source table, *Table 10: Working vocabulary for the Ever Zero Protocol*, with original formatting and context.
