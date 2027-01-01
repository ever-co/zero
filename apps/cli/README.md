# `0` — the Ever Zero CLI

> **Package:** `ever-zero-cli` · **bins:** `0`, `zero`, `ever-zero` and `ever-zero-cli` (all `./dist/bin/run.js`) · oclif-based.
> Build from source using the [getting started guide](../../docs/getting-started.md). The scaffolder
> creates a data repo and `0` teaches it. The entry handles bare `0` directly to avoid the
> `SINGLE_COMMAND_CLI` MODULE_NOT_FOUND warning — see `src/bare.ts`.
> The published package carries an `oclif.manifest.json` (written by `prepack`, removed by `postpack`,
> see `scripts/oclif-manifest.mjs`), so `0` starts without importing every command module: `0 --version`
> took 1.7-2.8 s instead of 6-7 s. A development build has no manifest, so new commands appear at once.

Run `0` from an empty folder in an interactive terminal to start guided setup.
In PowerShell use `zero`. From a source checkout, run `node` with the absolute
path to `scripts/zero.mjs` while in the empty folder. The prompts collect your
choices and create a local Git commit in that folder. Ctrl-C during the prompts
cancels setup before any files are written.

With redirected input or output, or when `CI` is set, the empty-folder command
prints JSON and leaves the folder unchanged. Run `0 init` for in-place setup
without prompts. A content-only folder still gets a read-only hint.

In an existing Next.js or Astro app, run `0` (`zero` in PowerShell) in a terminal.
Choose **a** to add `.ever/` and `ever.yml` in one commit, creating a local Git
repository if needed. **b** shows how to start a source migration with a separate
destination. **c** points to `0 shadow --help` for traffic observation from an
initialized repo. Neither choice starts a migration or contacts an origin.
Press Enter or Ctrl-C to cancel. In CI or with redirected input or output, you
get the three choices as JSON and the app stays untouched.

The `0` binary: conventional verbs (oclif) + the teaching commands + the Ink agentic console. It
carries **no model vendor** — every teaching/loop/why intent reaches the model through the resolved
`AgentProvider` the kernel hands the runtime (Constitution Principle 8). Nothing here writes code to
the data repo (Principle 1): the review surface is the **rendered page, not a patch**.

## Running the CLI from source

