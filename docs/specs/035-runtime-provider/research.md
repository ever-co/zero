# Research: Runtime Provider seam (`AgentRuntimeRef`)

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever · **Phase**: 0 — Research

> Scope: the nine decisions behind the native runtime seam `AgentRuntimeRef`/`RuntimeProviderRef`
> (canonical token `ever.runtime`, type `RuntimeProvider`) — the PRIMARY runtime attachment point
> (lifecycle/sessions/channels/schedules) with `AgentProvider` (generate/stream → validated
> `Output`) as its request-path FACET. The native Ever Zero runtime is the default; additional runtimes
> are opt-in plugins selected by the `ever.yml` `runtime:` token. Every decision is additive,
> OSS-default-preserving, and native-phrased (no product names). Each cites the design, or the Constitution principle it rests on. Five items carry an open
> `[NEEDS CLARIFICATION]` (CL-1..CL-5) recorded at the end; none is a constitutional conflict.

---

## Decision 1 — Mint `AgentRuntimeRef` as the primary seam now; `AgentProvider` is its request-path facet

**Decision.** Mint `AgentRuntimeRef` (a.k.a. `RuntimeProviderRef`) now as the **primary runtime
attachment point**, expressing the full lifecycle (`boot`/`attach`/`teardown`) plus optional
`sessions`/`channels`/`schedules`, and re-frame `AgentProvider` as the runtime's **request-path
facet** obtained via `requestFacet()`. Do not phase an `AgentProvider`-first design.

**Rationale.** The design mandates the rich seam now.
A runtime owns lifecycle, durable sessions, inbound channels, and schedules that a per-turn
`generate(p, o?)` call cannot carry. Minting the rich seam up front avoids a later breaking
migration and gives every guest-runtime feature (e.g. the Flue plugin) a stable target.
Constitution P2 says the model/runtime is a swappable *field* of the application, not the handler;
P8 names "the agent framework" as a swappable interface outright, so the runtime seam is
constitutionally anticipated, not bolted on. (FR-001, FR-002.)

**Alternatives considered.**
- *`AgentProvider`-first phasing, mint the runtime seam later.* Explicitly rejected: it
  delays the lifecycle surface guests need and risks a churny second migration.
- *A second parallel token with no facet relationship to `AgentProvider`.* Rejected: it would fork
  the request path and duplicate the per-turn contract.

---

## Decision 2 — Seam in `@ever-zero/core`; selection token re-exported in `@ever-zero/plugin`; resolved in `@ever-zero/kernel`

**Decision.** Place the contract in `@ever-zero/core`, re-export the selection token through
`@ever-zero/plugin`, and resolve it in `@ever-zero/kernel` — following the existing
`AgentProviderRef`/`ever.agent` pattern. The native runtime is registered through the default
plugin set (no separate plugin needed to get a default).

**Rationale.** Consistency with the existing seam surface (CON-001). The
kernel already resolves providers once at boot through the declarative-selection waterfall
(`kernel/src/config/select.ts`, `kernel/src/lifecycle/phases.ts`); reusing that path means no new
mechanism. Keeping the contract in `@ever-zero/core` is what keeps it vendor-agnostic (NFR-005) and lets
the native runtime be the default. (CON-001, FR-001.)

**Alternatives considered.**
- *A runtime-only package owning the token.* Rejected: the seam must be core to stay
  vendor-agnostic and to default natively; a vendor package owning the token would couple the
  default path to a plugin.

---

## Decision 3 — Native Ever Zero runtime is the default; guests are opt-in plugins via `ever.yml runtime:`

**Decision.** When no `runtime:` is selected, resolve the **native Ever Zero runtime** as the default —
code-free, OSS, zero-config. Additional runtimes are **opt-in plugins**, each providing an
`AgentRuntimeRef` impl, selected by the `ever.yml` `runtime:` token, loaded and resolved through
the kernel's typed lifecycle.

**Rationale.** The OSS-only-default standing rule plus
Constitution P2: a greenfield, code-free repo must boot and render with **no** runtime wiring,
exactly as today. A guest binds only when its token is present *and* its plugin is installed —
making the opt-in literal and preventing any silent escalation to a commercial dependency. (FR-004,
FR-010, NFR-004.)

**Alternatives considered.**
- *Require an explicit runtime selection.* Rejected: it breaks the zero-config promise and the
  OSS default; the native runtime must be the implicit winner.

---

## Decision 4 — Resolve once at boot; the request path never re-decides the runtime

**Decision.** Bind the single winning runtime at the kernel `resolve` phase and freeze it; the
request path obtains `requestFacet()` from the active runtime and never re-resolves which runtime
is active. Lifecycle transitions (`boot` → `attach` → serve → `teardown`) are deterministic and
idempotent at the seam level.

**Rationale.** §75.3 — the hot path must not re-resolve providers per request — and NFR-001: the
seam must add **zero** per-request cost versus today (the runtime is decided once at boot;
`AgentRuntimeRef` resolves a single impl per ref, like every `ProviderRef<T>`). This is the
boot-once discipline already used for every existing provider
(`kernel/src/lifecycle/phases.ts`). (FR-009, NFR-001, NFR-008.)

**Alternatives considered.**
- *Per-request runtime selection.* Rejected: it would pay engine weight per response and introduce
  indirection + non-determinism on the hot path.

---

## Decision 5 — Honest capabilities: sessions/channels/schedules are optional, introspectable facets

