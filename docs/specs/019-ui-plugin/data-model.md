# Data Model — @ever-zero/plugin-ui dashboard plugin (0 ui)

**Feature**: `019-ui-plugin` · **Plan**: ./plan.md · **Spec**: ./spec.md

The dashboard has **no database**. Its entire state is facts in a user-owned `ever-workspace`
Git repo (§67/§71.5). The "entities" below are therefore (a) the YAML registry files the
dashboard reads/writes and (b) the runtime objects the plugin holds in memory (the streamed
console session, the resolved identity). TS-ish interfaces describe the *shapes*; the
authoritative validators are the Standard-Schema (Zod) contracts in `./contracts/`.

Grounding: §67 (registry layout), §71.5 (the local flow), §69 (what is Apache-2.0), §72.8 (the
plugin's contributions). Constitution Principle 1 (facts, declarative YAML, never code),
Principle 9 (secrets by name, never in `ever.yml`).

---

## The `ever-workspace` repo (the store)

```
ever-workspace/                  # a Git repo the user owns — NO database (§67)
  ever.yml                       # workspace settings (team, defaults)
  team.yml                       # members + roles (one team, locally)
  projects/
    <name>.yml                   # one file per project = a registry entry
  .ever/                         # the dashboard's own guidance + state (committed)
# each project's CONTENT lives in its OWN data repo (project ↔ repo) — NOT here.
```

Invariant **registry-not-vault**: no file under `ever-workspace/` may contain a project's
*content*; only pointers and config (§45/§67). Invariant **single-team-locally**: exactly one
team per local workspace (multi-team is hosted-only, §68 — out of scope).

---

## Entity: Workspace (`ever.yml`)

Workspace settings — the team handle and defaults the dashboard renders from.

```ts
interface Workspace {
  /** Workspace / team identity (one team locally). */
  team: string;                  // the single team's handle
  /** Defaults applied to new projects (e.g. default deploy target, default visibility). */
  defaults?: {
    deployTarget?: string;       // a DeployTarget token (e.g. "vercel" | "node" | "cloudflare")
    visibility?: 'public' | 'private';
    renderer?: string;           // a RenderEngine/renderer token (Solid default per Appendix L.3)
  };
  // MUST NOT contain secrets (e.g. GITHUB_TOKEN) — secrets resolve via the auth/secrets
  // provider by name (Principle 9, NFR-005).
}
```

**Validation:** declarative YAML only (no executable config); `team` required; no secret
fields. Grounded: §67 "workspace settings (team, defaults)"; Appendix L.1 Table 34 (YAML,
never `ever.config.ts`).

---

## Entity: Team + Member (`team.yml`)

The single team and its members/roles.

```ts
interface Team {
  members: Member[];             // one team, locally (§67)
}

interface Member {
  /** Identity handle (e.g. GitHub login) — resolved against the EverAuthAdapter user. */
  handle: string;
  role: Role;
}

type Role = 'owner' | 'admin' | 'member';   // [NEEDS CLARIFICATION: exact role vocabulary —
                                            // §67 says "members + roles" without enumerating.
                                            // Cross-team RBAC is hosted-only (§68).]
```

**Validation:** at least one member; roles from a closed set; multi-team RBAC is out of scope.
Grounded: §67/§71.5 "members + roles (one team, locally)".

**As shipped:** the closed role set `'owner' | 'admin' | 'member'` is enforced in
`src/workspace/registry-schema.ts` (`team.yml` requires ≥1 member, each with a `handle` + a role from
that set). This is the **provisional default** for the role-vocabulary clarification, still routed to
Governance; the closed set is the seam to widen later without breaking callers.

---

## Entity: ProjectRegistryEntry (`projects/<name>.yml`)

One file per project. The **registry entry**, never the project's content (FR-007).

```ts
interface ProjectRegistryEntry {
  /** Project name (locally unique within the workspace). */
  name: string;
  /** Pointer to the project's OWN data repo — project ↔ repo (the Vercel mapping). */
  dataRepo: RepoPointer;
  /** The setup inferred at import (from README/metadata source signals, §24.1). */
  setup: InferredSetup;
  /** How the project renders and where it deploys. */
  render?: { renderer?: string };           // RenderEngine/renderer token
  deploy?: { target?: string; domain?: string }; // DeployTarget token + optional domain
  // MUST NOT include the project's content (registry-not-vault).
}

interface RepoPointer {
  host?: string;                 // Git host token (default "github" — Octokit ops, Appendix L.4)
  owner: string;                 // e.g. the user's GitHub account
  repo: string;                  // the data repo name (often == project name)
  ref?: string;                  // optional branch/ref
}

interface InferredSetup {
  /** Free-form inferred-at-import setup signals; declarative, not code. */
  seededFrom?: 'template' | 'prompt' | 'import';
  notes?: string;               // e.g. tone/intent inferred from README/metadata (§24.1)
}
```

**Relationships:** `ProjectRegistryEntry.dataRepo` → **ProjectDataRepo** (a *separate* repo,
linked, never contained). **Validation:** `name`, `dataRepo.owner`, `dataRepo.repo` required;
no content fields; no secrets. Grounded: §67 "each project's name, a pointer to its data repo,
the setup inferred at import, and its render / deploy config — never the projects' content."

---

## Entity: ProjectDataRepo (linked, not contained)

The separate Git repo that actually holds a project's content. The dashboard **links to** it
and streams a console over it; it does not store its content in the workspace repo.

```ts
interface ProjectDataRepo {
  pointer: RepoPointer;          // from the registry entry
  /** Access state, computed at read time via the GitHub token from the EverAuthAdapter. */
  access: 'ok' | 'unauthorized' | 'missing';  // distinguish access problems from load failures
}
```

**Validation / edge case:** when the token is absent/revoked or the repo moved/deleted,
`access` MUST surface distinctly from a generic load failure (Edge Cases). Grounded: §67
"Each project is its own data repo (project ↔ repo)".

---

## Entity: WorkspaceState (the dashboard's own `.ever/`)

The committed, reviewable folder holding the dashboard's own guidance + state.

```ts
interface WorkspaceState {
  // The committed .ever/ folder (Constitution tech baseline: instructions, state — reviewable).
  // Shape is the dashboard's own guidance/state; it is data, not code.
  // [NEEDS CLARIFICATION: the precise .ever/ sub-layout for the dashboard is not enumerated
  //  in §67/§71.5 beyond "the dashboard's own guidance + state".]

  // As shipped (src/workspace/model.ts): a flat name → text map of every committed `.ever/` file
  // the dashboard reads. The precise sub-layout stays open (above); modelled as named text files.
  files: Record<string, string>;
}
```

**Validation:** committed and reviewable; facts/guidance/state only, never code (Principle 1).
**As shipped:** `read-registry.ts` reads every file directly under `.ever/` into `WorkspaceState.files`
(name → text); a missing `.ever/` yields `{ files: {} }`. The fixture ships `.ever/guidance.md`.

---

## Entity: StreamedConsoleSession (runtime, not persisted)

A live project console: the Ink agent loop running as a process, its PTY relayed to a browser
WebSocket and rendered by wterm. Held in the plugin's memory, not in Git.

```ts
interface StreamedConsoleSession {
  projectName: string;                 // which registry entry this console serves
  pid: number;                         // the local Ink agent-loop process (§39)
  status: 'starting' | 'live' | 'exited' | 'crashed' | 'disconnected';
  socket: WebSocketEndpoint;           // the wterm byte-stream endpoint (selection/copy/find)
  // The browser is ONLY the screen — the model does NOT run in the browser (FR-003).
}

interface WebSocketEndpoint {
  url: string;                         // local PTY-relay socket
  // access control: [NEEDS CLARIFICATION — NFR-008: localhost-bind only? token-gated?]
  // As shipped: BOTH — loopback-only bind + a per-session token appended as `?t=<token>` to the
  // socket URL (see SessionAccess below). The decided provisional default for NFR-008 (FR-023).
}
```

**Validation / edge case:** on process exit/crash or dropped connection, `status` MUST move
to `exited`/`crashed`/`disconnected` so the project view reflects the interrupted state rather
than appearing frozen (Edge Cases). Grounded: §67/§71.5 (wterm relay, PTY↔socket).

**As shipped (`src/console/relay.ts`):** the live shape exposes `status()` as a **method** (a snapshot
of the current `ConsoleStatus`) plus `onStatus(listener)`, `attach(socket)`, and `stop()`, with `pid`
and `socketUrl`. The relay owns a trustworthy status: terminal states (`exited`/`crashed`) are sticky
and a later disconnect does not overwrite them; a dropped browser over a live PTY → `disconnected`; a
reconnect to a live PTY recovers `live`; a late `attach` after `stop()` is refused (the stray socket is
closed); `stop()` is idempotent (NFR-011). The PTY is spawned via an injectable `PtySpawner`
(`src/console/pty.ts`; default `child_process` pipes — node-pty for full TTY fidelity is TODO M2).

---

## Entity: EverAuthAdapter identity (runtime contract)

The small identity contract the dashboard depends on — vendor-free. See
`./contracts/ever-auth-adapter.ts` for the authoritative interface.

```ts
interface CurrentUser {
  id: string;                          // stable user id from the adapter
  handle?: string;                     // e.g. GitHub login (matches team.yml members)
  displayName?: string;
}

// getGitHubToken() returns a token used for Octokit ops; it is a SECRET and MUST NOT be
// written to any ever-workspace file (Principle 9, NFR-005). Exactly one adapter per
// deployment (Better Auth local / Clerk hosted, never both — no /api/auth collision).
```

**Validation:** the dashboard reads identity + token ONLY through this adapter; it imports no
auth vendor (FR-012/NFR-004). Grounded: §68/§71.6.

**As shipped:** the contract lives at `src/auth/contract.ts` and adds a typed, throwable `AuthError`
(`reason ∈ unauthenticated | token-unavailable | token-revoked | forbidden`, with an `ErrorOptions`
`cause` and an `AuthError.from(...)` normalizer) so an access problem is branchable distinctly from a
load failure. It is consumed via `DashboardAuth` (`src/auth/adapter.ts`) — a session-caching,
fail-closed façade that rejects a non-conformant adapter at construction, returns `null` for the
merely-unauthenticated case, and never persists the token (NFR-013).

---

## Entity: RenderedView + DashboardNode IR (runtime, shipped)

The typed render IR the dashboard projects workspace data into — the "rendered as an Ever Zero app" surface
(FR-010/FR-018/FR-019). `src/render/kit/catalog.ts` defines the closed node union; `src/render/
render-dashboard.ts` projects the three views.

```ts
interface RenderedView {
  route: string;                       // stable internal route ('/', '/settings', '/projects/<name>')
  title: string;
  tier: 'cached' | 'live';             // list+settings = cached; the project view = live (FR-019)
  nodes: DashboardNode[];              // the IR — projected from workspace data + package kit
}

// The closed, discriminated IR union (NO iframe kind, by construction — Principle 6):
type DashboardNode =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'link'; href: string; label: string }
  | { kind: 'field'; label: string; value: string | number | boolean | null }
  | { kind: 'list'; items: DashboardNode[] }
  | { kind: 'card'; title: string; body: DashboardNode[] }
  | { kind: 'badge'; tone: 'ok' | 'warn' | 'error' | 'neutral'; text: string }
  | { kind: 'console-mount'; projectName: string; socketUrl: string }  // DOM terminal slot, not iframe
  | { kind: 'action'; label: string; route: string };
```

**Validation:** produced from workspace data + package kit only (no UI code from the data repo,
NFR-001); a structural `assertNoIframe`/`walkNodes` guard asserts no iframe node reaches a view. The
IR is the stable seam a `RenderEngine` (json-render + Solid) projects to inert HTML (TODO M2).

---

## Entity: SessionAccess + ServedDashboard (runtime, shipped)

The local server's access capability + the served surface (FR-023, NFR-010).

```ts
interface SessionAccess {
  host: '127.0.0.1';                   // loopback only — never the wildcard address
  token: string;                       // per-session capability, base64url, ≥16 bytes entropy
  verify(presented: string | undefined | null): boolean;  // constant-time
}

interface ServedDashboard {
  url: string;                         // loopback URL with the session token attached (?t=…)
  port: number;
  view(route: string): RenderedView;
  openProject(name: string): Promise<StreamedConsoleSession>;
  createProject(input: CreateProjectInput): Promise<void>;
  stop(): Promise<void>;
}
```

**Validation:** the browser must present the token on the HTTP surface and the WS upgrade; `localUrl`
is always built on the loopback origin; the default port is `7017` with walk-forward conflict handling.

---

## Entity: Provider ports + typed errors (runtime seams, shipped)

Injectable seams so the plugin stays vendor-free + minimal-dependency (FR-024, NFR-012):

```ts
interface GitStatusPort { changes(dir: string): Promise<Array<{ path: string; conflicted: boolean }>>; }
interface RepoAccessPort { probe(p: RepoPointer): Promise<'ok' | 'unauthorized' | 'missing'>; }
interface PtySpawner { spawn(opts: PtySpawnOptions): PtyHandle; }   // default: child_process pipes
interface ServerBinding { listen(host: string, port: number): Promise<void>; close(): Promise<void>; socketBase(port: number): string; } // default: node:http

// Typed resolution failure for `0 ui [path]` (FR-020):
class WorkspaceResolutionError extends Error {
  reason: 'not-found' | 'not-a-directory' | 'missing-ever-yml' | 'missing-projects';
  path: string;
}
```

**Validation:** each port has a dependency-free default and a documented production binding
(isomorphic-git / Octokit / node-pty / Nitro-h3); the error reasons keep a non-workspace path legible.

---

## Relationship summary

```
Workspace (ever.yml) ──1:1── Team (team.yml) ──1:N── Member
        │
        └──1:N── ProjectRegistryEntry (projects/<name>.yml)
                        │ dataRepo (pointer, never content)
                        └──1:1──▶ ProjectDataRepo  (SEPARATE Git repo — project ↔ repo)
                                        │ open project
                                        └──▶ StreamedConsoleSession (PTY ↔ wterm socket)

EverAuthAdapter ──▶ CurrentUser + GitHubToken  (one adapter per deployment; token = secret)
WorkspaceState (.ever/)  — the dashboard's own guidance + state, committed
```

## Cross-cutting invariants

- **No database.** The repo is the store; any in-memory read is a cache, never a source of
  truth (§67, FR-004).
- **Registry, not vault.** No project content in any `ever-workspace` file (§45/§67, FR-007).
- **Secrets by name.** The GitHub token comes from the auth/secrets provider; it is never in
  `ever.yml`/`team.yml`/`projects/*.yml` (Principle 9, NFR-005).
- **Single team locally.** Multi-team is hosted-only and out of scope (§68).
- **Facts, declarative YAML, never code.** Every workspace file is declarative; the
  dashboard's UI code lives only in the `@ever-zero/plugin-ui` package (Principle 1, NFR-001). As shipped, the
  "rendered as an Ever Zero app" surface is the typed `DashboardNode` IR (above), projected from data — no
  UI code is committed to any data/workspace repo.
- **One adapter per deployment.** Better Auth local / Clerk hosted, never both (§68, FR-014).
- **Validators enforce the invariants, however implemented.** As shipped the registry validators are
  hand-rolled (returning `ParseResult`) rather than Zod, to keep the optional plugin dependency-light;
  they enforce registry-not-vault + secrets-never-in-YAML identically. The Zod-via-Standard-Schema
  catalog (`contracts/workspace-registry.schema.ts`) is the documented swap seam (FR-024).