After `pnpm install` and `pnpm build`, run `node scripts/zero.mjs --help` from the
repository root. The CLI package defines `0`, `zero`, `ever-zero` and `ever-zero-cli` as aliases
for the same entry point. The examples below use `0` as shorthand. `ever-zero` is the name the [Ever router](https://github.com/ever-co/cli) looks for when you
type `ever zero …` or `ever 0 …`.

In PowerShell a bare `0` is a number, so `0 build` is a syntax error there: type `zero build` or
`ever 0 build`.

With a tool-capable provider, try the [page tool](../../docs/specs/006-cli-console/quickstart.md#try-the-page-tool)
in the interactive console. For a new home page, check that the proposed
path is `content/index.md` before approving the write.

## Runs with no model key (offline provider) — IMPLEMENTED

`0` is **demoable creds-free**: bare `0` opens the console and drives turns even when **no model
credential is configured**. The kernel resolves `@ever-zero/provider-ai-sdk`'s `MaybeOfflineAgent`, which
probes the gateway credential **once** (a by-name `SecretHandle`, then the ambient `AI_GATEWAY_API_KEY`
env) and delegates:

- **credential present** → the real AI SDK path (`AiSdkAgent`) — **activates when `AI_GATEWAY_API_KEY`
  (or a granted secret handle) is set**, unchanged from before;
- **credential absent** → the deterministic `OfflineAgent`, which synthesizes a **schema-valid**, clearly
  labelled DEV/OFFLINE `Output` (every plan is stamped `meta.offline = true` with an `offlineNotice` in
  provenance — *never* a real inference, never production).

The selection is additive and memoized (the request path never re-decides). Operators/tests can force
it with `mode: "auto" | "online" | "offline"` or the `EVER_AGENT_OFFLINE` env (`1`/`true` ⇒ offline,
`0`/`false` ⇒ online); forcing **online** with no credential restores the prior fail-loud behavior
(the real call surfaces the typical gateway/secret error). Bare `0` with **no** agent at all still
**degrades gracefully** (a non-crashing `TurnResult` carrying the "no model resolved" notice,
`degraded: true`) rather than crashing (Principle 8); a caller may opt back into the hard throw with
`submit(..., { throwWhenNoAgent: true })`.

### Select a local model for CLI commands

Install the local provider in the project. Its selection survives a new CLI
process, including when another model provider is installed. Use the model
ID that the server lists at `GET /v1/models`.

```yaml
plugins: ["@ever-zero/provider-ai-local"]
agent:
  provider: provider-ai-local
  model: { vendor: local, name: model.one }
  local:
    baseURL: http://127.0.0.1:8080/v1
```

With a local provider that supports exact IDs, put `modelIdFormat: name`
under `agent.local` if the server advertises `model.one` instead of
`local/model.one`. A profile can override these settings. Only loopback
hosts allowed by the plugin are eligible. `EVER_AGENT_OFFLINE=1` keeps the
CLI offline even when a server is configured.

For a server requiring a key, set `agent.secretRef` to the **name**
`LOCAL_AI_API_KEY` and provision it in the secrets backend. Set
`EVER_LOCAL_AI_BASE_URL` in the launching environment to the same loopback
URL. Without a matching URL the CLI stays offline. Omit `secretRef` for a
server that accepts requests without credentials.

## Startup self-update offer — IMPLEMENTED

When you open the interactive **bare `0`** console in a real terminal, `0` quietly checks whether a
newer `ever-zero-cli` is published and, if so, offers to update:

```
A newer 0 is available (0.1.14 → 0.1.15). Update now? [Y/n]
```

- **yes** → runs `npm install -g ever-zero-cli@latest` and restarts `0` in place so you land on the new
  version (if it can't restart automatically, it prints "run `0` again"); if the global install fails
  (e.g. a permissioned prefix), it prints the manual `npm install -g ever-zero-cli@latest` command and
  continues.
- **no** → skips and drops you straight into the console as before.

It is deliberately unobtrusive and safe for automation:

- **interactive TTY only** — never prompts in CI, piped/one-shot runs, or the hosted/relayed console
  (a one-shot verb's machine-readable JSON is never touched);
- **throttled** to at most once per 24h via a per-user cache (`$XDG_CACHE_HOME`/`%LOCALAPPDATA%`/
  `~/Library/Caches` → `ever/update-check.json`), so it neither nags nor slows every launch;
- **fail-safe + offline-tolerant** — the version probe (`npm view ever-zero-cli version`, honoring your
  configured registry/`.npmrc` auth) has a short timeout and any failure silently skips the offer; it
  never blocks or crashes the console boot;
- **opt-out** with `EVER_NO_UPDATE_CHECK=1` (and `CI` is honored as a skip).

## Deployment-lifecycle ops verbs (Vercel-parity)

Your `vercel` muscle memory ports with zero translation. The load-bearing invariant: **promote and
rollback re-point an alias at an existing immutable render — there is no rebuild on that path** (§62).

| Verb | What it does |
|---|---|
| `0 dev [--port=<n>] [--no-port-fallback] [--no-instant-home]` (alias **`0 serve`**) | Run the renderer locally with a live preview URL (default port `3000`). **Progressive instant home (spec 030) is ON by default:** the **HOME** route is rendered + served the moment it resolves — the preview URL is live in seconds — and the rest of the site map is **enqueued to a creds-free background tail** that fills the routes in *after* the URL is live (a still-building route serves a crawlable skeleton, never a 404). `--no-instant-home` renders the whole site up-front before serving (the historical behavior). **Auto-falls-back to the next free port** when the requested one is in use (`--no-port-fallback` fails instead); under `--json` it **flushes a `listening` line carrying the real `previewUrl` as soon as the server binds** (not buffered until exit). Emits the deterministic dev **plan** (routes served, development-env model, env refs by name) even before the live server is up. **Honors the author's `output:` mode + the opt-in render plugins declared in ever.yml `plugins:`** — `output: app:rsc` with `@ever-zero/render-react` serves the React lowering, `output: mobile` with `@ever-zero/render-mobile` serves the mobile shell's web build (the active mode is surfaced as `outputMode` under `--json`); the default (no opt-in renderer) is byte-identical inert HTML. |
| `0 targets` | **Read-only, creds-free** listing of every registered output target (`output:` modes) + how interactive each lowers (hydration) + its author-visible **maturity** (FR-013, §61 "honest status per target"). Enumerates the kit defaults (`site`, `app:islands`) **plus the opt-in renderers declared in ever.yml `plugins:`** — `@ever-zero/render-react` adds `app:rsc` (experimental), `@ever-zero/render-mobile` adds `mobile` (pragmatic-first). Machine-readable so a driving agent can discover the available targets (FR-030). |
| `0 build [--target=<env>] [--no-bake] [--local-bake]` | Snapshot the data repo into an immutable render under `ever.output/`. Emits the deterministic build **plan** (routes the render would produce, resolved target, per-env model, env refs by name, any existing render) **and** runs the live bake (the `@ever-zero/deploy-node` Nitro bake when installed; a dependency-free local bake otherwise). `--no-bake` emits the plan only; **`--local-bake`** (or `EVER_BAKE_LOCAL=1`) forces the dependency-free **standalone web-standard `fetch` bundle** even when the Nitro toolchain is installed. |
| `0 deploy [--prod] [--prebuilt] [--target=<env>] [--ref <ref>]` | Deploy via the resolved DeployTarget. Default **preview**; `--prod` for production; **`--prebuilt`** ships the existing `ever.output/` render **without re-rendering**; `--target` selects an environment; **`--ref <branch|pr:N|refs/…|sha>`** picks the git ref (on Ever One a preview gets its own host, `<project>-<ref>.sites.example`; without `--ref` an Ever One preview uses the CI PR ref, the CI branch, then the checked-out branch). Surfaces the deterministic deploy **plan** on its `plan` field even when **no target resolves** (a creds-less CI still gets a reviewable plan + a clear "no target" reason — never a silent fake). |
| `0 promote <id>` | **Re-point** production at an existing render — **no rebuild**. Re-enables production-domain auto-assignment. `0 promote status` reports the pending re-point. |
| `0 rollback [id]` | Instant revert by re-pointing at a prior render — **no rebuild**. Bare reverts to the previous production render; reports *"nothing to roll back to"* on first deploy. Undoing a rollback is `0 promote`. |
| `0 logs [--follow]` | Stream **provenance-rich** render traces (model/version/seed + cache-hit) — strictly richer than `vercel logs`. With a logs provider, `--level --source --since --until --project --limit` filter the store and `--degraded` / `--no-degraded` keep only degraded / clean entries (050 FR-028). |
| `0 inspect <id> [--logs]` | One deployment's metadata: render, routes, tier mix, resolved providers, source commit; `--logs` adds the build log. |
| `0 deployments [--env] [--project] [--limit] [--json]` (alias **`0 list`**) | **Read-only, creds-free** enumeration of the recorded deployment **events**, newest-first (049). Every `0 deploy` records a row (`queued → ready\|error`, best-effort — a persist failure never fails the deploy) into the local `ever.output/deployments.json` **DeployStore**; each row shows **two distinct axes**: the build lifecycle `status` AND the url state (a real url when known, else an honest `pending (<reason>)` — never fabricated). Empty history ⇒ exit 0 + *"no deployments yet"*; no provider ⇒ a clear *"not configured"* note. A hosted target's durable provider replaces the local default behind the same `DeploymentsProviderRef` (`ever.deployments`). See `docs/specs/049-deployments/quickstart.md`. |
| `0 env <ls\|add\|update\|rm\|pull\|run>` | Env-var **references by name** + per-environment **model** scoping across `production`/`preview`/`development` (cheap local model in preview, hosted in prod). `env pull` writes a local env file; `env run -- <cmd>` injects **without writing to disk**. `run`/`pull --resolve` decrypt through the **selected secrets backend** (051 `secrets.provider: <id>`) when one is selected, else the creds-free local dev store. The documented handle forms resolve too: `secret:NAME` → the selected backend, `env:NAME` → process env, `@name` unchanged. |
| `0 secret <ls\|set\|rm\|get\|descriptors> [<NAME>] [<value>] [--project] [--env]` | Manage secret **VALUES** in the ONE resolved secrets backend (051 — `SecretsProviderRef`, token `ever.secrets`; boot chain: plugin winner > host option > env). **Additive to `0 env`**, which manages by-name *references*. `ls` lists names + metadata only (**never values**); `get` on a **write-only** backend (e.g. GitHub Actions Secrets) reports the limitation honestly — never a fake value; a backend lacking a capability fails with a typed `capability-unsupported` message; `descriptors` prints the value-free `SecretDescriptor[]` form model. Backends: `ever` (creds-free OSS sealed local store, full CRUD — the default-eligible selection), `github` (write-only), `doppler` (full CRUD), `ever-one` (a project hosted on Ever One — names, set/rm, and values by name where Ever One exports them: an admin/owner with a `project:secrets` key, for `secret:NAME` references; bundled with `0`). |
| `0 login [--host] [--scope <s>…]` | Sign in to **Ever One** (one-app.ever.co, or `--host` / `EVER_ONE_HOST` / the last login's host) with the OAuth **device grant**: prints a URL + code to confirm in a browser, then keeps the API key Ever One mints **per host** in the owner-only credential store (`EVER_CONFIG_DIR` or `~/.ever/credentials.json`) — reported only by name (`@ever-login-<host>`), never in `ever.yml`. Scopes: `project:read project:deploy github:token`, plus e.g. `--scope project:secrets` to read secret values locally. https only (loopback may be http). In CI (`CI` set) it reports `pending` with a hint instead of polling: set `EVER_ONE_TOKEN` there. |
| `0 ui` (hosted) | When Ever One runs `0 ui` it sets `EVER_UI_TOKEN` (≥ 32 URL-safe chars), optionally `EVER_PROJECT` and `PORT`. The dashboard then serves **only its JSON API**: token-gated, every request narrowed to the one project in `x-ever-project` (project pages only), no HTML, no client assets and no console sockets. The token is never printed and is removed from the environment before anything else starts (R73/R101). `PORT` is bound exactly. Ever One does not call this yet: it calls the deployed site, whose runtime does not mount the dashboard API. |
| `0 logout [--host]` | Forget the stored login for the host. Ever One keeps the key valid until it expires — revoke it under Account → API keys to end it now. |
| `0 whoami [--host] [--project <slug>]` | Who the key belongs to: user, workspace, role, scopes, expiry (`GET /v1/ever-auth/whoami`). `EVER_ONE_TOKEN` (a CI secret) wins over the stored login. |
| `0 link` | Bind the local data repo to a hosted project. Signed in to Ever One, `--project <slug\|id>` is checked against your workspace and bound **by slug** with `target: ever`; with no `--project`, a one-project workspace binds it and a larger one lists the slugs. |
| `0 pull` | Pull project settings + env references into config — **distinct** from `0 env pull`. A repo linked to Ever One (`link.target: ever`) with a key pulls them from Ever One (`GET /api/projects/settings`, references by name only). |
| `0 domains <ls\|add\|rm\|verify\|attach\|detach> [<domain>] [<project>]` | Manage **existing** custom domains (052 — BACKED by the resolved `DomainsProvider`, token `ever.domains`): `add` begins tracking + returns the DNS challenge to publish (no registrar call, ever); `verify` re-checks it against **real** DNS (pollable; never fabricated); `attach`/`detach` record verified names on projects (metadata only; the project defaults to the `0 link` binding). Works **creds-free** out of the box via the local default store (`.ever/domains.json`); an explicitly-selected-but-missing `domains.provider:` fails on the typed not-provisioned path. |
| `0 alias <deployment> <domain>` | Attach/move a custom or preview URL onto a deployment. |
| `0 plugin <list\|enable\|disable\|config> [<name>] [--layer] [--options]` | Per-project plugin **administration** over the ONE shared `@ever-zero/plugin-admin` seam (053): `list` is the manifest-only (**no-exec**) census — category/kind/enabled/layers/needs per installed plugin, with `enabled` derived from the **selection surface**, never the descriptive `plugins:` list; `enable` writes a provider's selection layer (**one wins per ref**, prior winner reported) or adds an extension token (**accumulating**); `disable` clears activation **without uninstalling** (deactivate ≠ uninstall — `0 remove` owns that); `config` validates `--options '<json>'` against the plugin's `configSchema` **before** writing the generic `plugins.<name>.options` block (schemaless ⇒ written + flagged `unvalidated`; a secret-shaped **value** is refused — bind by NAME). Every write reports its `RestartRequirement`: changes apply on the **next kernel boot** (no hot-toggle, §75.3). |

Every CI ops verb is **deterministic**: exit code, machine-readable output (one JSON line per run;
`--json` is accepted wherever Vercel offers it), never a prompt (§70.3). `apps/cli` depends on the
`DeployTargetOps` **interface** only — the resolved provider holds the host-specific
re-point/stream/domain calls (Principle 8).

### Opening the preview

Open the `previewUrl` from `0 dev` in your browser. If your first page is
`content/hours.md`, the preview serves it at both `/` and `/hours`. An explicit
`content/index.md` takes precedence at `/`. The preview uses the same home
selection with `--no-instant-home`. Other unknown paths still return 404.

`0 build` includes the text of plain Markdown files under `content/` and
`pages/` in the generated HTML. For example, after teaching the site its
opening hours with `0 fact`, run `0 build` and start the generated server
with `node ever.output/server/index.mjs`. The first page in the route plan
also serves as the home page if it is plain Markdown and there is no index.
The extra copy at `/` does not count as another authored route.
It inherits the original page’s JSON and Markdown mappings when available,
so a server that supports content negotiation can serve both URLs alike.

This works offline with the default build and `--local-bake`. The Markdown
renderer escapes raw HTML and leaves out the preview reload script. Pages
with front matter, MDX, collection records and other structured files keep
their existing build behavior. `--no-bake` prints only the plan.

### Bi-modal by default — "one source, every audience" (P7)

`0 dev` and `0 build` bundle the **first-party OSS agent surfaces** (`@ever-zero/proto-rest`,
`@ever-zero/llms-txt`, `@ever-zero/proto-mcp`) so an Ever Zero site is **bi-modal straight from the `0` binary** — no
`0 add`, no credential. From the SAME content scan the verbs use for routes, a single Standard-Schema
data definition is derived (`src/ops/serve-surfaces.ts#buildDefaultSurfaces`) and every surface is
projected from it through the EXISTING conflict gate (`resolveContributions`):

- direct surface paths are served (no longer 404): `/api` + `/api/openapi.json` + `/api/<collection>`
  (REST/OpenAPI), `/llms.txt` + `/llms-full.txt` (Markdown for agents that read), `/mcp` (MCP for
  agents that act);
- on an existing HTML route, the `Accept` header negotiates the audience — `application/json` serves
  the same grounded fact as REST JSON, `text/markdown` as the llms index. The default `Accept:
  text/html` (and a browser's `text/html,…`) returns the human HTML **byte-unchanged**.

`0 build` records these responses for the default Node server and for `--local-bake`.
Both serve each recorded collection filter at its exact URL. An unknown filter returns
404. The discovery files and the MCP discovery response can ignore a query such as
`?source=guide`. Mapped pages send `Vary: Accept` so caches can distinguish formats.
An explicit `q=0` removes that format from negotiation. HTML remains the default.
`@ever-zero/proto-graphql` is **not** bundled by default — it stays opt-in (OSS-only-defaults). A
content-free repo yields no surfaces, preserving the historical HTML-only behavior exactly.

### Creds-free op plan / live split (FR-030, NFR-010)

Every ops verb that can run without live credentials (`build`, `dev`, `deploy`, `link`, `pull`)
separates a **deterministic, side-effect-free op plan** from its live half. The plan — the routes a
render *would* produce (a cheap no-model content scan), the resolved deploy-target name, the
per-environment model selection, the env-var references in scope (**by name only**), and the existing
immutable render for the environment — runs **identically for self-host or hosted** and never prompts,
so a creds-less CI environment still gets a reviewable plan and another agent can drive `0` headless.
The live half (mint a token, upload bytes, re-point an alias, start the dev server) is the resolved
provider's and is marked `TODO(infra)` where the credentialed backend is not yet wired — never silently
faked. The plan is assembled by `buildOpPlan` (`src/ops/plan.ts`); `0 pull`'s analog is
`DeployOps.pullPlan` (the binding + env refs in scope).

### Serve a prebuilt preview locally

Use the same environment for both commands. The build defaults to
`development` and deployment defaults to `preview`.

```sh
0 build --target preview
0 deploy --target-type node --prebuilt
```

A successful build in the default output folder records the environment
and a digest of `server/` and `public/` in `ever.output/manifest.json`.
This works with the default baker and `--local-bake`. The Node target starts
a checked copy of those files on loopback. Editing content after the build
leaves this preview unchanged. Rebuild to serve an edit.

A new build replaces the working bundle, including when you change
environments. A missing render or changed output fails before the local
server starts. Use trusted build output only, as the server entry runs
locally. Hosted Git deployments still build from the selected ref.

## `0 add <name>` — catalog-resolved install (IMPLEMENTED)

`0 add` resolves through **`@ever-zero/catalog`** and dispatches by **kind** (027-agentic-primitives §72.8):

- a catalogued **SKILL** (`0 add query-postgres`) → `@ever-zero/catalog`'s **`installSkill`** writes the
  open-format `SKILL.md` into **`.ever/skills/<name>/`** as a FACT (Principle 1). This is **REAL**:
  it resolves the catalog row, validates the level-1 manifest, and writes idempotently (skip-if-present
  unless `--force`). The **level-2 body + level-3 bundled files** are fetched from the skill registry —
  the one remaining seam, surfaced as `bodyPending: true` and tagged `TODO(M2)` in the SKILL.md stub;
  the installed folder is a valid Agent-Skills artifact the moment it lands (NFR-008).
- otherwise a **PLUGIN** package → the friendly short name resolves via the catalog's curated
  `resolveCatalogPackage` map (`ui` → `@ever-zero/plugin-ui`, `mcp` → `@ever-zero/proto-mcp`, `rest` →
  `@ever-zero/proto-rest`, `ai-sdk` → `@ever-zero/provider-ai-sdk`, …; unknown names fall through to the CLI's
  `ever-plugin-<name>` convention). The package is wired into `ever.yml` `plugins:` as a **reviewable
  data diff** (REAL). Installing the resolved package into `node_modules` so the kernel discovers its
  manifest on next load is the package-manager half, marked `TODO(M2)` — never silently faked.

The package install pins the **`latest`** dist-tag (`npm install <pkg>@latest` / `pnpm add <pkg>@latest`)
so re-running `0 add` on a package that is already present **UPGRADES** it rather than reporting "up to
date" and keeping a stale copy — a real bug that previously stranded a project on an older, broken plugin
build (the ever.yml `plugins:` entry stays the bare, unversioned name). Pass a spec that already carries a
version or tag (`@ever-zero/plugin-ui@0.2.0`) and it is honored verbatim.

`0 add` also **roots the install at the project**: if the repo has no local `package.json`, a minimal
private one is created first (reported as `manifestCreated: true`) so the package lands in
`./node_modules` — the ONLY place the kernel discovers plugins. Without this, an Ever Zero repo nested under an
unrelated parent `package.json` (a monorepo, or a `0 init` run inside an existing project) would have the
package installed into the *parent's* `node_modules`, leaving bare `0` on the offline floor despite a
"successful" install. An existing `package.json` is never modified.

`0 remove <name>` cleanly reverses the ever.yml half. `0 add` requires an Ever Zero repo (`0 init` first) and
exits non-zero otherwise.

## Agent-surface verbs (042-cli-agent-verbs)

Four **additive** author-facing verbs — each a **thin affordance** over machinery the framework
already owns (037 materialization, the skills registry/catalog, the kernel boot resolution `0 check`
computes, the 036 layout resolver). They own only parsing/help, honest reporting, the blank-`SKILL.md`
scaffold, and **pure delegation** through `src/ops/agent-verbs.ts` — no new package (CON-001), no
second engine/registry/resolution path (NFR-001). Targets/runtimes are **opaque ids** (native-generic;
no product names). The machine envelope validates against the vendored
`src/ops/agent-verbs.schema.json` (authoritative copy: `docs/specs/042-cli-agent-verbs/contracts/`).

| Verb | What it does |
|---|---|
| `0 export <target> [--out] [--commit] [--seed] [--json]` | **Front door to 037**: materialize the agent for an opaque `target` via the resolved provider; write a build artifact **OUTSIDE the data repo** (default `.ever-build`; an `--out` inside `.ever/` is rejected typed `io`) + an **honest** per-element fidelity report. The verb owns **no** codegen — strategy (`deterministic`/`ai`/`copy`) + the gate verdict come **solely** from 037. An artifact is born **`Untrusted`** and never marked-trusted here (Principle 6). Unknown/unavailable target ⇒ typed `unknown-target`/`target-unavailable` (lists available targets); a gate failure ⇒ typed `gate-blocked` — never green-on-failure. |
| `0 skills <list\|info <id>> [--json]` | **Read-only** inspection of the skills resolved across the layout, plugin `SkillPoint` contributions, and the catalog — deduped with **honest provenance** (`source: layout\|point\|catalog` + origin path). `info <id>` shows one skill's manifest + provenance + allowed tools; unknown id ⇒ typed `unknown-skill`. Writes nothing. |
| `0 providers list [--json]` (alias **`0 adapters`**) | **Read-only** mirror of boot-time resolution: every resolved seam → winning impl id (+ `isDefault`), the active runtime (035), the resolved materialize winner (037). A seam selected in `ever.yml` but not bound is reported **selected-but-unresolved** (named, with a reason) — never invented or omitted. Resolves nothing differently from a real boot. |
| `0 new <skill> [--title] [--description]` | Scaffold **one** blank Agent-Skills `SKILL.md` into the 036-resolved skills location (default `.ever/skills/<id>/SKILL.md`) — **FACTS/MD only, never code** (Principle 1). Validates the kebab-case id (`invalid-id`), refuses to overwrite (`skill-exists`, never clobbers), and appends one teaching-journal entry. Distinct from `0 add` (which **installs** an existing skill). |

Every verb returns the typed `AgentVerbResult` (exit `0` on success; a non-zero exit + a typed
`AgentVerbError.code` on failure) so the human view and the `--json` envelope project the **same**
facts (NFR-006) — a failure is **never** reported as success (Principle 5). Any target credential
`0 export` needs is referenced **by name** and resolved through `src/ops/secrets-provider.ts`; no raw
secret value ever appears in a verb's output or a scaffolded skill (Principle 9).

The full author-facing reference (examples, typed outcomes, the native code-free default, and the open
Governance items) lives at [`docs/cli/agent-verbs.md`](../../docs/cli/agent-verbs.md). A native-phrasing
guard asserts neither the surface nor that doc names any external product (NFR-007).

## Agentic-console primitives

Bare `0` opens the Ink console; tool calls execute through the **`ToolHost`** — the **one** path a
plugin/MCP tool, MCP prompt, or sub-agent reaches the agent. The host enforces the permission gate +
the PreToolUse hook path **and then executes** the guarded tool (`tool.invoke`) once the gate clears
(IMPLEMENTED): a read tool always runs; a write/build/deploy tool — or a hook `deny`/`ask`/`defer` — is
stopped *before* execution, and any produced `RepoEdit` is asserted **not-code** before it is surfaced
(Principle 1). The host re-gates against the *actually produced* edit, so the gate widens **doing**,
never **bypass** (NFR-004). The remaining interactive pieces — the Ink **input line** (keyboard →
slash/free-text → `submit`), the `prompt`-mode confirm dialog, and the PTY→browser stream relay — are
the `TODO(M2)` shell layer; the programmatic turn driver (`launchConsole().submit`) the keyboard loop
wraps is realized.

The post-2024 primitives Claude Code and Codex made standard, adapted
so they **teach a model and edit a data repo of facts, never code**:

- **`/plan` — the fifth permission mode** (`plan · read-only · accept-edits · prompt · bypass`).
  Plan mode produces a batched data diff + a single **preview link** (never an iframe) and **applies
  nothing**.
- **Sub-agents** under `.ever/agents/<name>.md` — own context window + a **scoped** tool set, managed
  by `0 agents <list|create>` / `/agents`, dispatchable as a `background:` worker by a loop/workflow.
  An agent cannot touch a seam its scope does not grant. Front-matter is validated against
  `agent-def.schema.json` (draft-2020-12); `0 agents list` is one-shot + deterministic (CI-safe), and
  `0 agents create` writes the agent file as a reviewable data diff. The schema additively accepts an
  optional `effort` field alongside `model`, and defaults `context: separate` / `background: false`.
- **`0 channels <list|inspect>`** — read-only, one-shot, creds-free listing/inspection of the inbound
  channel KINDS declared in `ever.yml`'s `channels:` block (038-channels, FR-017). For each generic
  kind (`http` | `chat-webhook` | `scheduled` — transport shapes only; **no messaging product is named**,
  CON-001) it prints the mount route(s), the network host(s) the out-of-band reply leg may reach, and the
  secret **NAMES** it needs — **names only, never values** (Principle 9). It surfaces existing config and
  binds **no** new inbound capability. The `channels:` block is validated by `0 validate` against the
  vendored authoritative schema (every kind's `auth:` walk is non-empty and **fails closed**; a literal
  secret value is rejected; `http`/`chat-webhook` declare a route; `scheduled` declares a cadence).
- **Console hooks** over the **existing** `@ever-zero/kernel` bus (`SessionStart`, `UserPromptSubmit`,
  `PreToolUse`, `PostToolUse`, `Stop`, `PreCompact`; registered under namespaced `console:<Event>`
  keys so they coexist with kernel lifecycle phases). A `PreToolUse` hook returns
  `allow | deny | ask | defer` and may modify input **before** the write executes, routed through the
  policy gate. When several `PreToolUse` hooks object to one write their decisions fold to the
  **most-restrictive** outcome (`deny > ask > defer > allow`), and even an `allow` is still subject to
  the active mode + the code-shaped-write rejection — a hook widens governance, never opens a bypass.
- **Named profiles** — `--profile <name>` applies a declarative overlay over `ever.yml` (project
  `.ever/profiles/<name>.yml` over user `~/.ever/profiles/<name>.yml`), honored by **any** verb and by
  the console; applied as a declarative deep-merge, never executable. Secrets stay **by name** — an
  overlay that inlines a literal secret value is actively **rejected** with a secrets-by-name error
  (the guard is exposed so an overlay can be validated independently of loading).
- **MCP prompts** — connected servers' prompts surface as `/mcp__<server>__<prompt>`.
- **`/rewind`** — rolls the **data repo + conversation back together** to a checkpoint (not
  conversation-only). It does **not** touch a deployed production alias (that is `0 rollback`).

Every primitive routes through the **one** permission model + the policy-before-execution gate — it
widens what the console can do, never what it may **bypass** (NFR-004).

## `0 why <url|artifact>` — provenance, read-only

`0 why` explains **provenance** and writes nothing (`requiresBoot` true so it can read the runtime
trace, but it never opens a Git/secrets write socket). It has two additive branches, discriminated by
the argument:

- **A render URL/route** (`0 why https://example.com/products/42`, `0 why /pricing`) — the existing
  branch: reads the most recent `GenerationTrace` and resolves its `SourceRef[]` grounding into
  provenance (which facts / skills / data-source produced the render, plus the data/model/kit triple).
- **A materialized artifact path** (`0 why .ever-build/agent/entry.ts`, spec `037`) — the new branch:
  reads the artifact's `Provenance` record in the fixed order **committed `@ever-generated` header →
  `.ever/state.json` → cache sidecar** and renders the target, strategy (`det`/`ai`), source facts,
  `seed`, `dataVersion`, model (if AI), the per-layer eval-gate verdict, and the `Untrusted`/`Trusted`
  status. An arg that carries a code-file extension or lives under the build cache (`.ever-build/`)
  routes here; a URL or a bare route keeps the render-trace path (`looksLikeArtifactPath` is the
  discriminator). This is how a generated build artifact is never a black box — what produced it,
  from which facts, with which gate result is always answerable, and the override is to drop a
  hand-written file (a user-authored file is never overwritten).

The materialization engine that produces those artifacts and provenance records is `@ever-zero/runtime`
(`src/materialize/`, behind `@ever-zero/core`'s `MaterializationProviderRef` seam); `0 why` only reads
them.

## Named memory verbs

- `0 init` — add the full `.ever/` skeleton (`instructions.md` + `state.json` + `kit/` + `journal/` +
  `evals/`) and a root `ever.yml` **in place** as **one reviewable commit**, leaving any existing app
  untouched. Routes through the **same** engine `initInPlace()` writer as `create-ever-zero` and bare-`0`
  choice (a), so the three on-ramps cannot diverge (FR-025). **Idempotent**: a repo that is already
  initialized is left untouched.
- `0 memory <edit>` — edit the durable guidance file directly (the explicit **escape hatch**; the
  default path is *teach, the model edits*). It still writes **data**, never code.
- `0 validate` — check the data repo against its schemas + flag stale/contradictory facts.
  **Read-only**: it never mutates the repo (`mutated: false`), and exits **non-zero** when it finds
  problems so it can gate CI.

The teaching journal under `.ever/journal/` is **ordered and replayable** (`0 replay`) — Ever Zero's memory
is ordered intent, not latest-state-only.

### `ever.yml` `layout:` — per-concept convention recognition (036)

The CLI is the **host** for layout recognition: it parses the OPTIONAL `ever.yml` `layout:` block and
threads the parsed map onto the kernel selection (`DeclarativeSelection.layout`) — exactly as it parses
`providers:`/`extensions:`. The **kernel never opens `ever.yml`** (FR-012). The always-on
`ProjectLayoutRef` resolver consults the map **once at boot** as the tier-1 `config` precedence input,
recognizing three conventions **as-is** with no file moving: `ever` (the `.ever/` tree, the default),
`repo-root`, and `filesystem` (an `agent/` subtree, recognized only when a runtime plugin is enabled).

```yaml
layout:
  instructions: SOUL.md                 # bare path
  skills: repo-root                     # named convention
  memory: .ever/memory/                 # exclusive single location
  tools: { from: repo-root, path: tools/ }
  knowledge: [".ever/", "knowledge/"]   # ordered UNION list (skills/knowledge only)
```

- **Additive / behavior-neutral**: an absent `layout:` block is a no-op for every existing repo
  (pure auto-detect with `.ever/` as the default). A present-but-empty `layout: {}` is a distinct
  no-op override map.
- **`0 validate`** structurally validates the block against the vendored authoritative schema
  (`@ever-zero/core`'s `layoutSchemaJson`): an unknown concept key, an unknown convention, an array on an
  exclusive concept, or a malformed `{from,path}` pair is rejected. The same shape is exposed as
  `validateLayout` for independent checks.
- Extraction is `layoutOverridesFromConfig` (alias `parseLayoutOverrides`): the closed concept set is
  forwarded; recognition stays **read-only** — the resolver never moves/renames/converts a file.

> There is intentionally **no `0 content update`** — the direct-edit escape hatch is now `0 memory`.

### `ever.yml` `compliance:` + `0 compliance` — native risk-tier governance (039)

The CLI is the **host** for the always-on native risk-tier governance **engine**: it parses the OPTIONAL
`ever.yml` `compliance:` block and threads the parsed policy onto the kernel selection
(`DeclarativeSelection.compliance`) — exactly as it parses `providers:`/`layout:`. The **kernel never
opens `ever.yml`** (Principle 1). The engine resolves the declared `risk_tier` **once at boot** into a
coordinated `GovernancePosture` (permission-mode default + gate disposition + audit + tool-scope + the
kill-switch) that the EXISTING gate + five-mode model + sub-agent scope **consume** — it selects and
tightens, never forks.

```yaml
compliance:
  risk_tier: high            # low | standard | high | critical  (absent ⇒ standard, FR-002)
  kill_switch:
    engaged: false           # the critical-tier kill-switch (toggled by `0 compliance kill/resume`)
    transportSecret: AUDIT_KILL_SWITCH_TOKEN   # a by-NAME reference (Principle 9 — never a literal)
  # frameworks: …            # OPAQUE pass-through reserved for 047-compliance-frameworks (not interpreted)
```

`0 compliance` is the operator face (one-shot, machine-readable, creds-free):

- `0 compliance` (bare) / `0 compliance show` — print the **resolved** tier + posture the kernel decided
  once at boot (it never re-decides) plus the kill-switch state.
- `0 compliance kill --reason <r>` — **engage** the critical-tier kill-switch: flips the ACTIVE gate to
  deny-everything (the existing `denyAllGate`) WITHOUT a redeploy, writes `compliance.kill_switch.engaged:
  true` as a **reviewable data diff** (never code, Principle 1), and emits an attributable
  `GovernanceEvent` (audited).
- `0 compliance resume` — **clear** the kill-switch (restore the tier disposition), audited.

- **Additive / behavior-neutral**: an absent `compliance:` block is a no-op for every existing repo — the
  engine still resolves the safe default tier `standard` at boot.
- **`0 validate`** structurally validates the block: an unknown `risk_tier` value is **rejected**, never
  defaulted or admitted (FR-016). Extraction is `parseCompliancePolicy`; the engine logic is the testable
  `compliance-ops` module (`describePosture`/`engageKillSwitch`/`resumeKillSwitch`), not the oclif shell.

### `ever.yml` `runtime.flue` — opt-in Flue runtime selection (044)

The CLI is the **host** for the OPT-IN Flue runtime (the `@ever-zero/plugin-runtime-flue` integration). It
recognizes the `ever.yml` Flue selection — `providers.agent: flue` or the top-level `runtime: flue`
sugar — and canonicalizes it into the kernel's `runtime:` selection layer (the kernel never opens
`ever.yml`, Principle 1). The OPTIONAL `runtime.flue` options block (`mode` / `sandbox` /
`deployTarget` / `commit_generated`) is validated (enums + the `deploy ⇒ deployTarget` rule) and
carried; `secrets:` map BY NAME (Principle 9). Extraction is `flueSelectionFromEverYml`
(`apps/cli/src/config/runtime.ts`).

```yaml
providers:
  agent: flue # opt-in; omit for the native default runtime
runtime:
  flue:
    mode: in-process # default; deploy | sdk are opt-in
    sandbox: ever # default node:vm; runtime = Flue local()
```

- **Additive / behavior-neutral**: a config WITHOUT a Flue selection is a no-op here (native default).
- The recognizer fails closed on an invalid `runtime.flue` block (surfaced at boot, never silently
  dropped); selecting Flue never silently falls back to native (CL-3, enforced in the plugin's
  `select` hook). The host does NOT depend on the `@ever-zero/plugin-runtime-flue` package.

## Slash commands (in the console)

Grouped by purpose (§39.1): **Teach** (`/fact`, `/correct`, `/forget`, `/prefer`, `/always`,
`/never`, `/tone`, `/learn`, `/connect`) · **Direct** (`/goal`, `/loop`, `/workflow`) · **Inspect**
(`/why`, `/sources`, `/diff`, `/undo`, `/review`, `/eval`, `/usage`) · **Operate** (`/preview`,
`/deploy`, `/mode`, `/plan`, `/agents`, `/compact`, `/context`, `/resume`, `/model`, `/effort`,
`/clear`, `/rewind`, `/memory`) · plus dynamically discovered `/mcp__<server>__<prompt>`.

### Registry guardrails

One registry spans built-in / plugin-contributed / user-defined / MCP-prompt commands, all
permission-gated. **Built-ins are unshadowable and unremovable** — a plugin/user/MCP contribution that
tries to register over a built-in name throws `BuiltinOverrideError`, and `unregister` is a no-op for
built-ins (non-built-ins may be removed). `/help` renders a deterministic, **register-grouped**
(teach → direct → inspect → operate) listing of every registered command — including plugin/user/MCP
contributions — read-only. A malformed `/name` is rejected with guidance and **never** falls through to
a free-text prompt.

The five permission modes are `plan · read-only · accept-edits · prompt · bypass`. The code-shaped-write
rejection (Principle 1) keeps a frozen default extension set (`DEFAULT_CODE_EXTENSIONS`) and accepts an
optional **widen-only** override (`PermissionGateOptions.codeExtensions`) that can only broaden what is
rejected, never weaken it; the historical `CODE_EXTENSIONS` export is kept as a `@deprecated` alias with
the identical value.
