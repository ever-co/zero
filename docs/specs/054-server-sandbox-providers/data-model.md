# Data Model — Pluggable Server-Sandbox Providers (ever.yml-selectable + UI/SaaS-exposable; +AgentOS backend)

**Feature**: `054-server-sandbox-providers` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are (a) the EXISTING `@ever-zero/core` server-sandbox shapes REUSED unchanged + the one-line
union extension, (b) the new active-provider token, (c) the `ever.yml` `sandbox:` selection shape
(declarative YAML — the only on-disk surface), and (d) the runtime objects (the AgentOS provider + its
descriptor, the "Sandbox" page). TS-ish interfaces describe the *shapes*; the authoritative typed seams live
in `./contracts/sandbox-provider-seam.ts` and `./contracts/sandbox-agentos.ts`.

> Core invariants: **gate-before-execution** (every `ServerSandbox.run` takes a `GatePass`; Principle 6),
> **reported-never-trusted** (`terminated` is a report, not a trust boundary; §58.2), **OSS-only-defaults**
> (`node:vm` is the LOCKED default; AgentOS is an OSS opt-in; commercial backends are never a default;
> Principle 8), **secrets by name** (the managed token is by-name only, never a value; Principle 9), and
> **facts not code** (the `sandbox:` selection is declarative YAML; Principle 1). The widening is **additive
> only** — every pre-054 seam shape + the `node:vm` default + the vercel host stay valid (Principle 8;
> "improve additively, never remove").

Grounding: the REAL source `packages/core/src/policy/sandbox.ts` + `sandbox-default.ts`, the
`@ever-zero/plugin-sandbox-vercel` precedent, design §58.2 / §9.4 / Appendix F, and the 048/053 surfaces.

---

## On-disk: the `ever.yml` `sandbox:` block

```yaml
# ever.yml — declarative YAML; only the provider NAME + NON-SECRET config (Principle 1, NFR-006)
sandbox: agentos                 # the SandboxProviderRef selection (winner) — like `git: github`

# OR the object form for the managed-AgentOS opt-in (still no secret VALUE):
sandbox:
  provider: agentos
  config: { host: "https://kernel.example" }   # non-secret managed host
  tokenName: AGENTOS_TOKEN                       # BY NAME — resolved through the secrets provider (051)

# the default (no `sandbox:` key) resolves to the OSS node:vm provider — today's behavior unchanged (FR-001)
```

**Invariant facts-not-code:** the `sandbox:` value is a provider NAME + non-secret config only; selecting a
backend adds no code to the repo (Principle 1). **Invariant secrets-by-name:** the managed access token is a
BY-NAME reference (`tokenName`), never its value (the existing guard rejecting `:`/`=` in a secrets list still
applies). **Per-environment:** the `sandbox:` key participates in the §62 environment layering (shipped default
— see Clarifications).

---

## Entity: SandboxProviderRef (the new token)

The provider token that makes the ACTIVE server-sandbox provider a one-winner-per-ref swappable plugin.

```ts
// Added in packages/plugin/src/tokens.ts beside AuthProviderRef (L183), minted identically:
export const SandboxProviderRef: ProviderRef<SandboxProvider> =
  defineToken<SandboxProvider>('ever.sandbox');
```

**Validation / resolution:** EXACTLY ONE plugin wins per environment, resolved ONCE at boot with the chain
winner > placement-resolved default > `createDefaultSandboxProvider()` (`resolve-sandbox.ts`, mirroring
`resolve-runtime.ts` / 051's `resolve-secrets.ts`). **Relationships:** selected by `ever.yml` `sandbox:`
(FR-002, FR-005); the existing per-backend tokens coexist (FR-004). NOTE the TYPE distinction: the new
active-provider ref is `SandboxProviderRef: ProviderRef<SandboxProvider>` (it selects the winning FACTORY),
whereas the per-backend tokens bind the constructed HOST directly — `ever.sandbox.vercel` is
`ProviderRef<ServerSandbox>` and the new `ever.sandbox.agentos` mirrors it as `ProviderRef<ServerSandbox>` too
(NOT `ProviderRef<SandboxProvider>`). They coexist; the active ref does not replace them.

---

## Entity: SandboxProvider (EXISTING — reused unchanged)

The FACTORY seam that constructs the active `ServerSandbox`. REUSED unchanged; the new ref selects WHICH
provider wins.

```ts
// packages/core/src/policy/sandbox.ts L179 — NOT redefined; the new ref selects among these.
interface SandboxProvider {
  readonly backend: ServerSandboxBackend;          // 'node:vm' for the default provider
  create(defaultLimits?: SandboxLimits): ServerSandbox;
}
```

**Validation:** the DEFAULT provider's `backend` is `'node:vm'` (`createDefaultSandboxProvider()`,
`sandbox-default.ts` L272). **Relationships:** bound to `SandboxProviderRef`; constructs the `ServerSandbox`.

