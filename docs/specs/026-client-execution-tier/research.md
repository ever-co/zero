# Phase 0 Research — Governed client-side execution tier

**Feature**: `026-client-execution-tier` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §58 (the
policy gate also decides placement; `clientExecution` + `allowedExecutionProfiles`), §58.2
(the three policy-selected places), §9.4 (interactivity without iframes; the Worker →
QuickJS-WASM/SES boundary; Trusted Types as Chromium-enforced defense-in-depth), §12.1
(the server-optional client tier; capability detection; progressive-enhancement fallback), §60 /
("The client can be a tier"), §34 / Table 4 (the in-browser inference backend
family), §4 (adopt the policy-gate + execution-profile/
placement model, reject browser-Babel/Preact/runtime-npm), Appendix F (threat model),
Appendix L.2/L.3 — and the design.
This feature **extends** `016-policy-gate` (the gate) with a placement axis; it does not fork it.
Nothing here is invented; genuine gaps are marked `[NEEDS CLARIFICATION]`.

---

## D1 — Placement is a policy choice over one IR, decided after the gate

**Decision.** The Agent emits a single artifact (a json-render IR plan, or Tier-3 TS/TSX source).
The policy gate (`016`) clears it once. **Placement** is a separate decision made *after* the gate
clears, choosing *where* the cleared output runs. It is never a fork of the authoring path, and it
never executes anything the gate has not passed.

**Rationale.** §9.4: "Both pass the same policy gate (§58); placement is a policy choice, not a
fork." §58: "The gate also decides PLACEMENT: server/edge (default), a Vercel Sandbox Firecracker
microVM …, or — only when the policy profile allows it and a client runtime is detected — a
governed client tier (§9.4). … The rule holds regardless of tier or placement: plan or code,
server or client, nothing executes until policy clears." Satisfies FR-001, FR-002, NFR-002.

**Alternatives considered.** A separate client-only render path (a fork) — rejected: the doc is
explicit that placement is "not a fork" and the same IR is projected everywhere. Deciding
placement *before* the gate — rejected: would allow un-cleared output onto a tier.

---

## D2 — Three policy-selected places, ordered most-trusted-boundary-first (the ladder)

**Decision.** Exactly three places, picked as a ladder (the highest *allowed* boundary, defaulting
to server): (1) **server / edge** (default) — run on the trusted server, ship inert HTML + Solid
islands; (2) **server sandbox** — a Vercel Sandbox Firecracker microVM for heavy/untrusted
server-side runs; (3) a **governed client tier** — Worker → QuickJS-WASM/SES — only when policy
allows and a runtime is detected. Server stays the default; the client is never the
fallback-of-record.

**Rationale.** §58.2: "Ever Zero executes generated output in one of three policy-selected places:
server/edge (default), a Vercel Sandbox Firecracker microVM (heavy / untrusted server-side runs —
ephemeral, egress-firewalled), or a governed client tier … Server-side remains the default; the
client is an option, never the fallback-of-record for anything the gate has not cleared." The
brief frames it as "the placement ladder (most-trusted boundary first; policy picks the highest
allowed)." Satisfies FR-003, FR-004, NFR-004.

**Alternatives considered.** Client-first for capable devices — rejected: §58.2 fixes server as the
default. A two-place model (server vs client) omitting the microVM — rejected: §58.2 names three,
and the Firecracker microVM is the recommended host for heavy/untrusted server runs and the eval
harness.

---

## D3 — Server sandbox = Vercel Sandbox (Firecracker microVM), egress-firewalled, hard-timed, ephemeral

**Decision.** Heavy or untrusted *server-side* execution (a build step, a data transform, the eval
harness) runs in an ephemeral Vercel Sandbox Firecracker microVM via `@vercel/sandbox`, with the
egress firewall locked to the active profile's allowlisted hosts and a hard timeout, torn down
after the run. It sits behind a typed `ServerSandbox` seam so the backend is swappable.

**Rationale.** §58.2 names "a Vercel Sandbox Firecracker microVM (heavy / untrusted server-side
runs — ephemeral, egress-firewalled)." Brief findings: Vercel Sandbox is GA (Jan 30 2026),
"a compute primitive designed to safely run untrusted or user-generated code," each sandbox "a
secure Firecracker microVM with its own filesystem and network," with a configurable egress
firewall and hard timeouts; SDK/CLI open-source. Satisfies FR-005.

**Alternatives considered.** Running heavy code in the main server process — rejected: §58.2 and
Appendix F require strong isolation for untrusted runs. Hard-wiring Vercel Sandbox with no seam —
deferred to the Open Question below; the seam is designed in regardless so the abstraction can land
without reworking placement.

