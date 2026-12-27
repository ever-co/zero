# Phase 0 — Research: @ever-zero/plugin-ui dashboard plugin (0 ui)

**Feature**: `019-ui-plugin` · **Plan**: ./plan.md · **Spec**: ./spec.md

Decisions are grounded in the design doc (§67, §68, §69,
§71.5, §71.6, §72.8, CLI table, package map §43 Listing 15
Appendix L) and the constitution. Nothing is invented. Genuine gaps are
marked `[NEEDS CLARIFICATION]` and routed to Governance rather than guessed.

Each decision: **Decision / Rationale / Alternatives considered.**

---

## D1. Interim web framework vs. pure-Ever Zero-app rendering

**Decision (target):** Treat the **pure-Ever Zero-app rendering** (the Agent renders the
dashboard from `ever-workspace` data + `@ever-zero/plugin-ui` kit/asset files) as the architectural
*end state* and the spec's north star; permit an interim first cut only under the hard
constraint that **no UI code is committed to any data/workspace repo** and all kit/asset
code lives in the `@ever-zero/plugin-ui` package. Which deliverable this spec ships
(interim / end-state / phased) is **[NEEDS CLARIFICATION — FR-017]**.

**Rationale:** §67 / §71.5 / §72.8 are explicit on both halves: "0 ui is not a bespoke web
app … it is itself an Ever Zero app: the Agent renders the dashboard from the workspace repo's
data, over the same tiers and cache as any site," and "the first cut may lean on a web
framework to ship, but the plan is to rewrite 0 ui as a pure Ever Zero app — no Next.js, no web
framework at all — rendered purely from the ever-workspace data plus kit/asset files in the
@ever-zero/plugin-ui package, never code." "Ever Zero rendering its own control surface is the ultimate proof
of the thesis (§1)." Constitution Principles 1 and 2 bind regardless of phase: even an
interim cut must keep code out of the data repo. The doc names the dashboard a *post-MVP*
plugin (package map note: "an OPTIONAL post-MVP plugin").

**Alternatives considered:**
- *Ship only the pure-Ever Zero-app version* — cleanest constitutionally, but the doc allows the
  interim to ship sooner; forcing the rewrite first may not match the milestone.
- *Ship a permanent Next.js/web-framework dashboard* — rejected: directly contradicts §67's
  "no Next.js, no web framework" plan and Principle 2 (Agent is the handler).

**As shipped:** the first cut already took the **pure-Ever Zero-app path** — `src/render/render-dashboard.ts`
projects the workspace model into a typed `DashboardNode` IR catalog (`src/render/kit/catalog.ts`)
that a downstream `RenderEngine` (json-render + Solid) turns into inert HTML. **No web framework
ships** and **no UI code is committed to any data/workspace repo** — the interim risk (D1's
load-bearing concern) is avoided. The remaining seam is wiring `RenderEngineRef` so the IR streams
through the framework's renderer over the same tiers/cache (TODO M2, task T043). FR-017 is therefore
**de-risked but still formally routed to Governance** for the final ruling.

---

## D2. The `EverAuthAdapter` contract and its resolution

