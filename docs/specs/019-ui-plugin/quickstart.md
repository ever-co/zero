# Quickstart — @ever-zero/plugin-ui dashboard plugin (0 ui)

**Feature**: `019-ui-plugin` · **Plan**: ./plan.md · **Spec**: ./spec.md

How a developer exercises and verifies the dashboard once it is built. Every step maps to an
acceptance scenario in the spec and a requirement that traces to the design doc (§67, §71.5,
§72.8, §68/§71.6, §69, CLI).

> Prereq: a local Ever Zero install (the `0` binary) and a local clone of an `ever-workspace` repo
> you own. The repo for these steps is the sample at
> `packages/plugins/ui/fixtures/ever-workspace/`.

---

## 0. Install the plugin at runtime (FR-001 · scenario 1)

```bash
0 add ui
#  + installed @ever-zero/plugin-ui
```

**Verify:** before `0 add ui`, `0 ui` is not a known command; after it, `0 ui` is available —
and **nothing in the core build wiring changed** (it installed like any plugin). As shipped, the
plugin contributes the `0 ui` verb to the kernel's `CommandPoint` via `definePlugin()` in
`src/plugin.ts` (root `ever.plugin.ts` re-exports it); it `provides` no provider and depends on
`AuthProviderRef`. Then:

```bash
0 remove ui          # later: confirm the dashboard + `0 ui` disappear and the rest of Ever Zero
                     # keeps working unchanged (FR-016 · scenario 10). Re-add for the rest.
```

---

## 1. Open the dashboard over a local workspace (FR-002 · scenario 2)

```bash
0 ui ./fixtures/ever-workspace      # also: `0 ui` and `0 ui .` from inside the repo
#  ▲ dashboard → http://127.0.0.1:7017/?t=<session-token>   (loopback + per-session token)
#  Dashboard serving at http://127.0.0.1:7017/?t=…
```

A browser opens to a control surface. **Verify you see:** a list of the team's
projects, a **"New project"** action, and **team settings** (FR-006).

> **As shipped (NFR-008 default — FR-023):** the server binds **loopback-only** and the URL carries a
> **per-session token** the browser must present (also on the console WebSocket). The default port is
> `7017` but `0 ui` **walks forward** if it is taken, so concurrent instances each get a free port —
> read the printed `Dashboard serving at …` line for the actual URL. Pass `--no-open` (or run under
> `CI`/`EVER_NO_OPEN`, or a Linux box with no display) to print the URL without launching a browser.

> Edge: pointing `0 ui` at a directory that is **not** an `ever-workspace` (no `ever.yml` /
> registry) must tell you clearly, not show an empty/broken dashboard.
> [NEEDS CLARIFICATION — FR-002: error / offer-to-init / refuse.]
> **As shipped:** a distinct `WorkspaceResolutionError` with a typed `reason`
> (`not-found` | `not-a-directory` | `missing-ever-yml` | `missing-projects`) and actionable guidance —
> never an empty dashboard. (Provisional default; routed to Governance.)

---

## 2. Confirm there is NO database — state is facts in Git (FR-004/FR-005 · scenario 3)

Look at what backs the dashboard:

```
fixtures/ever-workspace/
  ever.yml          # workspace settings (team, defaults)
  team.yml          # members + roles (one team)
  projects/
    acme-careers.yml
    docs-site.yml   # one file per project (a registry)
  .ever/            # the dashboard's own guidance + state
```

**Verify:** the projects, team, and members shown in the browser all derive from these files.
There is no database process, no DB connection string — edit `team.yml`, reload, and the
change appears. The displayed state == the Git files.

---

## 3. Create a project → a registry entry, content in its own repo (FR-007 · scenario 4)

In the dashboard, click **New project**, name it `marketing-site`, point it at a data repo
(`youruser/marketing-site`).

**Verify:**
- A new file `projects/marketing-site.yml` appears in the workspace repo, recording the
  **name · a pointer to its own data repo · the inferred setup · render/deploy config**.
- The project's **content is NOT in the workspace repo** — it lives in the separate
  `youruser/marketing-site` data repo (project ↔ repo). `git status` in the workspace shows
  only the registry entry, never project content.

> **As shipped (FR-027):** `createProject` validates the name against a safe character set (no path
> separators), enforces a max length, **refuses a duplicate** (including a create/create race via an
> exclusive-create write), round-trips the entry through the registry validator before writing, and
> emits declarative YAML only. Try creating `marketing-site` twice — the second attempt fails with a
> `DuplicateProjectError`.

---

## 4. Open a project → the streamed Ever Zero console (FR-003/FR-008/FR-009 · scenario 5)

Click `acme-careers`.

**Verify:**
- The **browser does not run the model** — it shows the Ever Zero agent console (the Ink agent
  loop, §39) running as a process, **streamed** in.
- It renders as a **web terminal (wterm)** with working **text selection, copy, and find**.
- Type a message (e.g. *"add a benefits section to the home page"*) — the conversation is the
  **same agentic experience as the terminal**; you teach the project exactly as you would
  locally.
- No `<iframe>` is used for the console anywhere (Constitution Principle 6) — inspect the DOM
  to confirm it is a wterm/WebSocket terminal, not an embedded frame.