---

## D4 — Client boundary ladder: Web Worker (default) → QuickJS-in-WASM (zero capabilities) → SES Compartment

**Decision.** When the client tier is selected, execution runs in a **Web Worker** (separate
global, no DOM, no cookies, CSP-locked `connect-src`, postMessage allow-list) as the default
(`allow-worker`). For untrusted generated code (`allow-worker-quickjs`), it escalates to a
**QuickJS-in-WASM** interpreter *inside* that Worker, with the guest injected **zero** host
capabilities (no host `fetch`). An **SES Compartment / `lockdown()`** is the in-realm OCap option
where a WASM hop is too heavy. `ShadowRealm` would be ideal but is deferred (not cross-browser).

**Rationale.** §9.4: "The client boundary is a Web Worker, not an iframe. When execution runs
client-side, it runs in a Web Worker (separate global, no DOM, no cookies, CSP-locked connect-src,
postMessage allow-list); for untrusted generated code, a QuickJS-in-WASM interpreter inside that
Worker (the guest gets no injected host capabilities — no host fetch), or an SES Compartment /
lockdown() … ShadowRealm would be ideal but is not yet shipping cross-browser." Brief:
`quickjs-emscripten` is the shipping path ("safely execute untrusted JavaScript in your
JavaScript"); the critical caveat is "you must not run untrusted code if enabling fetch" — so the
boundary is real only if nothing is injected. SES (`lockdown()` + `Compartment`) is production-grade
in-realm OCap (MetaMask, Agoric). Satisfies FR-008, FR-009, FR-015.

**Alternatives considered.** An iframe sandbox — rejected by Constitution P6 / §9.4 (no iframe for
human projection, ever). Injecting a host `fetch` for convenience — rejected: leaks host cookies
(brief caveat). `ShadowRealm` as the boundary — rejected for now: not shipping cross-browser.

---

## D5 — Trusted Types / CSP / Shadow DOM are defense-in-depth, NOT the sandbox

**Decision.** Client-tier responses apply CSP nonces + `require-trusted-types-for 'script'` +
Shadow DOM as **portable defense-in-depth**, explicitly treated as **Chromium-enforced only**
(Firefox / Safari / WebKit "in progress"). The *real* client boundary is always the Worker/WASM/SES
tier; the hardening stack is never the sole guard. On browsers where Trusted Types is unenforceable,
the **settled default is server-fallback**: the framework refuses client execution and serves the
request server-side, recording a `PlacementEvent` (FR-021). An operator MAY explicitly relax this per
opted-in route; even then the Worker/WASM/SES boundary and the gate-before-execution floor still hold.

**Rationale.** §9.4: "Strict CSP with nonces + require-trusted-types-for 'script' (Chromium-
enforced; Firefox/Safari in progress, so it is defense-in-depth, not the sandbox) neutralizes
DOM-XSS sinks; Shadow DOM encapsulates styles and markup. The real client boundary is the
Worker/WASM/SES tier below." Brief: a W3C polyfill exists but the *enforcement* directive is
ignored on non-supporting browsers, so Trusted Types "cannot be the sole client guard." Satisfies
FR-013, NFR-001.

**Alternatives considered.** Treating Trusted Types as the sandbox — rejected: it is Chromium-only
and ignored elsewhere; that would be a real defect. Dropping the hardening on non-Chromium — partly
rejected: it is still defense-in-depth where present. Proceeding on the Worker/WASM boundary alone as
the *default* on Firefox/Safari/WebKit — rejected as the default: the safe direction is always toward
the trusted server (NFR-004); proceeding remains available only as an explicit per-route operator opt-out.

