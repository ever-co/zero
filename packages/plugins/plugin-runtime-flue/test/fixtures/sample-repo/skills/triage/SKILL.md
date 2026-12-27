---
name: triage
description: Classify an incoming support request by urgency and route it to the right queue.
---

# Triage skill

Use this skill when a user reports a problem. Classify the request:

1. **urgency** — one of `low`, `normal`, `high`, `critical`.
2. **category** — one of `billing`, `bug`, `how-to`, `account`, `other`.
3. **queue** — derive from category: billing→`finance`, bug→`eng`, else→`support`.

Return a short structured summary the agent can act on. Never invent account details; ask for
them if missing.