**Decision.** Model runtime capabilities as an introspectable `RuntimeCapabilities` descriptor: the
request-path facet is always present; `sessions`/`channels`/`schedules` are optional and each
reports provided / not-provided **honestly**. An unsupported capability surfaces as a typed
`{ provided: false }`, never faked or silently no-oped.

**Rationale.** The honest-seams rule (consistent with P5's anti-fabrication spirit): a
runtime must report what it does and does not provide rather than pretending. A typed descriptor
makes "not provided" attributable and the optional facets type-safe. (FR-013.)

**Alternatives considered.**
- *Assume every runtime supports every facet.* Rejected: dishonest and un-typeable — a
  request-only runtime would have to fake channels/schedules.
- *Static manifest vs. queried method.* Open — recorded as **CL-1** (working assumption: a declared
  descriptor at registration, with per-facet detail).

---

## Decision 6 — Code-shaped runtimes declare a required-artifacts manifest and hand off to materialization

**Decision.** When a selected runtime's authored unit is code rather than declarative facts, the
runtime declares a `RequiredArtifactsManifest` and the seam **hands off** production to the
materialization layer (`MaterializationProviderRef`, a sibling feature). This feature defines only
the hand-off shape + a typed `RuntimeArtifactStatus` pending status; it generates no code.

**Rationale.** Constitution P1 (facts, never code) + the HARD RULE that Ever Zero must never *require*
code in the data repo. Generation is materialization's
job. Any generated artifact is a build artifact, never a fact — and when
materialization is off, the seam reports `pending` (which artifacts, which target) rather than
fabricating anything. (FR-008, CON-002, P1.)

**Alternatives considered.**
- *Generate code inside this feature.* Rejected on scope and P1 — generation belongs to the
  materialization layer.
- *Commit code into the facts repo.* Forbidden by P1 and the HARD RULE.

---

## Decision 7 — Runtime output stays `Untrusted` until the §58 gate clears it

**Decision.** Render `Output` produced through any runtime stays branded `Untrusted<…>` (the
existing `@ever-zero/core` brand) until the §58 policy gate (016) clears it. The runtime seam introduces
**no** path that marks runtime output trusted or bypasses the gate.

**Rationale.** Constitution P6 (sandboxed; no path bypasses the policy gate). Reusing the existing
`Untrusted<T>` brand (`core/src/agent/output.ts`) and 016's gate means a guest runtime cannot
smuggle live output past Ever Zero's boundary, in either the native or guest path. (FR-014, P6.)

**Alternatives considered.**
- *Trust a runtime's output directly.* Rejected: it would let a guest runtime bypass the policy
  gate, violating P6.

---

## Decision 8 — A selected-but-missing runtime fails loud (no silent native fallback)

**Decision.** When `ever.yml` selects a runtime token whose plugin is not installed, boot fails
with an actionable, token-named error — it does **not** silently fall back to the native runtime.
Two runtimes both selected likewise surface a clear conflict; exactly one must win.

**Rationale.** Masking a misconfiguration (operator typed/installed the wrong thing) is worse than
a clear failure — a silent fallback to native would hide a broken deployment and could mask an
intended (possibly commercial) runtime never engaging. (FR-004, FR-010; edge cases.)

**Alternatives considered.**
- *Silent fallback to native.* Rejected: masks misconfiguration.
- *An opt-in `--allow-native-fallback` escape hatch.* Open — recorded as **CL-3** (working
  decision: fail loud).

---

## Decision 9 — Token naming: `ever.runtime` / `AgentRuntimeRef` (type `RuntimeProvider`), `RuntimeProviderRef` alias

**Decision.** Mint the token id as `ever.runtime`; export the canonical token name as
`AgentRuntimeRef` and the type as `RuntimeProvider`, with `RuntimeProviderRef` as an alias —
following the existing `AgentProviderRef` → `AgentProvider` pattern.

**Rationale.** Consistency with the existing token surface (`plugin/src/tokens.ts`,
`core/src/tokens.ts`): every ref is a phantom-typed `defineToken<T>(id)`, and the
`<Name>Ref → <Name>` naming is already the house style. (FR-001.)

**Alternatives considered.**
- *`RuntimeProviderRef` as the canonical name (with `AgentRuntimeRef` the alias).* Open — recorded
  as **CL-5** (confirm the exported name); the design uses both names.

---

## Open clarifications (genuine gaps, open)

These are clarifications, not constitutional conflicts. Each is recorded at its decision site and
linked from `tasks.md` as a tracked TODO.

| ID | Question | Working assumption | Cited at |
|---|---|---|---|
| CL-1 | Capabilities descriptor shape — static declared manifest vs. queried method (or both)? | a declared descriptor at registration, with per-facet detail | Decision 5 |
| CL-2 | Durable-session contract depth — how much resume/idempotency/ACL is in the *seam* vs. the *runtime*? | seam declares `durable` + create/resume/close; resume/ACL are the runtime's | (spec FR-005) |
| CL-3 | Missing-runtime: fail loud vs. an opt-in native fallback? | fail loud, no silent fallback | Decision 8 |
| CL-4 | Channels/schedules bridge ownership — bridge onto native seams, or serve directly until they land? | bridge where the native seam exists; serve directly (declared) until then | (spec FR-006/FR-007) |
| CL-5 | Canonical token name — `AgentRuntimeRef` vs. `RuntimeProviderRef`? | `AgentRuntimeRef` canonical, `RuntimeProviderRef` alias | Decision 9 |

No further `[NEEDS CLARIFICATION]` items remain for this feature; the per-runtime *specifics*
(which subset each guest provides, its concrete options and `needs`) are deferred to the
per-runtime plugin specs by design, not as gaps (CON-002, Out of Scope).