**Settled.** **Trusted-Types-unenforceable fallback contract = server-fallback (default).** Where
`require-trusted-types-for 'script'` cannot be enforced, refuse client execution and fall back to
server rendering, recording a `PlacementEvent`. This costs the client-tier benefit on
Safari/Firefox/WebKit, accepted deliberately: Trusted Types is defense-in-depth, not the sandbox, and
server-fallback is the standing guarantee whenever a governance layer cannot be enforced. (FR-021,
spec acceptance #8.)

**Shipped status (2026-06, spec↔code).** The *seam* is fully present — `'trusted-types-unenforceable'`
is a first-class `PlacementReason` in `@ever-zero/core` (`packages/core/src/policy/placement.ts`),
`@ever-zero/runtime` (`packages/runtime/src/placement/contracts.ts`), and `@ever-zero/kit-html`
(`packages/plugins/kit-html/src/policy/placement.ts`), and the kit-html decider already routes to
`server-edge` with that reason and emits a `PlacementEvent` when the branch runs. But the **default is
not yet flipped to server-fallback**: kit-html gates the branch behind
`PlacementOptions.fallbackWhenTrustedTypesUnenforceable`, which currently **defaults to PROCEED**
(its JSDoc still says "Default here: PROCEED … The opposite policy is one flag away"), and
`@ever-zero/runtime`'s `decide()` does not evaluate `caps.trustedTypesEnforced` at all — it carries a
`TODO(NEEDS-CLARIFICATION)` and proceeds to the client tier. The spec decision stands as the target
contract; the code work to realize it is recorded under "Known gaps / follow-ups" below. (Docs-only
pass — no code edited here.)

---

## D6 — Capability detection marks a request client-eligible

**Decision.** Per request, the framework detects observed runtime capabilities — Web Worker support
(execution), WebGPU / WebLLM availability and the browser Prompt API (the client *model* path), and
Trusted-Types enforcement (hardening) — and marks the request **client-eligible**. The placement
decision consults this signal; absent the opt-in *or* a detected runtime, the request is served
server-side.

**Rationale.** §12.1: the client tier "activates only when the route / output-mode opts in and a
client runtime (WebGPU / WebLLM or the browser Prompt API) is detected; otherwise the request falls
back to the edge." §12.1 trade-offs: "capable devices render locally, everyone else falls back to
the edge — and the policy gate, not just device capability, decides whether client execution is
permitted." §34 Table 4 names the in-browser backend family (WebLLM/WebGPU). §60: "Where policy
allows and a client runtime is present …". Satisfies FR-006, FR-007.

**Alternatives considered.** Assuming capability from a User-Agent string — rejected: §12.1 wants an
actual detected runtime; UA sniffing is unreliable. Persisting eligibility for a session — rejected
in the edge case: a runtime can disappear mid-session (GPU lost), so re-detect per render.

---

## D7 — `clientExecution` + `allowedExecutionProfiles` on the profile, default deny

**Decision.** The active `SafetyProfile` (from `016`) gains two placement fields: a
**`clientExecution`** setting (`deny | allow-worker | allow-worker-quickjs`) and an
**`allowedExecutionProfiles`** allowlist. **Default
profiles set `deny`.** An output whose required execution profile is not in the allowlist is refused
the client tier. The fields are added to the existing profile; the gate's banned-pattern/allowlist/
budget/SRI machinery is reused unchanged.

**Rationale.** §58: "The profile carries a clientExecution setting (deny | allow-worker |
allow-worker-quickjs) and an allowedExecutionProfiles allowlist; default profiles
deny client execution, nothing runs client-side unless the gate explicitly allows it, and disallowed
client output falls back to server rendering." The profile type carries
`allowedExecutionProfiles: "standard" | "isolated-vm" | "sandbox-worker" | "sandbox-iframe" |
"sandbox-shadowrealm"` — the sandbox tier is a *policy-selected capability*. Satisfies FR-010,
FR-011, FR-012, CON-001.

**Alternatives considered.** A separate placement config object divorced from the profile — rejected:
§58 puts these *on the profile*, so trust level and placement co-vary. Allowing client execution by
default — rejected: §58 mandates default-deny.

---

## D8 — What stays rejected: browser-Babel, runtime-npm (JSPM), Preact

**Decision.** The client tier accepts only **already-compiled or declarative** output (the cleared
json-render IR plan, or output Oxc already compiled server-side). It performs **no** in-browser
transpile (browser-Babel), **no** runtime-npm resolution (JSPM), and does **not** hydrate Preact.
Ever Zero has a **policy engine** and an **execution-profile/placement model**, not a browser
materializer.

**Rationale.** §58: "Ever Zero has a policy-gate model
(§58) and an execution-profile/placement model, while still rejecting browser-Babel and Preact.
Client-side execution is not rejected: it is supported as a governed, policy-gated tier (§9.4,
§12.1)." §4 deferred list: "In-browser TRANSPILE and runtime-npm (JSPM) — a browser
materializer — stay shelved … (Governed client-side EXECUTION of already-compiled/declarative output
is supported and policy-gated, §9.4 / §12.1 — only browser-Babel and runtime-npm are deferred.)"
Appendix L.2: "No client tier needs runtime npm yet." Satisfies FR-018,
CON-002.

**Alternatives considered.** A full browser materializer — rejected explicitly:
Ever Zero compiles server-side with Oxc and hydrates Solid; browser-Babel/JSPM/Preact stay shelved.

---

## D9 — Determinism is preserved across placement

