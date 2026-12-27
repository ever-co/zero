---
title: Appendix H · A Working Console Session
sidebar_position: 47
description: "What the agentic console (§39) actually feels like, annotated — from an empty repo to a deployed, agent-ready site, entirely by conversation. Output is ins"
format: md
---

# Appendix H. A working console session

What the agentic console (§39) actually feels like, annotated — from an empty repo to a deployed, agent-ready site, entirely by conversation. Output is instant; only the human's lines are typed.

```
~/acme $ 0
  Ever Zero - teach me about your site.            preview > http://localhost:3000

> a careers site for a robotics startup - jobs board, about, contact. warm, plain tone.
  + wrote content/home.md, content/about.md, content/contact.md
  + wrote .ever/instructions.md  (tone: warm, plain)
  + rendered / · /about · /contact            preview updated

> pull the open roles from our Postgres (DATABASE_URL) and list them on /jobs
  ? needs a data source - add Postgres? (y) y
  + 0 add postgres · wrote .ever/skills/query-postgres.md
  + rendered /jobs from 6 rows                preview updated

> expose the same jobs to agents
  + 0 add mcp · /mcp serves resources: job, page · tool: search_jobs

> /deploy --prod
  + build · 184 routes prebaked (90% of traffic) · deploy -> https://acme.sites.example

  acme · model anthropic>openai · accept-edits · main · $0.02 · live > acme.sites.example
```
*Listing 20 — one session: scaffold-free authoring, a data source added mid-flow, an agent surface, and a production deploy. Every change was a diff to the data repo.*

- **Teaching writes data + guidance** — content files and `.ever/instructions.md`, not code (§24.4, §45).
- **Capabilities are added in-flow** — `0 add postgres` / `0 add mcp` install providers and contributions, and the console wires them (§40, §47).
- **The footer is the dashboard** — model + fallback, permission mode, branch, spend, and the live URL (§39).
- **Humans and agents, one definition** — the same jobs data renders `/jobs` for people and MCP resources for agents (§3, §36).

