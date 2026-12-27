# Quickstart — Pluggable Server-Sandbox Providers (ever.yml-selectable + UI/SaaS-exposable; +AgentOS backend)

**Feature**: `054-server-sandbox-providers` · **Plan**: ./plan.md · **Spec**: ./spec.md

How a developer exercises and verifies the ever.yml-selectable server-sandbox once it is built. Every step
maps to an acceptance scenario in the spec and a requirement that traces to the real source or a design §. The
`0 ...` verbs are the Ever Zero CLI; selection stays declarative (a provider NAME in `ever.yml`, never code, never a
secret value).

> Prereq: a local Ever Zero install (the `0` binary) and a project with an `ever.yml`. Heavy/untrusted server-side
> work (build steps, data transforms, the eval harness) is what selects the server-sandbox tier (§58.2). For
> the managed-AgentOS opt-in, set the access token BY NAME (`export AGENTOS_TOKEN=…`) — never in `ever.yml`.

---

## 0. Default backend unchanged — node:vm still executes the server tier (FR-001 · scenario 1)

With no `sandbox:` selection, nothing changes:

```bash
0 build                                  # a build step that needs the server-sandbox tier
#  → runs on the OSS node:vm bounded isolate (createDefaultSandboxProvider, backend 'node:vm') — exactly as today
```

**Verify:**
- A project with no `sandbox:` block resolves the active provider to `node:vm`
  (`DEFAULT_SERVER_SANDBOX_BACKEND`) — byte-for-byte as before; the feature is additive, the default untouched.
- `isCommercialOptInBackend('node:vm') === false` (the OSS, creds-free, always-available floor).

---

## 1. Switch the server-sandbox to AgentOS with one line (FR-002/FR-005/FR-007 · scenario 2)

```bash
0 add plugin-sandbox-agentos
```

```yaml
# ever.yml
sandbox: agentos                         # the SandboxProviderRef winner (OSS opt-in, Apache-2.0)
```

**Verify:**
- At boot the AgentOS plugin WINS `SandboxProviderRef` (the chain is winner > placement default >
  `createDefaultSandboxProvider()`); from now on the server-sandbox tier executes inside the AgentOS kernel.
- `ever.yml` contains only the provider NAME — **no token, no values, no code** (Principle 1, NFR-006).
- `isCommercialOptInBackend('agentos') === false` and `DEFAULT_SERVER_SANDBOX_BACKEND` is still `'node:vm'`
  (AgentOS is an OSS opt-in, not a commercial one and not a default).

> Edge: name a `sandbox:` whose plugin is not installed.
> [NEEDS CLARIFICATION — FR-006: hard-fail at boot vs. resolve to node:vm with a warning.]
> **As shipped:** a clear, typed `SandboxSelectionError` naming the missing plugin (distinct from the run-time
> `SandboxNotProvisionedError`). Routed to Governance.

---

## 2. Run cleared work inside the in-process AgentOS kernel (FR-008 · scenario 3)

```bash
0 build                                  # the cleared, gate-passed artifact runs in the AgentOS VM kernel
```

**Verify:**
- The code executes inside AgentOS's in-process VM kernel (virtual fs / process-table / pipes / PTYs / network
  stack), **deny-by-default fs/net/process, nothing on the host** (Appendix F).
- `run` accepts ONLY a `GatePass` — there is no path that runs raw or rejected output (NFR-001; Principle 6).
- The DEFAULT mode is **self-hosted in-process** (creds-free, net-free) — no `AGENTOS_TOKEN`, no `needs.net`.
> [NEEDS CLARIFICATION — FR-008/FR-017: the default mode with no host config.] **As shipped:** self-hosted
> in-process (creds-free). Managed is an opt-in (step 6). Routed to Governance.

---

## 3. The egress firewall + resource limits map onto the kernel (FR-009/FR-010 · scenario 3)

```bash
0 build                                  # the profile egressAllow + the hard timeout / SandboxLimits flow through
```

**Verify:**
- `egressAllow` maps onto the AgentOS outbound allowlist **deny-by-default** — an empty allowlist is fail-closed
  deny-all (mirrors the vercel host); only listed hosts are reachable.
