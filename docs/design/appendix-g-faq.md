---
title: Appendix G · FAQ
sidebar_position: 46
description: "Common technical questions about generated responses, latency, cost, safety and providers."
format: md
---

# Appendix G. FAQ

Common technical questions.


### "Isn't this just SSR with extra steps?"

No. SSR fills a hand-written template with data; Ever Zero *generates* the template-equivalent from data and intent, then caches it. The difference is who writes the response — a developer ahead of time, or the model at request time. Where SSR suffices, use it; Zero is for responses no one pre-wrote.


### "What happens when the model is wrong?"

Grounding + faithfulness checks strip unsupported claims; constrained decoding prevents structurally invalid output; validation falls back to a safe template; every response is traced for audit. The residual risk is *subtle* wrongness inside valid structure — reduced by evals and human review on high-stakes routes, never fully eliminated.


### "What if the generated code doesn't compile?"

Zero re-prompts the model with the exact compiler/validator error and regenerates within the per-request budget; on exhaustion it falls back to the constrained DSL / a Tier-2 template rather than shipping broken code (the self-healing loop, §9.3).


### "Won't latency kill it?"

Only if you generate on the hot path. With cache-first ordering, >90% of requests never call a large model and return at edge speed; the rest stream with low TTFB. The architecture exists precisely so the average request looks like a cached SSR response (§25).


### "Isn't it impossibly expensive?"

At high cache hit-rates, per-request cost approaches CDN economics; at low hit-rates it does not — and Zero's budget tooling tells you so before you ship. It is the right tool for dynamic, personalized, and agentic surfaces, not for everything (§27).


### "How is this different from an MCP server that returns UI?"

MCP Apps return interactive UI for an *agent host* to render inside a conversation. Zero is the whole site/app runtime serving humans *and* agents over the open web, with routing, caching, tiers, grounding, and self-improvement. MCP is one *projection target* Zero supports — not the framework — and Zero now *emits* MCP Apps as one of its agent projections (§36), generated from the same grounded plan.


### "Can the model do more than emit text while rendering?"

Yes, optionally and gated: at render time the Agent can load Skills (portable SKILL.md know-how), read/write Memory, and run a budgeted tool loop to fetch data or invoke actions — each behind the policy gate and capped by the trajectory budget, so a render never thrashes (§16b).


### "Why TypeScript first?"

TypeScript already hosts the model, the web, the CLI (Ink), the AI SDK, and every protocol and deploy adapter (§43). The spec (Appendix E) plus a conformance suite is what lets Python (data / ML-native) and Rust (performance host) follow *later* without diverging (§18–§20, §44). The Rust runtime is in the works and [coming soon](../architecture/three-runtimes.md).


### "Doesn't a plugin for everything make it slow or fragile?"

The core is small and the kernel resolves providers once at startup, not per request (§31); on the hot path there is no plugin indirection, only the cache (§10). Fragility is bounded by isolation — a failing plugin is attributed and degrades its capability without crashing the renderer (§33).


### "How do I trust a third-party extension?"

The same way Zero trusts the model and the data: not by default. A plugin declares the capabilities and resources it needs (network, secrets, filesystem) and the kernel grants only those; secrets are by reference, never inline; and anything it renders or runs passes the same constrained-decoding, validation, and sandbox guarantees as model output (§33, Appendix F).


### "What if I don't use GitHub?"

Then you set `git: gitlab` — or gitea, bitbucket, azure, or a plain SSH remote — and nothing else changes: the Git host is a provider with a capability-flagged interface, and a raw remote is the universal floor (§35). The same holds for the model vendor, the deploy target, and the data source — none is assumed (Parts VII–VIII).

