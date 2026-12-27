# Workspace guidance

This `.ever/` folder holds the dashboard's own committed guidance + state (data, never code).
It is reviewable and travels with the workspace repo so a teammate clone renders the same dashboard.

- Keep registry files (`ever.yml`, `team.yml`, `projects/*.yml`) declarative — no secrets, no content.
- Each project's content lives in its OWN data repo (project ↔ repo), never here.