---

## Entity: ServerSandbox / ServerSandboxResult / SandboxLimits (EXISTING — reused unchanged)

The server-sandbox host + its result + its optional limits. REUSED unchanged; the AgentOS provider satisfies
them.

```ts
// packages/core/src/policy/sandbox.ts L132 / L60 / L48 — NOT redefined.
interface ServerSandbox {
  readonly backend: ServerSandboxBackend;
  readonly limits?: SandboxLimits;
  run(cleared: GatePass, opts: { egressAllow: readonly Host[]; hardTimeoutMs: number; limits?: SandboxLimits }): Promise<ServerSandboxResult>;
  setup?(): Promise<void>;      // OPTIONAL warm
  teardown?(): Promise<void>;   // OPTIONAL dispose
}
interface ServerSandboxResult { readonly ok: boolean; readonly terminated: boolean; } // terminated = reported, never trusted
interface SandboxLimits { readonly memoryMb?: number; readonly cpuMs?: number; readonly timeoutMs?: number; readonly maxOutputBytes?: number; }
```

**Validation:** `run` accepts ONLY a `GatePass` (gate-before-execution; NFR-001). `terminated` is set on a
timeout / honored-limit breach / egress block and is REPORTED, never trusted (NFR-009). **Relationships:**
constructed by a `SandboxProvider`; the AgentOS host (below) is one impl.

---

## Entity: ServerSandboxBackend (EXISTING — EXTENDED with `'agentos'`)

The open union of named backends, EXTENDED additively.

```ts
type ServerSandboxBackend =
  | 'node:vm'        // LOCKED OSS default (DEFAULT_SERVER_SANDBOX_BACKEND) — unchanged
  | 'quickjs-wasm' | 'ses'                     // OSS opt-ins
  | 'vercel-sandbox'                           // COMMERCIAL opt-in (in COMMERCIAL_OPT_IN_… ) — unchanged
  | 'isolated-vm' | 'e2b'                      // opt-ins
  | 'agentos'                                  // ADDED by 054 — OSS opt-in (Apache-2.0), NOT commercial
  | (string & {});
const DEFAULT_SERVER_SANDBOX_BACKEND: ServerSandboxBackend = 'node:vm';                 // unchanged
const COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS: readonly ServerSandboxBackend[] = ['vercel-sandbox']; // unchanged
// isCommercialOptInBackend('agentos') === false ; isCommercialOptInBackend('node:vm') === false
```

**Validation:** `'agentos'` is in the union but NOT in `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS`;
`DEFAULT_SERVER_SANDBOX_BACKEND` stays `'node:vm'` (FR-007, NFR-003). **Relationships:** reported by each
`ServerSandbox.backend` / `SandboxProvider.backend`.

---

## Entity: AgentOS provider (`@ever-zero/plugin-sandbox-agentos`) — NEW (the named integration)

The OSS opt-in backend — a `SandboxProvider` whose `ServerSandbox` runs the cleared `GatePass` inside the
AgentOS in-process VM kernel. The ONE place a backend is named (see `./contracts/sandbox-agentos.ts`).

```ts
// createAgentosServerSandbox(options?) → ServerSandbox (backend: 'agentos')
//   run(cleared, { egressAllow, hardTimeoutMs, limits }):
//     session = await vm.createSession()                        // deny-by-default fs/net/process; nothing on host
//     try   { exit = await session.exec(codeFor(cleared), {     // run ONLY the cleared GatePass code
//               limits: toAgentosLimits(hardTimeoutMs, limits), // wall/memory/cpu/output caps
//               allowOutbound: toAgentosAllowlist(egressAllow), // deny-by-default; empty = deny-all
//             });
//             return { ok: exit.exitCode === 0, terminated: false }; }
//     catch (e) { return { ok: false, terminated: isTermination(e) }; } // timeout/limit/egress → terminated
//     finally  { await session.dispose(); }                     // teardown ALWAYS
//   // when the SDK/host is absent → throw SandboxNotProvisionedError (degrade to node:vm; never faked)
// createAgentosSandboxProvider(options?) → SandboxProvider (backend: 'agentos', create → the host above)
```

**Validation:** structurally satisfies the EXISTING `ServerSandbox`/`SandboxProvider` (does NOT redefine them);
`backend === 'agentos'`; runs ONLY a `GatePass`; egress deny-by-default; a breach → `terminated`; unprovisioned
→ `SandboxNotProvisionedError`; `dispose()` in a `finally` (FR-008/9/10; NFR-001/009). **Relationships:** wins
`SandboxProviderRef` when `sandbox: agentos`; the SDK loads lazily on the first provisioned run (NFR-008).

---

## Entity: AgentosSandboxDescriptor (the static manifest descriptor)