**Decision.** Moving projection to the client MUST NOT make output probabilistic. The projection
layer recovers determinism regardless of placement; a golden snapshot pinned on the server
reproduces on the client for the same `(intent, data-version, seed)`.

**Rationale.** Constitution P3: "Every response that reaches a client MUST be recovered to
determinism at the projection layer … For a fixed `(intent, data-version, seed)` the projected
output MUST be reproducible and pinnable as a golden snapshot." §60: client projection runs "under
the same policy gate (§58) and the Worker / WASM client boundary (§9.4)." §12.1 scopes the client
path to Tier-2 template-fill (deterministic projection over a shipped slice), keeping probabilistic
Tier-3 on the server. Satisfies FR-019, NFR-003.

**Alternatives considered.** Allowing a different client renderer to diverge from the server — rejected:
the same IR projects to the same output; placement changes where, not what.

---

## Resolved by Governance

- **Trusted-Types-unenforceable fallback — RESOLVED: server-fallback (default).** Where
  `require-trusted-types-for 'script'` cannot be enforced (Firefox / Safari / WebKit), the framework
  refuses client execution and falls back to server rendering, recording a `PlacementEvent` (D5,
  FR-021, spec acceptance #8). Trusted Types is defense-in-depth, not the sandbox; an operator MAY
  relax this per opted-in route but the Worker/WASM/SES boundary and gate-before-execution floor hold.

## Open items routed to Governance (genuine doc gaps)

- **[NEEDS CLARIFICATION] Server-sandbox provider abstraction.** Is Vercel Sandbox the single fixed
  backend, or a swappable `SandboxProvider` seam (E2B / self-hosted Firecracker / `isolated-vm`)?
  (D3, NFR-005.) Couples to the hosting story but is a hard dependency for self-hosters.
- **[NEEDS CLARIFICATION] Default profile for a client-eligible route.** `balanced` or `strict` (the tighter choice for user-facing production)?
  (D7.) The doc should pin one.
- **[NEEDS CLARIFICATION] Default untrusted-client boundary.** QuickJS-WASM (heavier first-load) or
  SES `lockdown()` (lighter) as the default untrusted boundary, with QuickJS-WASM reserved for the
  `strict` profile? (D4, NFR-006.)
- **[NEEDS CLARIFICATION] `ever.yml` opt-in shape.** The exact declarative key for opting a route/
  output-mode into the client tier (e.g. `execution: { placement: client, profile: strict,
  clientExecution: allow-worker-quickjs }`) must match existing `ever.yml` conventions (scaffold),
  not inspected here. (FR-020.)
- **[NEEDS CLARIFICATION] Unit-test runner.** The design doc names no unit-test runner. Vitest is
  chosen for consistency with the Vite 8 substrate (Appendix L.1), not from the doc.

---

## D10 — Shipped seam topology: one contract, three conforming surfaces

**Decision.** The placement contract is realized across **three** vendor-free, gate-cleared-only
surfaces that must stay structurally equivalent (NFR-008):
1. **`@ever-zero/core`** — `packages/core/src/policy/{placement,profile,runtime-capabilities,sandbox}.ts`,
   re-exported from `@ever-zero/core/policy` (`packages/core/src/policy/index.ts`). The authoritative typed
   seam: `ExecutionPlacement`, `ClientBoundary`, `PlacementProfile`, `PlacementDecision`,
   `PlacementReason`, `ClientRuntimeCapabilities`/`ClientRuntimeDetector`, `ServerSandbox`,
   `ClientSandbox`, `ClientModelTier`, `PlacementEvent`, plus constants `EXECUTION_PLACEMENTS`,
   `CLIENT_BOUNDARIES`, `EXECUTION_PROFILE_NAMES`, `PLACEMENT_FLOOR`, and guards
   `isClientPlacement`/`isWellFormedPlacement`/`supportsClientExecution`/`supportsClientModel`.
2. **`@ever-zero/runtime`** — `packages/runtime/src/placement/{decide,ladder,detect,fallback,contracts,index}.ts`.
   The decision *logic*. It currently **mirrors** the core contract structurally in `contracts.ts`
   behind a `TODO(M0)` ("when `@ever-zero/core` exports the placement contracts, collapse this file to
   `export type { … } from "@ever-zero/core/policy"`"). It brands the required execution profile on the
   `GatePass` as `requiredProfile` and exposes `asGatePass(cleared, requiredProfile)`. The decision
   function is `decide`, re-exported at the package root as **`decidePlacement`**
   (`packages/runtime/src/index.ts`), with `classify`→`classifyClientCaps`, `isRefusal`→`isPlacementRefusal`.
3. **`@ever-zero/kit-html`** — `packages/plugins/kit-html/src/policy/placement.ts` (re-exported from
   `…/policy/index.ts`). The kit's policy-gate placement hook with its own local type copy (imports
   `GatePass`/`SafetyProfile`/`Host` from the kit's `./types`). It carries the required profile as an
   optional `requiredExecutionProfile` on the `PlacementRequest`, adds an optional `wasm?` capability,
   and a `PlacementOptions` wiring object (`onEvent`, `now`, `fallbackWhenTrustedTypesUnenforceable`).

**Rationale.** Constitution P8 / NFR-005 (everything swappable behind a typed interface); CON-001
(extend, do not fork 016). The runtime mirror is an intentional M0 measure until `@ever-zero/core/policy`
is consumed directly; the kit-html copy is the policy-gate hook the kit ships. All three are vendor-free
(no `@vercel/sandbox`, `quickjs-emscripten`, or `ses`) and decide only over a `GatePass`.

**Alternatives considered.** A single shared module imported everywhere — the eventual target (the M0
TODO), deferred only because `@ever-zero/core/policy`'s publish boundary was not yet wired when the runtime
and kit shipped. Forking the contract per surface — rejected (CON-001).

---

## Known gaps / follow-ups (code defects observed during this docs pass — NOT fixed here)

> Recorded per the docs-only rule: these are real code items found while aligning the spec to the
> implementation. No source or tests were edited in this pass.

1. **FR-021 default not yet live (server-fallback on Trusted-Types-unenforceable).** Spec/clarifications
   say the default is server-fallback, but:
   - `@ever-zero/kit-html` `createPlacementDecider` gates the branch behind
     `PlacementOptions.fallbackWhenTrustedTypesUnenforceable`, which **defaults to PROCEED** (off).
     *Fix:* default the flag to `true` (or invert to an opt-out `proceedWhenTrustedTypesUnenforceable`),
     keeping operator relaxation per-route.
   - `@ever-zero/runtime` `src/placement/decide.ts` does **not** read `caps.trustedTypesEnforced` (it has a
     `TODO(NEEDS-CLARIFICATION)` at the would-be guard and proceeds to `{ placement: 'client' }`).
     *Fix:* add the guard before returning `client`, emitting `'trusted-types-unenforceable'` via
     `fallbackToServer`, with a per-route opt-out.
   - Stale TODO/`[NEEDS CLARIFICATION]` markers referencing this as unresolved remain in
     `@ever-zero/core` `placement.ts` (the `PlacementDecider` JSDoc) and `sandbox.ts`, `@ever-zero/core`
     `profile.ts` (only re-default/boundary items remain there), and `@ever-zero/kit-html`
     `placement.ts` (the `PlacementReason` comment + the `PlacementOptions` JSDoc). *Fix:* update these
     to cite the settled FR-021 once the default is flipped.
   - `@ever-zero/core` `test/placement.test.ts` carries `it.todo("Trusted-Types-unenforceable fallback …
     NEEDS CLARIFICATION")` and `placement-decision.test.ts` has **no** trusted-types case. *Fix:*
     turn the todo into a real assertion and add the runtime fallback test (see tasks T011/T033).

2. **Backend plugins not yet scaffolded.** `@ever-zero/plugin-sandbox-vercel`, `@ever-zero/plugin-client-sandbox`,
   and `@ever-zero/plugin-client-detect` are referenced in JSDoc across `@ever-zero/core` and `@ever-zero/runtime`
   but the directories `packages/plugins/{sandbox-vercel,client-sandbox,client-detect}` **do not exist**.
   The seams (`ServerSandbox`, `ClientSandbox`, `ClientRuntimeDetector`) and the decision logic are
   shipped; the concrete backends (and the headless-browser boundary tests T014/T015) are still TODO.
   These remain open tasks in `tasks.md` (T004, T023, T024, T025), not deletions.

3. **`@ever-zero/runtime` M0 mirror still in place.** `packages/runtime/src/placement/contracts.ts`
   re-declares the contract instead of importing `@ever-zero/core/policy` (its own `TODO(M0)`). Collapsing
   it onto the core export is the consolidation tracked by NFR-008 / D10.

4. **`requiredProfile` vs `requiredExecutionProfile` divergence.** `@ever-zero/runtime` brands the required
   execution profile on the `GatePass` (`requiredProfile`); `@ever-zero/kit-html` carries it on the
   `PlacementRequest` (`requiredExecutionProfile`). Both default absent→`'standard'` and refuse when not
   allowlisted (FR-011/FR-023). Unifying on one location is a consolidation follow-up, not a defect.