- `hardTimeoutMs` + `SandboxLimits.{ timeoutMs, memoryMb, cpuMs, maxOutputBytes }` map onto AgentOS resource
  limits; the kernel honors as many as its substrate supports (more than the in-process `node:vm`) and IGNORES
  the rest — `honoredLimits` advertises which.
- A run that BREACHES a honored limit OR the egress firewall is reported as `ServerSandboxResult.terminated`
  (`{ ok: false, terminated: true }`) — **reported, never trusted** (§58.2; NFR-009).

---

## 4. A selected-but-unprovisioned backend degrades, never fakes (FR-003 · scenario 4)

```bash
# select a backend that is selected but not provisioned (e.g. AgentOS SDK absent, or vercel creds missing)
0 build
#  → surfaces SandboxNotProvisionedError and degrades to the node:vm default (degradedTo: 'node:vm')
```

**Verify:**
- The run surfaces the EXISTING typed `SandboxNotProvisionedError` and degrades to `node:vm` — **never a faked
  `{ ok: true }`** for a run that did not happen on the selected backend (Principle 6).
> [NEEDS CLARIFICATION — FR-003: degrade silently vs. honest error for an EXPLICIT selection.]
> **As shipped:** degrade to node:vm AND surface the typed error / a `degradedTo` marker, so the run is honest
> about which backend executed; a strict "explicit selection ⇒ honest error" mode is revisable behind the seam.
> Routed to Governance.

---

## 5. The per-backend tokens still resolve — additive (FR-004/FR-013 · scenario 5)

```yaml
# ever.yml — vercel is still selectable via its own per-backend token; the new ref is additive
sandbox: vercel-sandbox                  # COMMERCIAL opt-in — selected ONLY when provisioned
```

**Verify:**
- The existing per-backend token `ever.sandbox.vercel` (and the new `ever.sandbox.agentos`) STILL resolve; the
  new `ever.sandbox` active-provider ref selects the winner additively, it does NOT remove them.
- `@ever-zero/plugin-sandbox-vercel` + `createDefaultSandboxProvider()` are UNCHANGED and still satisfy the (unchanged)
  `SandboxProvider`/`ServerSandbox` shapes (the widening is additive — FR-013).
- `vercel-sandbox` is COMMERCIAL (`isCommercialOptInBackend('vercel-sandbox') === true`) — NEVER auto-selected
  as a default; if unprovisioned it degrades to `node:vm` (step 4).

---

## 6. The managed-AgentOS opt-in — by-name token, masked (FR-017 · scenario 9)

```bash
0 add plugin-sandbox-agentos
export AGENTOS_TOKEN=…                    # BY NAME, in the environment — NOT in ever.yml
```

```yaml
# ever.yml — the managed opt-in: the structured form the host parser accepts
# (kernel-bridge.ts sandboxSelectionFromConfig reads BOTH `sandbox: agentos` and this block).
sandbox:
  provider: agentos                        # the SandboxProviderRef winner threaded onto providers.sandbox
  config: { host: "https://kernel.example" } # non-secret host — carried in the plugin's own options block
  tokenName: AGENTOS_TOKEN                # resolved through the secrets provider (051) — never a value
```

**Verify:**
- The host parser (`sandboxSelectionFromConfig`, apps/cli/src/kernel-bridge.ts) accepts BOTH the one-line
  `sandbox: agentos` (steps 1/8) AND this structured `sandbox: { provider, config, tokenName }` block; from
  the block it threads the `provider` id onto the kernel's `providers.sandbox` selection layer. The
  `config.host` / `tokenName` are the plugin's own managed-mode options (read by `@ever-zero/plugin-sandbox-agentos`
  from its `plugins.<name>.options` block / by-name secret), not host-interpreted here.
- In managed mode the plugin manifest declares `needs: { net: ['kernel.example'], secrets: ['AGENTOS_TOKEN'] }`
  — readable WITHOUT executing the plugin (§73.2); self-hosted mode declares none (NFR-007).