**Decision:** The dashboard depends on a small `EverAuthAdapter` interface with exactly two
operations — `getCurrentUser()` (who is the user) and `getGitHubToken()` (a GitHub token to
act on the user's behalf) — resolved through the kernel's `AuthProviderRef`. The local impl
is `auth-betterauth` (default), wiring a mounted GitHub-OAuth handler + token store behind
`0 login`. The hosted impl is a separate `auth-clerk-adapter` package injected by
`one-app.ever.co`. Exactly **one adapter per deployment** — the two never run together, so there
is no `/api/auth` route collision. The dashboard imports **neither vendor**.

**Rationale:** §68/§71.6: "@ever-zero/plugin-ui never imports an auth vendor — it depends on a small
EverAuthAdapter (who is the user + get a GitHub token). Locally that adapter is Better Auth
(the framework default, §63 — a mounted GitHub-OAuth handler + token store behind 0 login).
Hosted, one-app.ever.co injects a Clerk adapter … The two never run together — one auth system
per deployment, no /api/auth collision." Catalog §72.x lists `auth-betterauth`
("EverAuthAdapter local impl") and `auth-clerk-adapter` ("the hosted EverAuthAdapter") both
behind `AuthProviderRef`. Appendix L.4 Table 37 names Better Auth the default auth
("framework-agnostic, TS-first … one line"). Constitution Principle 8: auth is a swappable
provider behind one interface.

**Alternatives considered:**
- *Import Better Auth directly in `@ever-zero/plugin-ui`* — rejected: violates FR-012/NFR-004 and
  Principle 8; would couple the Apache-2.0 plugin to a vendor.
- *A larger auth surface (sessions, RBAC) in the adapter* — out of scope; §72.x keeps RBAC
  in the AuthProvider's session/RBAC contract, and multi-team RBAC is hosted-only (§68). The
  dashboard needs only identity + token.

**As shipped:** the contract is owned in-package at `src/auth/contract.ts` (re-exported from
`contracts/ever-auth-adapter.ts`) — exactly the two operations. It is consumed via `DashboardAuth`
(`src/auth/adapter.ts`), a session-caching, fail-closed façade that guards a non-conformant adapter
at construction and never persists the token, and `everAuthAdapterFrom` (`src/auth/tokens.ts`) adapts
the `AuthProviderRef`-resolved provider, failing closed with a typed `AuthError` (`token-unavailable`)
when token retrieval is missing or returns an empty/non-string value (NFR-013). The vendor-free
property is asserted by `test/plugin-wiring.test.ts`. The four distinct `AuthErrorReason`s
(`unauthenticated | token-unavailable | token-revoked | forbidden`) keep an access problem distinct
from a generic load failure.

---

## D3. The PTY ↔ wterm relay (streamed project console)

**Decision:** Opening a project spawns the Ink agent loop (§39) as a **local process** and
Ever Zero owns a **small relay** between that process's PTY and a WebSocket byte stream; the
browser renders the stream with **wterm** (Vercel Labs' WASM/DOM web terminal, a generic
WebSocket byte-stream client) giving real selection, copy, and find. The browser is only the
screen and never runs the model. The relay must signal interrupted state (process exit/crash,
dropped connection) rather than appearing frozen.

**Rationale:** §67/§71.5: "The Ink agent loop of §39 runs as a process; its terminal output
is streamed to the browser and rendered by wterm … a generic WebSocket byte-stream client …
with real selection / copy / find. The process runs wherever the dashboard runs — locally,
or a remote / background job when hosted (§68); the browser is only the screen, and Ever Zero
supplies the small relay between the process's PTY and the socket." refs #6 names wterm.
Hosted durability (Trigger.dev, a durable WebSocket service) is explicitly the §68 hosted
path — **out of scope** here; locally the process is just a child process.

**Alternatives considered:**
- *xterm.js* — a viable web terminal, but the doc names wterm specifically and notes its
  WASM/DOM byte-stream design; deviating would invent a choice.
- *Run the agent in the browser* — rejected by FR-003 and §67: "the browser does not run the
  model."
- *iframe the console* — rejected absolutely by Constitution Principle 6 (no iframes, ever).

**As shipped:** `src/console/pty.ts` exposes an injectable `PtySpawner` (default `childProcessSpawner`,
`child_process` pipes; node-pty is the documented TTY-fidelity binding, task T041) and
`src/console/relay.ts` is the byte relay that owns a **trustworthy** `ConsoleStatus`: terminal states
(`exited`/`crashed`) are sticky, a dropped browser shows `disconnected` over a still-running PTY
(never frozen), a reconnect recovers `live`, a late attach after `stop()` is refused (the stray socket
is closed), and `stop()` is idempotent (NFR-011, `test/console-relay.test.ts`). The browser client
(`src/console/wterm-client/index.ts`) depends only on structural `WTermTerminal` + `WebSocketLike`
ports + `encodeResizeFrame`; the real wterm terminal factory is the browser-bundle TODO M2 (T044). No
iframe (`assertNoIframe`).

---

## D4. The `ever-workspace` registry schema (state in Git, no database)

**Decision:** The dashboard's entire state is files in a user-owned `ever-workspace` Git repo
(no database): `ever.yml` (workspace settings — team, defaults), `team.yml` (members + roles,
one team locally), `projects/<name>.yml` (one file per project, each recording the project's
name · a pointer to its own data repo · the setup inferred at import · its render/deploy
config), and a committed `.ever/` folder (the dashboard's own guidance + state). The registry
is **a registry, not a vault (§45)** — it never stores project *content*; each project's
content lives in its own separate data repo (project ↔ repo).

**Rationale:** §67/§71.5 print the layout verbatim:
```
ever-workspace/                  a Git repo you own — no database
  ever.yml                       workspace settings (team, defaults)
  team.yml                       members + roles (one team, locally)
  projects/
    acme-careers.yml             name · repo pointer · setup · deploy target
    docs-site.yml                …one file per project (a registry)
  .ever/                         the dashboard's own guidance + state
# each project's CONTENT lives in its OWN data repo (project ↔ repo), not here.
```
"the dashboard's entire state is facts in Git." Constitution Principle 1 (facts, declarative
YAML, never code) and tech baseline (`.ever/` is committed/reviewable). FR-004/FR-005/FR-007.

**Alternatives considered:**
- *A local SQLite/DB cache of the registry* — rejected: §67 is emphatic "no database behind
  it"; the repo *is* the store. A read cache may exist in memory but must not be a source of
  truth.
- *Storing project content in the workspace repo* — rejected: registry-not-vault; FR-007's
  project↔repo separation.

**As shipped:** the layout matches verbatim (fixture `fixtures/ever-workspace/`). One deliberate
implementation choice diverges from the design's "Zod via Standard Schema" (Appendix L.3): to keep
this OPTIONAL plugin's dependency surface minimal and not couple it to a Zod major,
`src/workspace/registry-schema.ts` uses **hand-rolled, dependency-free validators** returning a
Standard-Schema-style `ParseResult<T>`. They still enforce both load-bearing invariants directly —
**registry-not-vault** (strict object schemas reject any unknown/`content` key) and
**secrets-never-in-YAML** (a token/secret/password/api-key/credential-looking key anywhere is
rejected). Registry file **content** is read with `node:fs` + the `yaml` package (correct for the
render-from-data path); the git **working state** is the separate injected `GitStatusPort` (D6). The
`ParseResult` shape is the seam to swap in the shared Zod-via-Standard-Schema catalog later (task
T042) — this is the single substantive spec↔code drift, now documented (FR-024, NFR-001/NFR-005).

---

## D5. `0 ui [path]` resolution and invalid-workspace behavior

**Decision:** `0 ui` accepts an implicit current directory (`0 ui`, `0 ui .`) or an explicit
path (`0 ui ./workspace`); it resolves and validates that the target is an `ever-workspace`
repo (an `ever.yml` + registry structure present) before serving. The behavior when the target
is **not** a valid `ever-workspace` (clear error / offer to initialize a new workspace /
refuse) is **[NEEDS CLARIFICATION — FR-002 / Edge Cases]**; the requirement is only that the
user is told clearly rather than shown an empty or broken dashboard. An *empty but valid*
workspace (no projects yet) must show a usable first-run/empty state with a path to create
the first project.

**Rationale:** §67/§71.5: "0 ui [path] runs from inside (or pointed at) a local clone of a
ever-workspace repo — 0 ui, 0 ui ., and 0 ui ./workspace all work." CLI table: "Open the
optional dashboard plugin in a browser, Git-backed by the workspace repo." The doc does not
specify the not-a-workspace failure mode, so it stays a clarification.

**Alternatives considered:**
- *Auto-initialize a workspace silently* — plausible but unstated; could surprise a user who
  pointed at the wrong directory. Deferred to the clarification.

---

## D6. Local server — port, conflicts, and access control

**Decision:** The dashboard is served from the **local process** over the fixed Nitro/h3
substrate; the example port is `localhost:7017` (shown in §71.5). The default port,
port-conflict handling, concurrent-instance handling, and the network binding / access
control of both the dashboard server and the PTY WebSocket socket are
**[NEEDS CLARIFICATION — NFR-008 / Edge Cases]**. The governing requirement is that the live
PTY stream is exposed only to the authorized local user/session (privacy of the browser
stream).

**Rationale:** §71.5 shows `▲ dashboard → http://localhost:7017`, establishing a local HTTP
surface and an example port, but does not fix the port as a contract, nor specify binding or
token-gating. Constitution Principle 8 fixes Nitro/h3 as the server substrate (so no new
server framework is introduced). NFR-008 flags the access-control expectation as unspecified.

**Alternatives considered:**
- *Hardcode `7017`* — the doc uses it as an example, not a contract; treating it as fixed
  would over-commit. Default-with-fallback is the safer posture pending the clarification.
- *Bind to all interfaces* — rejected as a default: a live PTY relay on `0.0.0.0` is a
  privacy risk (NFR-008); localhost-bind is the conservative direction, pending confirmation.

**As shipped (the conservative defaults are encoded):** `src/server/access.ts` binds **loopback-only**
(`LOOPBACK_HOST = 127.0.0.1`, never the wildcard) and mints a **per-session capability token**
(constant-time `verify`) the browser must present on both the HTTP surface and the WS upgrade; the
token is session-scoped and never written to a workspace file (NFR-010). `localUrl()` is always built
on the loopback origin so a foreign/absolute path cannot point it off-box. `src/server/port.ts` uses
`DEFAULT_DASHBOARD_PORT = 7017` with **walk-forward** `findFreePort` (default 50-port probe window;
explicit port or ephemeral `0` honored), so concurrent `0 ui` instances each bind a free port. These
remain the **provisional defaults pending the Governance ruling** (FR-023).

---

## D7. Dashboard-as-Ever Zero-app render path (tiers, cache, bi-modal, crawlability)

**Decision:** When rendered as an Ever Zero app (the end state), the dashboard's views (project
list, "New project", team settings, project view) are **projected from the workspace data**
through the standard render path — json-render catalog + IR + a Solid renderer — using the
kit/asset files shipped in `@ever-zero/plugin-ui`, over the **same render tiers and cache** as any site.
Views inherit the bi-modal projection (UI for humans; JSON/MCP/Markdown for agents). The
dashboard's views live behind a stable, addressable URL space; how far public
crawlability/indexability applies to a **local authenticated** tool is
**[NEEDS CLARIFICATION — NFR-009]**.

**Rationale:** §67/§71.5: "the Agent renders the dashboard from the workspace repo's data,
over the same tiers and cache as any site." Appendix L.3 Tables 35/36: json-render is the
Tier-2 engine, Solid the MVP default renderer, kit schema is Zod via Standard Schema.
Constitution Principles 2, 3, 4, 7, 11. The `@ever-zero/plugin-ui` kit/asset files are kit-layer build
inputs (tech baseline), versioned with the package, not data-repo facts.

**Alternatives considered:**
- *Static, build-time-generated dashboard app* — rejected by Principle 2 (no build-time
  codegen step) and §67 (the Agent renders at request time).
- *React renderer by default* — Solid is the MVP default per Appendix L.3; React is the
  ecosystem renderer, available via the swappable `RenderEngine`, but not the default.

**As shipped:** `src/render/render-dashboard.ts` projects the three views into `RenderedView` objects
carrying a route, title, cache **tier**, and the typed `DashboardNode` IR nodes (`src/render/kit/
catalog.ts`). List + settings are `RenderTier.Cached` (deterministic derivations of the YAML); the
project view is `RenderTier.Live` (it mounts the streamed console). `DEFAULT_RENDERER = 'solid'`;
per-project → workspace-default → default renderer resolution is implemented. The IR contains no
iframe node by construction (`assertNoIframe`/`walkNodes`). Stable internal routes: `/`, `/settings`,
`/projects/<name>` (names percent-encoded), `/projects/new`. Streaming the IR through a resolved
`RenderEngineRef` (json-render + Solid) over the framework's tiers/cache is the remaining seam (T043).

---

## D8. Create-project flow and project ↔ repo separation

**Decision:** Creating a project from the dashboard writes a **registry entry** —
`projects/<name>.yml` in the `ever-workspace` repo — recording the project's name, a pointer
to its own data repo, the setup inferred at import, and its render/deploy config; it never
copies the project's content into the workspace repo. Each project's actual content lives in
its **own separate data repo** (project ↔ repo, the Vercel mapping). The hosted Create/Import
*wizards* (§71.6, Clerk + managed OAuth + repo creation in the user's GitHub account) are the
hosted face and are **out of scope**; the local create path writes the same registry entry.

**Rationale:** §67: "It holds team settings + a registry of projects — each project's name, a
pointer to its data repo, the setup inferred at import, and its render / deploy config —
never the projects' content. Each project is its own data repo (project ↔ repo, the Vercel
mapping)." §69: "What is Apache-2.0 (the @ever-zero/plugin-ui plugin): the entire dashboard — projects, the
create / import wizards, the ever-workspace registry, and the browser-streamed console — plus
single-team use." FR-007.

**Alternatives considered:**
- *Store the new project's seed content in the workspace repo until its data repo exists* —
  rejected: violates registry-not-vault and project↔repo separation (FR-007).

---

## Boundary notes (explicitly out of scope, recorded so the seams are clean)

- **The hosted wrapper `one-app.ever.co`** and the hosted platform —
  multi-team/orgs, RBAC across teams, usage metering, billing (Stripe), Postgres
  (Prisma/Neon), Clerk, the managed GitHub OAuth app, and durable Trigger.dev console runners
  (§68/§69). Local `0 ui` stays **single-team, free, serverless**; the hosted layer adds only
  multi-tenant orchestration around the *same* data model. NFR-006: cancel the subscription
  and the work is already in the user's GitHub, renderable by `0 ui` locally — no
  export, no lock-in.
- **The Better Auth backend internals** (the GitHub-OAuth handler + token store behind
  `0 login`, §63) and the **Clerk adapter internals** — only the `EverAuthAdapter` interface
  the dashboard depends on is in scope.
- **The Ink agent loop / `0` console itself** (§39, feature 006) — the dashboard streams and
  links to it; defining it is separate work.

---

## Known gaps / follow-ups (recorded during the spec↔code alignment pass — docs-only; no code edited)

The shipped `packages/plugins/ui` is complete and green (85/85 tests pass via `vitest run`). The
items below are **not defects** — each is a deliberately-seamed TODO M2 or a documentation note,
captured here so the gap between the design's named stack and the shipped minimal first cut is legible.
No code or test was changed in this pass.

1. **Provider-port bindings are stubs/defaults, not the production libraries (seamed).** The design
   names isomorphic-git, Octokit, node-pty, Nitro v3/h3 v2, json-render+Solid, and wterm. As shipped,
   each is reached through an injectable port with a dependency-free default (`GitStatusPort` /
   `RepoAccessPort` / `PtySpawner` / `ServerBinding` / `RenderEngine` seam / `WTermTerminal`). Wiring
   the real libraries is tracked as tasks **T041, T043, T044**. Until then: no real TTY sizing
   (child_process pipes), the git working-state/repo-access defaults must be injected by the caller,
   and the IR is not yet streamed through json-render.
2. **Validators diverge from "Zod via Standard Schema" (documented).** `src/workspace/registry-schema.ts`
   is hand-rolled (returns `ParseResult`) rather than Zod-backed, to avoid pinning a Zod major in an
   optional plugin. Invariants are equivalent; the swap to the shared Zod catalog is task **T042**.
   The spec contract `contracts/workspace-registry.schema.ts` still imports `zod` and is the reference
   for that swap.
3. **Only `ever-auth-adapter.ts` is mirrored into the package `contracts/`.** The other two contracts
   (`workspace-registry.schema.ts`, `ui-plugin-surface.ts`) are not yet copied in-package (task T042);
   the spec-dir copies remain the reference. The `ui-plugin-surface.ts` `UiPluginManifest` is an
   *illustrative* contribution-shape; the shipped `package.json` `ever` block uses the kernel's actual
   `EverManifest` shape (`contributes: ["ever.command"]`, `needs: { fs, net, secrets }`, `provides: []`).
4. **`kit/assets/` not yet created.** The kit catalog exists; the package-shipped static assets dir
   (base styles/logo) is task **T046**.
5. **No CLI-level `0 add ui` / `0 remove ui` runtime-loader test yet.** Plugin wiring + vendor-free +
   manifest parity are asserted at the package level (`plugin-wiring.test.ts`); promoting this to a
   kernel runtime-loader integration test is task **T045**.
6. **Consolidated quickstart e2e + acceptance-trace test not yet added.** Coverage is currently
   piecewise across the test files; task **T048** adds the single end-to-end + mechanical FR/NFR map.
7. **Governance still owes six rulings** (FR-002, FR-013, NFR-008, FR-017, NFR-009, and the role
   vocabulary). Shipped provisional defaults are documented in spec.md Clarifications; each is behind a
   seam so a ruling changes the default without changing callers.
