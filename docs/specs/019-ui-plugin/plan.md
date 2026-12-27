# Implementation Plan: @ever-zero/plugin-ui dashboard plugin (0 ui)

**Spec**: ./spec.md · **Repo**: ever

> Scope: the optional, runtime-installable dashboard plugin `packages/plugins/ui`
> (`@ever-zero/plugin-ui`), installed with `0 add ui` and opened with `0 ui [path]` over a local
> `ever-workspace` registry repo. The plugin contributes the `0 ui` CLI command + console
> tools and a browser PTY relay (wterm); it depends on a `EverAuthAdapter` interface
> (Better Auth locally). OUT of scope (separate work / separate repo): the hosted
> `one-app.ever.co` wrapper, the hosted platform (Postgres, Clerk,
> Trigger.dev runners, Stripe), the Ink agent loop itself (§39, feature 006), and the
> internals of the auth-adapter backends. Everything traces to the design doc
> (§67, §68, §69, §71.5, §71.6, §72.8, CLI table, package map §43 Listing 15,
> Appendix L); nothing is invented. Genuine gaps are marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY (Appendix L / design doc) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34: latest LTS, above Vite 8's floor; Bun/Deno are first-class deploy runtimes (L.5). Constitution Principle 12: the MVP ships one complete TypeScript runtime; Python/Rust deferred. The plugin is a normal Ever Zero package — no separate runtime. |
| Plugin authoring surface | **`@ever-zero/plugin` (`definePlugin`) loaded by `@ever-zero/kernel`** | §72.8: the dashboard "contributes new CLI commands and console tools (CLI contributions, §40), plus a browser PTY relay (wterm)". §73: authors against `@ever-zero/plugin`, loaded by `@ever-zero/kernel`. It is a *contribution* bundle (commands + relay) plus a *provider dependency* (auth), not a core edit. (feature 001.) |
| CLI command surface | **oclif verb `0 ui [path]` + Ink for any TUI affordance** | Appendix L.4 Table 37: "oclif for routing/flags/plugins; Ink (React TUI) for the agentic console (§39)". CLI table: `0 ui` = "Open the optional dashboard plugin in a browser, Git-backed by the workspace repo (§67)". The verb is contributed via the kernel's command point, not built into `apps/cli`. |
| Local server / serving | **Nitro v3 / h3 v2 (the fixed server substrate)** via an injectable `ServerBinding` port | Constitution Principle 8 + Appendix L.1 Table 34: Nitro v3 (h3 v2 / Rolldown) is the deploy-agnostic server substrate; the dashboard is served from the local process over it. The dashboard "serves a browser dashboard from the local process" (§67). No new server framework is introduced. **As shipped**: the HTTP/WS binding is an injectable `ServerBinding` port (`listen`/`close`/`socketBase`) so a Nitro v3 binding can replace the dependency-free `node:http` default without touching the serve orchestration (TODO M2: provide the Nitro v3 binding). The server binds loopback-only and token-gates the surface. (FR-023/FR-024.) |
| Dashboard rendering | **The Ever Zero Agent renders it from `ever-workspace` data + `@ever-zero/plugin-ui` kit/asset files** (end state); first cut MAY lean on a web framework (§67) | §67 / §71.5 / §72.8: "0 ui is not a bespoke web app … it is itself an Ever Zero app: the Agent renders the dashboard from the workspace repo's data, over the same tiers and cache." End state: "no Next.js, no web framework — rendered purely from the ever-workspace data plus kit/asset files in the @ever-zero/plugin-ui package, never code." Constitution Principles 1 & 2. [NEEDS CLARIFICATION — FR-017: which deliverable this targets — interim, pure-Ever Zero-app, or phased.] |
| Render kit / IR | **A typed `DashboardNode` IR catalog in `@ever-zero/plugin-ui`** projected by a `RenderEngine` (**json-render + Solid default**, when wired) | Appendix L.3 Tables 35/36: json-render is the Tier-2 engine; Solid is the MVP default renderer; kit schema is Zod via Standard Schema. **As shipped**, the dashboard renders **as an Ever Zero app** by projecting workspace data into a closed, deterministic `DashboardNode` union (the IR / catalog) versioned with the package; a `RenderEngine` provider (json-render + Solid) projects that IR to inert HTML. The IR is the stable seam so json-render churn (Appendix L.5) is absorbed in the engine, not the views (`RenderEngineRef` wiring is TODO M2). The kit/asset files in `@ever-zero/plugin-ui` are kit-layer build inputs (Constitution tech baseline), never project facts. (FR-018/FR-019.) |
| Web terminal | **wterm (Vercel Labs) — WASM/DOM web terminal, generic WebSocket byte-stream client** (via an injectable browser client port) | §67 / §71.5 / refs #6: "rendered by wterm … with real selection, copy, and find". The browser is only the screen; Ever Zero supplies the small relay between the process's PTY and the socket. **As shipped**, the browser-side wiring depends only on a structural `WTermTerminal` + `WebSocketLike` port (no DOM/wterm pin in this Node-targeted package); the real wterm terminal is injected by the browser bundle (TODO M2: a `createWtermTerminal(container)` factory). (FR-024.) |
| PTY relay | **Ever Zero-owned relay: process PTY ↔ WebSocket byte stream**, over an injectable `PtySpawner` port | §67: "Ever Zero supplies the small relay between the process's PTY and the socket." Local: the Ink agent loop (§39) runs as a local process; hosted: a durable job (out of scope). **As shipped**, the relay owns a trustworthy session status (sticky terminal states; `disconnected` on a dropped browser; recover `live` on reconnect; refuse a late attach after stop) and the PTY is an injectable `PtySpawner` port — the production binding is **node-pty** (Appendix L.4); the dependency-free default is a `child_process` pipe fallback (no TTY sizing). (FR-024, NFR-011.) The socket is loopback-bound + token-gated — **NFR-008 default decided** (FR-023). |
| Auth | **`EverAuthAdapter` interface behind `AuthProviderRef`; Better Auth local impl** | Appendix L.4 Table 37: Auth default = Better Auth (framework-agnostic, TS-first). §68/§71.6 + catalog §72.x: `@ever-zero/plugin-ui` never imports an auth vendor — it depends on a small `EverAuthAdapter` (who is the user + get a GitHub token); local impl is `auth-betterauth` (a mounted GitHub-OAuth handler + token store behind `0 login`). Hosted Clerk adapter is a separate package (out of scope). Constitution Principle 8. **As shipped**: the adapter is consumed via `DashboardAuth` (a session-caching, fail-closed façade) and an `everAuthAdapterFrom(resolvedProvider)` shim behind `AuthProviderRef`; the in-package contract lives at `src/auth/contract.ts` (re-exported from `contracts/ever-auth-adapter.ts`). (FR-024, NFR-013.) |
| Git access | **isomorphic-git (GitHub ops / working state) + Octokit (data-repo reachability)** via injectable ports; **file content read with `node:fs`** | Appendix L.4 Table 37: Git provider = isomorphic-git + Octokit ("pure-JS git runs in Node and at the edge; Octokit for hosted GitHub ops"). **As shipped**: registry file **content** is read from the checked-out working tree via `node:fs` (correct for the render-from-data path); the git **working state** (clean/dirty/conflicted) is a `GitStatusPort` (isomorphic-git `statusMatrix` binds here) and **data-repo reachability** is a `RepoAccessPort` (Octokit `repos.get` → ok/unauthorized/missing binds here) — both injectable so the module stays vendor-free and testable with stubs. (FR-021/FR-024.) |
| Storage | **None of its own — state is facts in Git.** The `ever-workspace` repo (`ever.yml`, `team.yml`, `projects/*.yml`, `.ever/`) is the entire data store. No database. | §67 / §71.5: "the dashboard's entire state is facts in Git … no database behind it." FR-004/FR-005. Secrets (the GitHub token) resolve through the auth adapter / secrets provider, never written to workspace files (Constitution Principle 9, NFR-005). |
| Config format | **`ever.yml` (declarative YAML)** for workspace + selection; parsed with the `yaml` package | Appendix L.1 Table 34 + Constitution Principle 1: declarative, non-executable, Agent-editable; never `ever.config.ts`. The workspace `ever.yml` and per-project `projects/*.yml` are YAML registries. **As shipped**: the `yaml` package parses/stringifies; a YAML syntax error is re-thrown with the offending file path attached for legibility. |
| Registry validators | **Hand-rolled, dependency-free validators returning a Standard-Schema-style `ParseResult<T>`** (the Zod-via-Standard-Schema catalog is the seam) | Appendix L.3: the design's authoritative validators are Zod via Standard Schema. **As shipped**, to keep this OPTIONAL plugin's dependency surface minimal and not couple it to a Zod major, the validators in `src/workspace/registry-schema.ts` are hand-rolled and dependency-free; they enforce the two load-bearing invariants directly — **registry-not-vault** (strict object schemas reject any unknown/`content` key) and **secrets-never-in-YAML** (a token/secret/password/api-key/credential-looking key anywhere is rejected). The `ParseResult` success/issue shape mirrors Standard Schema, so swapping in the shared Zod catalog (`contracts/workspace-registry.schema.ts`) later stays local (TODO M2). (FR-024, NFR-001/NFR-005.) |
| Testing | **Vitest** (unit/contract over the registry reader, the relay, the auth-adapter contract); golden fixtures for a sample `ever-workspace` | Vite-native runner consistent with the Vite 8 substrate (Appendix L.1). [NEEDS CLARIFICATION: the doc names no unit-test runner; Vitest chosen for substrate consistency, not from the doc.] |
| Target / runtime | **Develop & run locally on Node 24; runtime-agnostic deps** (isomorphic-git, Better Auth, unstorage) run anywhere Nitro deploys | Appendix L.5: "Develop on Node, ship on any of the three"; every app dependency is runtime-agnostic. isomorphic-git needs an explicit `fs`. |
| Performance & constraints | Local, single-team, **serverless** (no managed backend); rendered over the **same tiers + cache** as any Ever Zero site (cache-first). PTY relay must reflect interrupted state, not freeze. | §67/§71.5: "local 0 ui is single-team and serverless"; rendered "over the same tiers and cache as any site." Constitution Principle 4. Edge case: console exit/crash/drop must surface, not appear frozen. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/plugin` (direct, `workspace:*`) + `@ever-zero/core` / `@ever-zero/kernel` (peer, `workspace:*`) — the dashboard is a plugin: a command + console-tool contribution bundle plus an `AuthProviderRef` dependency, loaded at runtime, never build-wired (§72.8, §73; Constitution Principle 9).
- `yaml` (direct) — parse/stringify the declarative registry files.
- A `EverAuthAdapter` contract (resolved behind `@ever-zero/plugin`'s `AuthProviderRef`) with `auth-betterauth` as the local impl — identity + GitHub token; Constitution Principle 8 (Appendix L.4, §68). The contract is owned in-package (`src/auth/contract.ts`); **no auth vendor is imported**.

**Provider-port bindings (NOT direct deps — reached through injectable ports, with their production binding named):** As shipped, the heavier capability libraries are NOT in `@ever-zero/plugin-ui`'s `package.json`; each is reached through a small injectable port with a dependency-free default, so the design's choices bind at the call site without bloating (or locking) the optional plugin (FR-024, NFR-012):

- `wterm` (Vercel Labs) → the browser-side wterm client port (`WTermTerminal`/`WebSocketLike`) — renders the streamed Ink TUI with real selection/copy/find (§67, refs #6).
- `isomorphic-git` → the `GitStatusPort` (registry working state); `octokit` → the `RepoAccessPort` (data-repo reachability) (Appendix L.4). Registry file content itself is read with `node:fs`.
- `node-pty` → the `PtySpawner` port (default: `child_process` pipes) (Appendix L.4).
- Nitro v3 / h3 v2 → the `ServerBinding` port (default: `node:http`).
- json-render + a Solid renderer + the `@ever-zero/plugin-ui` kit/asset files → the `RenderEngine` seam — the dashboard projects workspace data into the typed `DashboardNode` IR which the engine turns into inert HTML (§67; Appendix L.3).
- The Zod-via-Standard-Schema catalog (`contracts/workspace-registry.schema.ts`) → the hand-rolled `ParseResult` validators are the stand-in until the framework pins a Zod major and exposes the shared catalog.

**The dashboard deliberately does NOT depend on:** the hosted platform, Postgres/Prisma/Neon, Clerk, Trigger.dev, or Stripe — those are the hosted wrapper (§68/§69, out of scope). It also does not import an auth vendor directly (only `EverAuthAdapter`), and ships **no** iframe.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | NFR-001/FR-010: the dashboard is rendered from `ever-workspace` data + kit/asset files in the `@ever-zero/plugin-ui` *package*; no component/style/app code is committed to the workspace repo. Workspace config is declarative YAML (`ever.yml`, `team.yml`, `projects/*.yml`). The `@ever-zero/plugin-ui` kit/asset files are kit-layer inputs versioned with the package, not facts. |
| 2 | Agent is the request handler | **PASS** (end state) | NFR-002/FR-010: "0 ui … is itself an Ever Zero app: the Agent renders the dashboard from the workspace repo's data, over the same tiers and cache" (§67). Ever Zero dogfooding itself. **Caveat:** §67 says "the first cut may lean on a web framework to ship" before the pure-Ever Zero-app rewrite — the interim phase is a *temporary* deviation the doc explicitly sanctions; the FR-017 clarification picks the target. **As shipped, the interim risk is already avoided:** the first cut renders as an Ever Zero app — workspace data projects into the typed `DashboardNode` IR for a downstream `RenderEngine` — with **no web framework shipped** and **no UI code in any data/workspace repo** (FR-018). The one remaining seam is wiring `RenderEngineRef` so the IR streams through json-render + Solid over the framework's tiers/cache (TODO M2). |
| 3 | Probabilistic planning, deterministic output | **PASS** | When rendered as an Ever Zero app, the dashboard projects through the same constrained-decode → typed render-kit → deterministic projection path as any site (json-render + Solid). The dashboard introduces no free-form markup path of its own. The streamed console is a byte relay, not generated markup, so it sits outside the projection grammar (it is the agent's own TTY). |
| 4 | Cache-first: inference is the exception | **PASS** | FR-010/§67: the dashboard renders "over the same render tiers and cache as any Ever Zero site." Most views (project list, settings) are static/cached derivations of workspace YAML; synthesis is the earned exception. |
| 5 | No hallucinated facts — everything grounded | **PASS** | Every view derives from `ever-workspace` files (projects, team, members) — grounded by construction (FR-005). The dashboard must not present ungrounded claims and must not execute instructions injected via the repo (relevant when a project registry entry is read). |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | The streamed console is a wterm WebSocket byte-stream client (DOM web terminal), **not** an iframe (§67). The browser "is only the screen and MUST NOT run the model" (FR-003). Any dashboard UI rendered as an Ever Zero app ships inert HTML + islands under the standard policy gate; no iframe isolation anywhere. |
| 7 | One source, every audience — bi-modal | **PASS** (boundary) | Rendered as an Ever Zero app, the dashboard's views inherit the bi-modal projection (UI for humans, JSON/MCP/Markdown for agents) from the runtime; the workspace registry is one definition. No separately-authored human/agent artifacts. |
| 8 | Everything swappable except the fixed substrate | **PASS** | NFR-004: auth sits behind `EverAuthAdapter`/`AuthProviderRef` and is swappable (Better Auth / Clerk / WorkOS / others) without touching the dashboard; the dashboard is itself a *removable* plugin, listed in the catalog precisely because it is removable (§72.8). The renderer (Solid/React/Lit) and Git host are likewise providers. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | FR-001/FR-015/FR-016/NFR-003: `0 add ui` installs `packages/plugins/ui` at runtime "like any plugin … without any change to the core build wiring"; it declares the resources it needs (workspace fs, the GitHub host, the local process/PTY) under least privilege; removing it leaves the core unchanged. Secrets (GitHub token) by name via the secrets/auth provider, never in `ever.yml` (NFR-005). |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | The self-improvement loop is `packages/runtime` (feature 013), not this plugin. The dashboard's only commits are registry edits (new project entry) which land as reviewable Git diffs in the user-owned `ever-workspace` repo — consistent with the principle, but the improvement loop itself is out of scope. |
| 11 | Stable, crawlable URLs | **PASS** (scoped) | NFR-009: as an Ever Zero app the dashboard's views live behind a stable, addressable URL space. The dashboard is a *local, authenticated* tool, so public crawl/index does not apply the way it does to public sites. [NEEDS CLARIFICATION — NFR-009: how far the crawlability principle applies to an authenticated local tool.] |
| 12 | TypeScript first; one spec across languages | **PASS** | NFR-007: the plugin ships in the Apache-2.0 TypeScript framework repo (`ever-co/zero`, `packages/plugins/ui`) and does not fork the contract. No Python/Rust scope. |

**Violations / gates:** No principle is *violated*. The one sanctioned-but-watched item is Principle 2: §67 permits an interim web-framework first cut before the pure-Ever Zero-app rewrite — this is a phased path the doc itself names, not an architecture defect, but the plan must not let the interim version commit UI code into the data repo (Principle 1 still binds). The FR-017 clarification decides whether this spec targets the interim, the end state, or both as phases. Five genuine `[NEEDS CLARIFICATION]` items (below) are open questions, not constitutional conflicts.

## Project Structure

Real paths this feature creates in the `ever` monorepo (per §43 Listing 15 — `packages/plugins/ui` is named there as "the 0 ui dashboard — OPTIONAL plugin").

The tree below is the **as-shipped** layout (verified against `packages/plugins/ui`). It refines the originally-planned structure additively: a few files were renamed/split for clarity (`ever.plugin.ts` is a thin root re-export; the real `definePlugin()` instance lives in `src/plugin.ts`), and three files were **added** (`src/auth/contract.ts` the in-package contract, `src/workspace/model.ts` the TS shapes, `src/manifest.ts` the typed `ever` manifest). Nothing planned was dropped.

```
packages/plugins/ui/                  # @ever-zero/plugin-ui — the optional dashboard plugin (§67, §72.8)
  package.json                        # name "@ever-zero/plugin-ui"; "ever" manifest: provides:[] contributes:["ever.command"] needs:{fs:["ever-workspace"], net:["github.com"], secrets:["GITHUB_TOKEN"]}; deps: @ever-zero/plugin + yaml; peer: @ever-zero/core, @ever-zero/kernel
  ever.plugin.ts                      # ROOT discovery entry — thin re-export of the src/plugin.ts instance (so both ever.plugin.ts + exports resolve to one instance)
  contracts/
    ever-auth-adapter.ts              # in-package re-export of the EverAuthAdapter contract (source of truth: src/auth/contract.ts)
  src/
    index.ts                          # the importable surface (plugin instance, model + validators, contract, render IR, server/console types) + a small @deprecated back-compat surface
    plugin.ts                         # the real definePlugin(): register the `0 ui` command on CommandPoint; depend on AuthProviderRef (provides none)
    manifest.ts                       # the typed `ever` EverManifest (kept in sync with package.json "ever") + UI_CONSOLE_TOOLS (["open-project","create-project"])
    command/
      ui-command.ts                   # runUiCommand: resolve workspace → non-blocking identity check → serve → open browser; UiCommandArgs {path, port, noOpen}; returns {dashboard, authenticated, browserOpened}
      open-browser.ts                 # best-effort OS opener; isHeadless()/isOpenableUrl() guards (http(s) only, argv-safe), no-op in CI/headless
    workspace/
      model.ts                        # the TS shapes the dashboard renders from (Workspace/Team/Member/ProjectRegistryEntry/RepoPointer/ProjectDataRepo/WorkspaceState/RegistryRepoState)
      resolve-workspace.ts            # locate + validate an ever-workspace from [path]|"."|cwd; distinct WorkspaceResolutionError (reason: not-found|not-a-directory|missing-ever-yml|missing-projects); tryResolveWorkspace()
      read-registry.ts                # read ever.yml + team.yml + projects/*.yml + .ever/ via node:fs + yaml; validate through registry-schema; empty-state shape on zero projects
      registry-schema.ts              # hand-rolled, dependency-free validators → ParseResult<T>; enforce registry-not-vault (.strict) + secrets-never-in-YAML; (seam to the Zod catalog)
      create-project.ts               # write projects/<name>.yml (name·repo pointer·setup·render/deploy); safe-name + maxNameLength, refuse duplicate (exclusive create), validate before write; never writes content
      repo-state.ts                   # GitStatusPort (clean/dirty/conflicted) + RepoAccessPort (ok/unauthorized/missing) — injectable ports; isRegistryPath()
    server/
      serve.ts                        # serve from the local process over an injectable ServerBinding (default node:http; Nitro/h3 binds here); routes → renderDashboard / createProject / openProject(WS); returns ServedDashboard
      port.ts                         # DEFAULT_DASHBOARD_PORT=7017 + walk-forward findFreePort (DEFAULT_MAX_PORT_PROBES=50, options object), isPortFree
      access.ts                       # loopback-only bind (LOOPBACK_HOST) + per-session capability token (constant-time verify), localUrl() always on loopback; createSessionAccess(tokenBytes)
    render/
      render-dashboard.ts             # project the workspace model into RenderedView (route/title/tier/nodes); cached tier for list+settings, live tier for the project view; data-repo access badge; no iframe
      kit/
        catalog.ts                    # the closed, typed DashboardNode IR union + CATALOG manifest; isNodeKind/childNodesOf/walkNodes/assertNoIframe (the RenderEngine seam)
    console/
      relay.ts                        # the small Ever Zero-owned relay: PTY ↔ WebSocket byte stream (§67); trustworthy ConsoleStatus (sticky terminal states, disconnected, reconnect, refuse late attach); idempotent stop
      pty.ts                          # injectable PtySpawner (default childProcessSpawner: child_process pipes); spawn the agent loop (§39); lifecycle starting→live→exited/crashed; isTerminalPtyStatus
      wterm-client/
        index.ts                      # browser-side wterm wiring over structural WTermTerminal + WebSocketLike ports; encodeResizeFrame(); idempotent dispose; NO iframe
    auth/
      contract.ts                     # the vendor-free EverAuthAdapter contract (CurrentUser/GitHubToken/AuthError/AuthErrorReason); the in-package source of truth
      adapter.ts                      # DashboardAuth: session-caching, fail-closed consumer (guards at construction; never persists the token); hasResolvedUser/reset
      tokens.ts                       # AuthProviderRef wiring + everAuthAdapterFrom(resolvedProvider): adapt the resolved provider; fail closed (typed AuthError) when ops/token missing or non-string
  test/
    auth-adapter.contract.test.ts     # the EverAuthAdapter contract (null/unauthenticated, token-revoked surfaced distinctly)
    workspace.test.ts                 # resolve-workspace + read-registry + create-project (invalid-path, empty-state, registry-not-vault, duplicate)
    registry-schema.test.ts           # strict / no-secrets / ≥1 member rules
    repo-state.test.ts                # clean/dirty/conflicted + ok/unauthorized/missing
    console-relay.test.ts             # PTY↔socket byte relay + interrupted-state transitions + reconnect
    render-dashboard.test.ts          # IR projection of the three views; no-iframe; cache tiers
    server.test.ts                    # serve() over the fixture: views from YAML, loopback bind, openProject/createProject
    ui-command.test.ts                # runUiCommand happy/edge paths (non-blocking identity, --no-open)
    plugin-wiring.test.ts             # definePlugin contributes `0 ui`; vendor-free (no auth-vendor / private-hosted dep); manifest ↔ package.json parity
    improvements.test.ts             # the additive hardening seams (configurable options, guards, idempotency)
  fixtures/
    ever-workspace/                   # a sample workspace repo (ever.yml, team.yml, projects/acme-careers.yml, projects/docs-site.yml, .ever/guidance.md) for tests + quickstart
    not-a-workspace/                  # a dir with no ever.yml — the invalid-path edge case
  README.md                           # what @ever-zero/plugin-ui is + 0 add ui / 0 ui [path] / 0 remove ui

# NOT created here (separate repo / separate feature — listed so the boundary is explicit):
#   hosted platform  (one-app.ever.co, Clerk, Postgres, Trigger.dev, Stripe)   — §68/§69, OUT OF SCOPE
#   the auth-clerk-adapter package                                                           — §68, OUT OF SCOPE
#   the auth-betterauth provider internals (GitHub-OAuth handler + token store behind 0 login) — §63, interface only here
#   the Ink agent loop / 0 console itself                                                    — §39, feature 006

docs/specs/019-ui-plugin/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    ever-auth-adapter.ts              # the EverAuthAdapter TS interface the dashboard depends on
    workspace-registry.schema.ts      # Standard-Schema (Zod) for ever.yml / team.yml / projects/<name>.yml
    ui-plugin-surface.ts              # the @ever-zero/plugin-ui plugin contribution surface (0 ui command + console tools + relay)
```

Notes:
- The `kit/` assets in `@ever-zero/plugin-ui` are **kit-layer build inputs versioned with the kit**, not project facts (Constitution tech baseline) — they live in the *package*, never in any data/workspace repo (Principle 1, NFR-001). The shipped `kit/catalog.ts` is the typed `DashboardNode` IR; a dedicated `kit/assets/` directory (logos/base styles) is a kit-layer extension to add when real assets exist (see tasks T027/T046).
- `auth/adapter.ts` (`DashboardAuth`) consumes the `EverAuthAdapter` interface only; the Better Auth implementation lives behind `AuthProviderRef` (default `auth-betterauth`), and the Clerk implementation is injected by the hosted wrapper — the dashboard imports neither vendor (Principle 8, FR-012). The contract itself is owned in-package at `src/auth/contract.ts` and re-exported from `contracts/ever-auth-adapter.ts`.
- The shipped `ever` manifest in `package.json` uses the kernel's actual `EverManifest` shape (string token ids): `provides: []`, `contributes: ["ever.command"]`, `needs: { fs, net, secrets: ["GITHUB_TOKEN"] }`. The richer `UiPluginManifest` in `contracts/ui-plugin-surface.ts` (`contributes: { commands, consoleTools, relay }`, `dependsOn: ["AuthProviderRef"]`, `needs: { filesystem, network, process }`) is the **illustrative contribution-shape contract**; the dependency on `AuthProviderRef` is expressed at runtime via the token (the plugin `provides` nothing), and the GitHub-token / PTY needs map to the manifest's `secrets`/process scopes.

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §67/§68/§69/§71.5/§71.6/§72.8/Appendix L):

1. **Interim vs. pure-Ever Zero-app rendering** — §67 sanctions a web-framework first cut before the "no Next.js, no web framework" rewrite. Decide which this spec targets and how the interim keeps Principle 1 (no UI code in the data repo). (Resolves FR-017.)
2. **`EverAuthAdapter` contract shape** — the exact interface (`getCurrentUser()` + `getGitHubToken()`), error cases (unauthenticated, revoked token), and how it resolves through `AuthProviderRef` with `auth-betterauth` local (Appendix L.4, §68). One adapter per deployment, no `/api/auth` collision.
3. **PTY relay design** — the small Ever Zero-owned relay between the Ink process's PTY and the wterm WebSocket; reconnection/interrupted-state semantics; what runs the byte stream (§67). Local process vs. hosted durable job boundary.
4. **`ever-workspace` registry schema** — the precise shapes of `ever.yml`, `team.yml`, and `projects/<name>.yml` (name · repo pointer · inferred setup · render/deploy config) and the `.ever/` guidance+state layout (§67/§71.5).
5. **`0 ui [path]` resolution + invalid-workspace behavior** — implicit cwd / `.` / explicit path; what happens when the target is not a valid `ever-workspace` (error / offer-to-init / refuse). (Resolves an Edge Case / clarification.)
6. **Local server: port + access control** — default port (the doc shows `localhost:7017`), conflict handling, concurrent instances, and the localhost-bind/token-gating of the dashboard + PTY socket (NFR-008). (Resolves two clarifications.)
7. **Dashboard-as-Ever Zero-app render path** — how the surface projects from workspace data through json-render + the `@ever-zero/plugin-ui` kit, over the same tiers/cache (§67), and how it stays bi-modal and crawlability-scoped for a local authenticated tool (NFR-009).
8. **Create-project / project↔repo flow** — writing a registry entry that points at a *separate* data repo without copying content (FR-007); the create vs. import seams (the hosted wizard of §71.6 is out of scope, but the local create path writes the same registry).

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §67/§71.5 as TS-ish interfaces: `Workspace` (`ever.yml`), `Team` + `Member`/`Role` (`team.yml`), `ProjectRegistryEntry` (`projects/<name>.yml`: name · data-repo pointer · inferred setup · render/deploy config), `ProjectDataRepo` (linked, not contained), `StreamedConsoleSession` (PTY ↔ socket), and `EverAuthAdapter` identity, with validation rules (registry-not-vault, project↔repo separation, secrets-never-in-YAML, single-team-locally).
- **`contracts/`**:
  - `ever-auth-adapter.ts` — the typed `EverAuthAdapter` interface (`getCurrentUser` + `getGitHubToken`) the dashboard depends on, plus its error cases.
  - `workspace-registry.schema.ts` — Standard-Schema (Zod) for `ever.yml` / `team.yml` / `projects/<name>.yml`, validating the registry-not-vault rule (no project content fields).
  - `ui-plugin-surface.ts` — the `@ever-zero/plugin-ui` plugin contribution surface via `definePlugin`: the `0 ui` command + console tools + the wterm relay, and the `AuthProviderRef` dependency.
- **`quickstart.md`** — how a developer exercises the feature once built: `0 add ui`, point `0 ui ./fixtures/ever-workspace` at a sample repo, see the project list / New-project / settings rendered from YAML (no DB), create a project and watch a `projects/<name>.yml` entry appear (content in its own repo), open a project and verify the streamed wterm console with selection/copy/find, confirm a teammate clone shows the same dashboard, then `0 remove ui` and confirm the core still works.

## Complexity & Risks

- **Principle 2 phasing risk (the load-bearing one).** §67 explicitly allows an interim web-framework cut "to ship" before the pure-Ever Zero-app rewrite. The risk is that the interim version smuggles UI code into the data/workspace repo (violating Principle 1) or hardens into a bespoke web app that never gets rewritten. Mitigation: even the interim must keep all UI code in the `@ever-zero/plugin-ui` *package*, never the workspace repo; the FR-017 clarification must record the target and, if phased, the rewrite trigger. This is the single biggest design decision here.
- **Streamed console liveness.** The PTY↔WebSocket relay must reflect process exit/crash and dropped browser connections rather than appearing frozen (Edge Case). wterm is a generic byte-stream client; the *relay* owns reconnection and interrupted-state signalling. Getting this wrong makes the project view look broken.
- **Auth-adapter boundary integrity.** FR-012/NFR-004 demand the dashboard import *no* auth vendor — only `EverAuthAdapter`. The risk is a Better-Auth or Clerk type leaking into `@ever-zero/plugin-ui`. Mitigation: contract test that `@ever-zero/plugin-ui` compiles with a stub adapter and has no vendor dependency in its `package.json`; the two backends never run together (one `/api/auth` per deployment).
- **Open-core boundary.** NFR-007: the local experience must not depend on `platform`. Risk: pulling a hosted-only helper (Trigger.dev relay, Postgres, Clerk) into the plugin. Mitigation: the plugin's `package.json` may not depend on any hosted package; the relay is the *local* process variant only.
- **Six genuine `[NEEDS CLARIFICATION]` items (doc gaps, still routed to Governance; each now has a shipped provisional default behind a seam — see spec.md Clarifications):**
  - *FR-017* — interim web-framework cut vs. pure-Ever Zero-app end state vs. phased. **Shipped: pure-Ever Zero-app IR render path** (no web framework, no UI code in the data repo); `RenderEngineRef` streaming is the remaining seam. (FR-018.)
  - *Edge / FR-002* — behavior when `[path]` is not a valid `ever-workspace`. **Shipped: clear typed error with guidance** (`WorkspaceResolutionError`). (FR-020.)
  - *Edge / FR-013* — is `0 login` a hard prerequisite, or prompt. **Shipped: prompt, do not hard-block** (read-only views still serve). (FR-022.)
  - *Edge / NFR-008* — port-conflict + concurrent-instance + access-control/binding. **Shipped: loopback-only + per-session token; default `7017` walk-forward**. (FR-023, NFR-010.)
  - *NFR-009* — crawlability scope for a local authenticated tool. **Shipped: stable internal routes; public crawl out of scope pending the ruling.**
  - *Roles vocabulary* — §67 says "members + roles" without enumerating. **Shipped: `owner | admin | member`** in `team.yml` (closed set); cross-team RBAC stays hosted-only. (data-model `Role`.)
- **json-render churn (Appendix L.5).** When rendered as an Ever Zero app, the dashboard's kit catalog rides json-render (~v0.19, pre-1.0). Pin versions and wrap behind the `RenderEngine` adapter so churn is absorbed in one place — same mitigation the doc prescribes framework-wide.

## Progress

_(Updated to reflect the shipped `packages/plugins/ui`; all 85 unit/contract/integration tests pass — `vitest run`.)_

- [x] Spec read; all FR/NFR traced to design-doc sections (§67/§68/§69/§71.5/§71.6/§72.8/CLI p.85/Appendix L)
- [x] Phase 0 research complete (`research.md`) — 8 decisions with rationale + alternatives
- [x] Constitution Check passed (Principles 1, 2, 6, 8, 9 explicitly honored; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `EverAuthAdapter` contracted; `@ever-zero/plugin-ui` proven vendor-free (no auth-vendor import; no hosted dep) — asserted by `plugin-wiring.test.ts`
- [x] `ever-workspace` registry schema enforces registry-not-vault (no project content fields) + project↔repo separation — `registry-schema.test.ts` / `workspace.test.ts` (hand-rolled validators; Zod catalog is the swap seam)
- [x] Dashboard rendered from workspace data into the typed `DashboardNode` IR — no UI code in any data/workspace repo (Principle 1); `RenderEngineRef` streaming wiring is the remaining seam (TODO M2)
- [x] Streamed console relay reflects interrupted/dropped state; trustworthy status proven by `console-relay.test.ts`; wterm client is a DOM-terminal port; no iframe anywhere (`render-dashboard.test.ts` + `assertNoIframe`)
- [x] `0 add ui` / `0 remove ui` lifecycle: the `0 ui` command is contributed via `definePlugin` on `CommandPoint`; core unchanged when absent — `plugin-wiring.test.ts`
- [~] Six `[NEEDS CLARIFICATION]` items: each now has a **shipped provisional default** encoded behind a documented seam (see spec.md Clarifications); still **routed to Governance** for a final ruling

Remaining seams (TODO M2, all behind stable seams — non-blocking): wire `RenderEngineRef` (json-render + Solid) to stream the IR; provide the Nitro v3 `ServerBinding`, the node-pty `PtySpawner`, the isomorphic-git `GitStatusPort` + Octokit `RepoAccessPort`, and the `createWtermTerminal(container)` browser factory; optionally swap the hand-rolled validators for the shared Zod-via-Standard-Schema catalog.