> Edge: kill the console process or drop the browser connection mid-stream — the project view
> must reflect the **interrupted** state (exited/crashed/disconnected), not appear frozen.

---

## 5. Teammate parity — same Git, same dashboard (FR-011 · scenario 6)

On a second machine (or a second clone), `git clone` + `git pull` the same `ever-workspace`
repo, then:

```bash
0 ui ./ever-workspace
```

**Verify:** the teammate sees the **same projects, team, and settings** — because the
dashboard's state is the shared Git data. No service to sign up for; local `0 ui` is
**single-team and serverless** (scenario 8).

---

## 6. Confirm it is rendered as an Ever Zero app, not a bespoke web app (FR-010 · scenario 7)

**Verify (end state):** the dashboard surface is produced **by the Agent from the
`ever-workspace` data + the kit/asset files shipped in the `@ever-zero/plugin-ui` package**, over the same
render tiers and cache as any Ever Zero site — **not** from hand-written application code committed
to the data/workspace repo. Inspect the workspace repo: it contains **no** component, style,
or app code (Constitution Principle 1) — only YAML facts and `.ever/` guidance/state.

> [NEEDS CLARIFICATION — FR-017: the design notes a possible interim web-framework first cut
> before the pure-Ever Zero-app rewrite. If you are exercising the interim build, confirm even it
> keeps all UI code in the `@ever-zero/plugin-ui` package, never in the workspace repo.]
> **As shipped:** the first cut is already the **pure-Ever Zero-app path** — each view is a typed
> `DashboardNode` IR (`src/render/render-dashboard.ts` + `kit/catalog.ts`) projected from the workspace
> data; **no web framework ships** and the IR contains **no iframe** node (`assertNoIframe`). Streaming
> the IR through the framework's `RenderEngine` (json-render + Solid) is the remaining seam (TODO M2).

---

## 7. Identity only through the EverAuthAdapter (FR-012/FR-013 · scenario 9)

```bash
0 login        # Better Auth GitHub-OAuth handler + token store (the local EverAuthAdapter)
```

**Verify:**
- The dashboard obtains "who is the user" + a GitHub token **only** through the
  `EverAuthAdapter` contract — it imports **no** auth vendor (inspect `@ever-zero/plugin-ui`'s
  `package.json`: no Better Auth / Clerk dependency).
- Open a project whose data repo you cannot access (missing/revoked token) — the dashboard
  surfaces the **access problem distinctly** from a generic load failure.

> Edge: running `0 ui` before `0 login` has produced a usable identity/token — the dashboard
> must handle the unauthenticated state, not fail opaquely.
> [NEEDS CLARIFICATION — FR-013: is `0 login` a hard prerequisite, or does the dashboard
> prompt to log in?]
> **As shipped (FR-022):** `0 ui` does **not** hard-block — it serves the read-only views (from local
> YAML) and prints *"You are not signed in. Run `0 login` to enable GitHub actions; read-only views
> still work."*; GitHub ops surface a distinct `AuthError`. (Provisional default; routed to Governance.)

---

## 8. Boundary checks (open-core / no lock-in — NFR-006/NFR-007)

**Verify:**
- The full local experience above worked **without** the hosted platform,
  without Postgres, Clerk, Trigger.dev, or Stripe — the local plugin depends on none of them
  (NFR-007).
- Everything you did landed in **your own Git repos** (the workspace registry + each project's
  data repo). There is nothing to export and nothing to be locked into (NFR-006). The hosted
  `one-app.ever.co` would add only multi-tenant orchestration around this same data — out of
  scope here.

---

## Acceptance trace

| Step | Scenario | Requirement(s) | As-shipped coverage |
|---|---|---|---|
| 0 | 1, 10 | FR-001, FR-015, FR-016, FR-025 | `plugin-wiring.test.ts` (CLI-level add/remove: T045) |
| 1 | 2 | FR-002, FR-006, **FR-020, FR-023, FR-026, NFR-010** | `ui-command.test.ts`, `server.test.ts`, `workspace.test.ts` |
| 2 | 3 | FR-004, FR-005 | `workspace.test.ts`, `server.test.ts` |
| 3 | 4 | FR-007, **FR-027** | `workspace.test.ts` |
| 4 | 5 | FR-003, FR-008, FR-009, **NFR-011** (no iframe — Principle 6) | `console-relay.test.ts`, `render-dashboard.test.ts` |
| 5 | 6, 8 | FR-011 | `server.test.ts` (teammate-clone parity) |
| 6 | 7 | FR-010, **FR-018, FR-019**, NFR-001/NFR-002 (Principles 1, 2) | `render-dashboard.test.ts` |
| 7 | 9 | FR-012, FR-013, FR-014, **FR-022, FR-024**, NFR-004/NFR-005, **NFR-012/NFR-013** | `auth-adapter.contract.test.ts`, `plugin-wiring.test.ts`, `improvements.test.ts` |
| 8 | — | NFR-006, NFR-007 | `plugin-wiring.test.ts` (no hosted dep) |

> As shipped, this happy path is covered **piecewise** across the test files named above (all 85 tests
> green via `vitest run`); a single consolidated `quickstart.e2e.test.ts` + a mechanical
> `acceptance-trace.test.ts` are tracked as task **T048**.