What `@ever-zero/plugin-sandbox-agentos` declares so the kernel / 053 / the SaaS reason about it pre-install (§73.2).

```ts
interface AgentosSandboxDescriptor {
  readonly selectionId: 'agentos';
  readonly providesToken: 'ever.sandbox';
  readonly backendToken: 'ever.sandbox.agentos';
  readonly backend: 'agentos';
  readonly commercial: false;                 // OSS (Apache-2.0) — NOT in COMMERCIAL_OPT_IN_… (FR-007)
  readonly category: 'sandbox';               // 053 enumeration
  readonly kind: 'provider';
  readonly selectionKey: 'sandbox';
  readonly modes: readonly ('self-hosted' | 'managed')[];   // default 'self-hosted' (creds-free, net-free)
  readonly needs: {
    readonly selfHosted: { net?: readonly never[]; secrets?: readonly never[] };   // none
    readonly managed:   { net: readonly string[]; secrets: readonly string[] };     // host + BY-NAME token
  };
  readonly honoredLimits: ReadonlyArray<'memoryMb' | 'cpuMs' | 'timeoutMs' | 'maxOutputBytes'>;
}
```

**Validation:** `provides: ['ever.sandbox']`; `commercial: false`; the managed token is BY NAME only
(NFR-002); readable WITHOUT executing the plugin (NFR-007, §73.2). **Relationships:** enumerated by 053;
consumed by the hosted platform's wrap.

---

## Entity: SandboxSelection (the `ever.yml` shape) + the resolution errors

```ts
type SandboxSelection =
  | ServerSandboxBackend                              // bare id: `sandbox: agentos`
  | { provider: ServerSandboxBackend; config?: Record<string, string>; tokenName?: string }; // managed opt-in

interface SandboxSelectionError {                     // BOOT — a `sandbox:` naming an uninstalled plugin (FR-006)
  readonly reason: 'sandbox-plugin-not-installed';
  readonly selection: string;
  readonly message: string;
}
// SandboxNotProvisionedError (EXISTING, @ever-zero/core) — RUN time: a selected backend is not provisioned (FR-003)
```

**Validation:** the missing-plugin BOOT error is DISTINCT from the run-time `SandboxNotProvisionedError`; a
selected-but-unprovisioned backend degrades to `node:vm` AND surfaces the typed error, never a faked run
(FR-003/FR-006). **Relationships:** produced by `resolve-sandbox.ts` (boot) / the degrade policy (run).

---

## Entity: Sandbox DashboardPage (the 048 contribution)

The "Sandbox" page is NOT a standalone IR builder — it is a feature 048 `DashboardPage`, CONTRIBUTED through
048's `UiSurfacePoint` and resolving its provider through 048's `PageContext.resolve` / `PageDataResolver`
seam. The shapes are referenced from 048 (this feature invents no node kind and no page-registry type); only
the page VALUE is new.

```ts
// Referenced from feature 048 (NOT redefined) — DashboardPage, PageContext, UiSurfaceContribution,
// UiSurfacePoint, and the node kinds nav|table|key-value|log-stream|metric + base kinds.
import type { DashboardPage, PageContext, UiSurfaceContribution } from '@ever-zero/plugin-ui';
import { UiSurfacePoint } from '@ever-zero/plugin'; // definePoint<UiSurfaceContribution>('ever.ui-surface')

const sandboxPage: DashboardPage = {
  id: 'sandbox',
  route: '/sandbox',
  title: 'Sandbox',
  tier: 'cached',                                     // deterministic from the active-backend descriptor (048 FR-008)
  nav: { group: 'Project', label: 'Sandbox' },        // routed + nav-shown by 0 ui (048 FR-005/010/033)
  project(ctx: PageContext) {
    const provider = ctx.resolve(SandboxProviderRef);  // 048 PageDataResolver — ITS provider, not ctx.data
    // resolved provider → active backend (provider.backend; 'node:vm' by default) + a `table` of available
    //   backends with their isCommercialOptInBackend flag + provisioned status (value-free; managed token masked);
    // ctx.resolve → undefined (unbound/ungranted) → table.emptyText honest empty state.
    // Uses ONLY 048-added (nav/table/key-value) + base kinds; never prints a value (048 FR-014).
  },
};

// Contributed in @ever-zero/plugin-ui register(reg), AFTER the built-ins (048 FR-003/004/006):
//   reg.add(UiSurfacePoint, { plugin: '@ever-zero/plugin-ui', pages: [sandboxPage] } satisfies UiSurfaceContribution);
```