- The access token is referenced BY NAME only — **no value in `ever.yml`/manifest/logs/UI** (Principle 9,
  NFR-002).

---

## 7. The "Sandbox" dashboard page — contributed, routed, value-free (FR-014/FR-015/FR-016 · scenarios 7, 8)

The page is CONTRIBUTED through feature 048's `UiSurfacePoint` (not merely an IR builder), so it shows up in
`0 ui` like a built-in:

```bash
0 ui                                       # opens the local dashboard
#  → the "Sandbox" page is ROUTED at /sandbox and SHOWN in the nav under group "Project"
curl -s http://127.0.0.1:<port>/_ever/api/v1/pages | jq '.data.pages[] | select(.id=="sandbox")'
#  → the page is listed with its `plugin` attribution (048 FR-024)
```

**Verify:**
- The page is registered through 048's `UiSurfacePoint` AFTER the built-ins with `nav { group:'Project',
  label:'Sandbox' }`; `0 ui` ROUTES to it and SHOWS it in the nav, and `GET /_ever/api/v1/pages` lists it
  (FR-014; 048 FR-010/024/033) — a real contributed surface, not just an IR builder.
- The page reaches its data through 048's `PageContext.resolve(SandboxProviderRef)` / `PageDataResolver` seam
  (ITS provider, not the whole-workspace `ctx.data`). It shows the **active backend** (`provider.backend`;
  `node:vm` by default) and a `table` of available backends with each `isCommercialOptInBackend` flag +
  provisioned status (value-free).
- With `ctx.resolve(SandboxProviderRef)` unbound/ungranted, the page renders the HONEST EMPTY STATE —
  `table.emptyText` "no sandbox provider resolved — default node:vm" — never a hard "not provisioned" error and
  never a blank (FR-016; 048 FR-032).
- The page uses ONLY the 048-added (`nav`/`table`/`key-value`) + base node kinds — inventing none; the managed
  token is masked. Inspect the rendered IR — **no secret value appears anywhere** (NFR-002).
> [NEEDS CLARIFICATION — FR-016: the exact `table.emptyText` copy.] **As shipped:** "no sandbox provider
> resolved — default node:vm", behind the page's `emptyText` seam. Routed to Governance.

---

## 8. Switch backends with one line — everything swappable (FR-011/FR-012/NFR-004 · scenario 10)

```yaml
# ever.yml — switch the active server-sandbox backend with a single line + the plugin
sandbox: quickjs-wasm                     # any seam-accommodated backend renders generically on the same page
```

**Verify:**
- The SAME `SandboxProviderRef` selection + the SAME "Sandbox" page render `quickjs-wasm`/`ses`/`isolated-vm`/
  `e2b`/`vercel-sandbox`/`agentos` as the active backend without a contract change — this feature's only NEW
  backend is AgentOS (FR-012).
- Switching the active backend requires only the `ever.yml` `sandbox:` line + the plugin — **never a core edit**
  (NFR-004); the core seam stays vendor-neutral (a backend is named only in its provider/integration section,
  FR-011).

---

## Acceptance trace

| Step | Scenario | Requirement(s) |
|---|---|---|
| 0 | 1 | FR-001 |
| 1 | 2 | FR-002, FR-005, FR-006, FR-007, NFR-003, NFR-006 |
| 2 | 3 | FR-008, NFR-001 |
| 3 | 3 | FR-009, FR-010, NFR-009 |
| 4 | 4 | FR-003 |
| 5 | 5 | FR-004, FR-013 |
| 6 | 9 | FR-017, NFR-002, NFR-007 |
| 7 | 7, 8 | FR-014, FR-015, FR-016, FR-018, NFR-002 |
| 8 | 10 | FR-011, FR-012, NFR-004 |

> Clarification-gated assertions (FR-006 missing-plugin behavior, FR-003 degrade-vs-honest-error, FR-008/FR-017
> default mode, FR-005 per-environment selectability, FR-016 empty-state copy, FR-009 partial limit-honor) are
> exercised against the **shipped provisional defaults** (spec.md Clarifications) and flagged pending until
> Governance rules.