**Validation:** registered into 048's `DashboardPageRegistry` AFTER the built-ins, so `0 ui` ROUTES it and
`GET /_ever/api/v1/pages` lists it with its `plugin` attribution (FR-014; 048 FR-024). It MUST resolve its
provider via `ctx.resolve(SandboxProviderRef)` — NOT assume `ctx.data` carries the provider — and degrade to
the `table.emptyText` HONEST EMPTY STATE ("no sandbox provider resolved — default node:vm") when the ref is
unbound/ungranted, never a hard "not provisioned" error (FR-016; 048 FR-032). The default resolves to the
`node:vm` provider, so the page shows the active backend `node:vm` (FR-001). **Relationships:** consumes the
resolved `SandboxProvider` + the `AgentosSandboxDescriptor`; reuses 048's `DashboardPage` / `UiSurfacePoint` /
`PageContext` / node kinds verbatim; enumerated through 053; the SaaS wrap is the hosted platform.

---

## Relationship summary

```
ever.yml `sandbox: <id>` ──selects──▶ SandboxProviderRef (one winner)
                                            │ resolved at boot: winner > placement default > createDefaultSandboxProvider()
                                            ▼
                                   SandboxProvider (existing factory) ──create()──▶ ServerSandbox
                                     backend ∈ ServerSandboxBackend (+'agentos')        │ run(GatePass, {egressAllow, hardTimeoutMs, limits})
                                     'node:vm' = LOCKED default (FR-001)                ▼
                                                                          ServerSandboxResult { ok, terminated }  (terminated = reported, never trusted)
        AgentOS provider (sandbox: agentos) ─run─▶ vm.createSession() + session.exec() in the in-process kernel
              egressAllow ─toAgentosAllowlist─▶ outbound allowlist (deny-by-default)
              hardTimeoutMs/SandboxLimits ─toAgentosLimits─▶ kernel limits   |   breach ─▶ terminated
              SDK/host absent ─▶ SandboxNotProvisionedError ─▶ degrade to node:vm (never faked)
        sandbox plugin manifest (provides 'ever.sandbox', category 'sandbox', kind 'provider', selectionKey 'sandbox', needs)
              └─enumerated by─▶ feature 053 plugin-management   └─wrapped by─▶ the hosted platform (address-only Postgres)
        "Sandbox" DashboardPage ─contributed via 048 UiSurfacePoint─▶ DashboardPageRegistry (after built-ins, nav{Project,Sandbox})
                                  └─ project(ctx) ─ctx.resolve(SandboxProviderRef) [048 PageDataResolver]─▶ active provider
                                        resolved → active backend (node:vm default) + available-backend table   |   unbound → table.emptyText
```

## Cross-cutting invariants

- **Gate-before-execution.** Every `ServerSandbox.run` (incl. AgentOS) accepts ONLY a `GatePass`; the kernel is
  deny-by-default fs/net/process with no ambient host authority (Principle 6, Appendix F; NFR-001).
- **Reported, never trusted.** `terminated` is a report (timeout / honored-limit breach / egress block), not a
  trust boundary; a host never treats a sandbox result as a security boundary (§58.2; NFR-009).
- **Additive-only.** Every pre-054 seam shape (`ServerSandbox`/`SandboxProvider`/`ServerSandboxBackend`/
  `SandboxLimits`/`DEFAULT_…`/`COMMERCIAL_…`/`isCommercialOptInBackend`) + `createDefaultSandboxProvider()` +
  `createVercelServerSandbox()` stay valid; only a union member + a token + a page are ADDED (Principle 8,
  FR-013).
- **One winner, resolved once.** Exactly one provider wins `SandboxProviderRef`; resolution is winner >
  placement default > `createDefaultSandboxProvider()` at boot; the request path never re-resolves (FR-002,
  NFR-008); the per-backend tokens coexist (FR-004).
- **Default preserved.** No `sandbox:` selection + no plugin bound → the resolved provider's `backend ===
  'node:vm'`; today's behavior byte-for-byte (FR-001).
- **OSS-only-defaults.** `node:vm` is the LOCKED default; `'agentos'` is an OSS opt-in (NOT commercial); a
  commercial backend (`vercel-sandbox`) is never auto-selected as a default (FR-007, NFR-003).
- **Secrets by name.** The managed-AgentOS token is by-name only (`tokenName`), resolved through the 051
  secrets provider; no value in `ever.yml`/manifest/page/logs (Principle 9, NFR-002).
- **Page contributed, not just built.** The "Sandbox" page reaches users only by being contributed through
  048's `UiSurfacePoint` into the registry after the built-ins (nav-shown, `/pages`-listed); it resolves ITS
  provider via 048's `PageContext.resolve` and degrades to the `table.emptyText` honest empty state — never a
  hard "not provisioned" error — when the ref is unbound (FR-014, FR-016).
- **Not-provisioned, never faked.** A selected-but-unprovisioned backend surfaces the typed
  `SandboxNotProvisionedError` and degrades to `node:vm`; a missing-plugin selection is a typed BOOT error
  (FR-003, FR-006).
