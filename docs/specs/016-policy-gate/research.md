# Phase 0 — Research: Policy gate for generated code; no-iframe interactivity

**Feature**: `016-policy-gate` · **Spec**: ./spec.md · **Plan**: ./plan.md

Every decision below is grounded in the design doc — primarily §9.3 (Tier-3 code, compiled by Oxc),
§9.4 (interactivity without iframes), §58 (the policy gate before compile),
§76.5 (budgets & denial-of-wallet), Appendix F (threat model), and Appendix L
("the MVP stack, decided") — and the
Constitution (Principle 6 especially). Decisions cite their anchor; genuine gaps are logged as
open clarifications, not decided.

---

## D1 — The gate is a precondition, not a score

**Decision.** Model the gate as a hard precondition the runtime calls between the Validate and
Compile stages of the §9.3 pipeline (`model emits TS/JSX → validate → gate → sandbox/compile →
cache`). On a pass it returns the SRI-pinned manifest; on a reject the runtime serves a safe
fallback. There is no code path to the `Transformer` (Oxc) that skips the gate.

**Rationale.** §58: "Ever Zero runs it through a policy gate before anything is compiled or executed
… The rule holds regardless of tier: plan or code, nothing executes until policy clears." §9.1:
"This is a hard gate, not a score." Constitution P6: "Regardless of tier, nothing executes until
the policy gate clears." NFR-002 makes unbypassability a constitutional invariant.

**Alternatives considered.** (a) An advisory risk *score* the pipeline may override — rejected;
§9.1 forbids a score. (b) A post-compile check — rejected; §58 requires the gate *before*
compile or execution.

---

## D2 — Reuse the Oxc AST for static analysis (one toolchain)

**Decision.** Parse generated code with `oxc-parser` to obtain the AST, then walk it for
banned-pattern, import-allowlist, and node-count checks. The *same* compiler family
(`oxc-transform`) transpiles after the gate passes.

**Rationale.** §9.3: "AST-validated" is the named guardrail, and Oxc is "the same transformer
that also compiles the model's generated components — one toolchain, consistent output."
Appendix L.1 Table 34: Oxc is fixed ("Rust-native TS+JSX to JS; same compiler as Vite 8 — zero
toolchain drift"). Parsing and transpiling with one Rust toolchain avoids drift between what the
gate inspects and what runs.

**Alternatives considered.** (a) A separate ESLint/Babel static pass — rejected; introduces a
second toolchain, and the doc explicitly rejects browser-Babel (§4: "rejecting
browser-Babel, Preact, and client-side execution"). (b) Regex/string scanning — rejected as the
*target* state; not robust against obfuscation; an AST is required to catch `new Function`, indirect
`eval`, etc.

**Shipped status (M0→M2).** The shipped gate (`packages/plugins/kit-html/src/policy/analyze.ts`)
currently implements the *final* check set + reject reasons as a **conservative source-level
(regex/token) scanner** biased to over-reject (a banned token even inside a string/comment trips a
rejection, which degrades to the safe fallback — fail-safe). The oxc-parser AST walk is a tracked
`TODO(M2)` that upgrades precision (avoids string/comment false positives) **without changing the
check set or reject reasons**. The scanner is *hardened* beyond the literal §58 spellings: it also
catches global-qualified + computed-member `eval`/`Function`/storage/cookie/process spellings,
`Request`/`XMLHttpRequest`/`navigator.sendBeacon` egress, and `ws(s)://` host literals — all additive
(FR-028). This is the pragmatic M0 of decision D2, with the AST walk as the M2 realization.

---

## D3 — Three ordered safety profiles with a shared floor

**Decision.** Ship `strict`, `balanced`, and `trusted` as named rule bundles ordered by
strictness (`strict` tightest, `trusted` loosest) over banned-pattern, allowlist, and budget
rules. All three share an **absolute floor** of guarantees that even `trusted` cannot drop below.

**Rationale.** §58: "enforces profiles (strict / balanced / trusted)." Spec FR-003 and
Acceptance #7 require the ordering. Spec NFR-001/002 and Constitution P6 imply some guarantees
are invariant across profiles (no-iframe, policy-before-execution).

**Open — `[NEEDS CLARIFICATION]`.** *Which* guarantees form the absolute floor — candidates:
the no-iframe rule, the inert-HTML default, and the SRI-pinning requirement. §58 orders the
profiles but names no floor. Routed to Governance (Constitution P6 strongly suggests no-iframe +
policy-before-execution are non-negotiable across all three).

**Alternatives considered.** (a) A single fixed policy — rejected; §58 requires three. (b)
Free-form numeric thresholds — kept as *within-profile* knobs but the three named bundles are the
selectable surface.

---

## D4 — Banned-pattern set taken verbatim from §58

**Decision.** The minimum banned set rejected by static analysis is: `eval`, `new Function`, raw
network `fetch`, and any access to cookies, storage, or `process`. Each profile may extend the
set; none may shrink below this minimum.

**Rationale.** §58 verbatim: "static banned-pattern analysis (no eval, no new Function, no raw
fetch, no cookie / storage / process access)." Constitution P6 repeats it. Spec FR-004.

**Alternatives considered.** None — the set is dictated by the doc. (Whether the minimum is part
of the absolute floor is the D3 clarification.)

---

## D5 — Module + network allowlists per profile; static check + runtime enforcement

**Decision.** Imports are checked against the active profile's **module allowlist** statically
(reject any off-list import). Network hosts are checked against the **network-host allowlist**
both statically *and* enforced at execution time via the CSP-locked `connect-src` directive and
the Worker's connect-allowlist.

**Rationale.** §58: "module + network allowlists." §9.4: the Worker has a "CSP-locked
connect-src, postMessage allow-list," and responses are hardened with strict CSP — i.e. hosts are
also enforced at runtime, not only statically. Spec FR-005/006 and Acceptance #3/#4 ("reject … or
the runtime MUST block the connection at execution time").

**Open — `[NEEDS CLARIFICATION]`.** The precise division between static rejection and
runtime-only enforcement for hosts and capabilities. The design names both mechanisms but does
not fully specify which restrictions are static vs. execution-time (spec Clarifications #1).

**Alternatives considered.** (a) Static-only — rejected; code can defer a banned action to
runtime (spec Edge case). (b) Runtime-only — rejected; §58 requires static allowlist analysis at
the gate.

---

## D6 — Budgets: code-ceilings at the gate, spend-caps from the runtime

**Decision.** The gate enforces the **code budgets** — max imports, max execution time, max node
count — at analysis time. The **spend budgets** — per-client and per-route caps — are read from
the runtime budget subsystem; when a spend cap is exceeded the runtime degrades to the cheap-tier
(cached/template) default rather than synthesizing.

**Rationale.** §58: "budgets (max imports, execution time, node count)." §76.5: "Per-client and
per-route budget caps bound spend before it happens. When a client or route exceeds its cap, the
runtime degrades to the cheap-tier default … rather than synthesising." Spec FR-007 (code
budgets) and FR-020 (spend caps); the latter is the denial-of-wallet defense.

**Alternatives considered.** (a) Put spend-caps inside the gate — rejected; spend/rate-limiting
is a runtime cross-cutting concern (§76.5, §37), the gate *reads* the signal. (b) Drop the
cheap-tier degrade and hard-fail — rejected; §76.5 requires the visitor still gets a page.

---

## D7 — Supply-chain: auto-resolve latest, then freeze to an SRI-pinned manifest

**Decision.** For third-party dependencies, auto-resolve the latest acceptable versions, freeze
them, and pin each by a subresource-integrity hash into a reviewable manifest. On every fetch,
verify the fetched content against the pinned digest; a mismatch rejects. The manifest is the
**out-of-repo code cache** record, never committed to the data repo.

**Rationale.** §58: "Dependencies are pinned with subresource-integrity hashes into a reviewable
manifest — auto-resolve the latest, then freeze." Appendix L: "its supply-chain pinning
(auto-resolve latest, then freeze to an SRI-pinned manifest), a good pattern for Ever Zero's
out-of-repo code cache." Spec FR-008/009, NFR-005. Constitution P1: generated/built artifacts are
cached *outside* the repo.

**Open — `[NEEDS CLARIFICATION]`.** Whether a cached, previously-gated artifact must be
**re-gated** when its pinned deps are later re-resolved, or whether the freeze makes re-gating
unnecessary on the hot path (spec NFR-003 / Clarifications #5).

**Alternatives considered.** (a) Trust-on-first-use without pinning — rejected; allows silent
drift (spec Edge case). (b) Commit the manifest to the data repo — rejected; Constitution P1
(facts, never code).

---

## D8 — No-iframe delivery: server-side execution → inert HTML + Solid signal islands

**Decision.** The default delivery is: execute the Agent's output on the trusted server/edge,
ship the browser already-rendered, inert HTML plus serialized state, and hydrate as declarative
Solid signal islands. Generated code never reaches the client as script on the default path.

**Rationale.** §9.4: "Run generated code server/edge-side; ship inert HTML … the generated code
never reaches the client as script." "Hydrate as declarative signal islands. With Solid's
fine-grained signals, most interactivity … is reactive data flow, not arbitrary code." §58: "the
output ships as inert HTML + Solid islands." Appendix L.3 Table 36: Solid is the MVP default
renderer. Spec FR-011/012.

**Alternatives considered.** (a) Ship generated client JS — rejected; §9.4 / Constitution P6
forbid generated code reaching the client as script. (b) iframe-embedded UI — rejected; the whole
point of §9.4 ("Why no iframe").

---

## D9 — Hardening stack as defense-in-depth on every response

**Decision.** Every browser response is served under a strict CSP (with nonces) that requires
Trusted Types for script (`require-trusted-types-for 'script'`), and the generated output's
markup and styles are encapsulated via Shadow DOM. These are layered: removing any one layer MUST
NOT silently pass the gate.

**Rationale.** §9.4: "Strict CSP with nonces + require-trusted-types-for 'script' (now
cross-browser) neutralizes DOM-XSS sinks; Shadow DOM encapsulates the output's styles and
markup." §58: "under CSP + Trusted Types". Spec FR-013/014, NFR-004.

**Open — `[NEEDS CLARIFICATION]`.** The minimum supported browser baseline and the
graceful-degradation policy when Trusted Types or Shadow DOM is unavailable. §9.4 says
"cross-browser" but states no baseline or fallback (spec Clarifications #3).

**Alternatives considered.** (a) Rely on a single control (e.g. CSP only) — rejected; NFR-004
requires layered defense. (b) Skip Shadow DOM and use global CSS scoping — rejected; §9.4 names
Shadow DOM explicitly for encapsulation.

---

## D10 — Worker, never iframe; QuickJS-in-WASM for the highest-assurance case

**Decision.** The *only* sanctioned path for genuinely dynamic client-side logic is a
capability-stripped Web Worker — separate global, no DOM, no cookies, CSP-locked `connect-src`,
`postMessage` allow-list. For the highest-assurance case, a QuickJS-in-WASM interpreter runs
inside that Worker. An iframe is never used as an isolation boundary.

**Rationale.** §9.4: "The escape hatch is a Web Worker, not an iframe. Genuinely dynamic client
logic runs in a Worker (separate global, no DOM, no cookies, CSP-locked connect-src, postMessage
allow-list); for the highest assurance, a QuickJS-in-WASM interpreter inside that Worker.
(ShadowRealm would be ideal but is not yet shipping in browsers.)" Constitution P6 / spec
FR-015/016/017, NFR-001.

**Open — `[NEEDS CLARIFICATION]`.** The rule determining when the QuickJS-WASM tier is *required*
versus when the plain capability-stripped Worker suffices. §9.4 says "for the highest assurance"
with no selection rule (spec Clarifications #2).

**Alternatives considered.** (a) `ShadowRealm` — explicitly deferred by the doc ("not yet
shipping in browsers"). (b) iframe sandbox — forbidden by Constitution P6 and §9.4 "Why no
iframe." (c) Plain Worker only (no WASM tier) — kept as the default, with QuickJS-WASM as the
escalation for highest assurance.

---

## D11 — Generated code is untrusted; the framework owns the trust boundary

**Decision.** All generated code is treated as untrusted (it arrives branded `Untrusted<T>` per
feature 002 / Appendix F). The gate grants it no ambient authority and strips escape/capability
access. The framework owns the trust boundary — generated code is never trusted by default.

**Rationale.** §9.3: "Generated code is untrusted: AST-validated, stripped of escape/ambient
capabilities, run sandboxed." §9.4: "The framework owns the trust boundary so generated code is
never trusted." Appendix F: "the model is never trusted … generated code never runs with
authority"; the "Generated-code escape" row mitigates with "Sandboxed Worker/WASM; no ambient
authority; CSP; DSL, not arbitrary code." Spec FR-018.

**Alternatives considered.** None — non-negotiable per Appendix F and Constitution P6.

---

## D12 — Reject → safe fallback + observable event

**Decision.** When the gate rejects code, or a spend cap is breached, the runtime serves a safe
cheap-tier (cached/template) response so the visitor always gets a usable page, and records the
rejection / cap-breach as a traced, observable event available for review.

**Rationale.** §76.5: "A cap hit is a traced event and an anomaly signal, not a silent failure …
the visitor still gets a page, the wallet stays shut." §9 / "Validate, then repair, then fall
back … persistent failure falls back to a safe hand-written template. The user never sees a broken
render." Spec FR-010/019/020.

**Alternatives considered.** (a) Serve an error page on reject — rejected; §9/§76.5 require a
usable page. (b) Silent failure — rejected; §76.5 requires a traced event.

---

## D13 — Browser baseline and graceful degradation (OPEN)

**Open — `[NEEDS CLARIFICATION]`.** The minimum supported browser baseline and the behaviour of
the hardening stack when Trusted Types or Shadow DOM is unavailable. The design (§9.4) asserts the
controls are "now cross-browser" but does not state a baseline or a degradation policy. This is a
genuine gap, not a decision; recorded here and routed to Governance.

---

## D14 — Profile-selection authority (OPEN)

**Open — `[NEEDS CLARIFICATION]`.** Who or what selects the active safety profile for a given
route or deployment — operator-only, or may the model choose it. §58 names the three profiles but
not the selector. The natural home is declarative `ever.yml` config (cf. §65.3 `render:` block,
e.g. a `render.profile` key), which would make it operator-set and Agent-readable but not
model-*chosen* — but the doc does not state this. Recorded as a gap; routed to Governance.

---

## D15 — v2: the gate decides placement, over the same cleared artifact (shipped)

**Decision.** Add the placement axis as a **separate `PlacementDecision` constructed only over a
`GatePass`** — `{ placement: "server-edge"|"server-sandbox"|"client", boundary?, reason, cleared:
GatePass }` — plus the profile delta `clientExecution` (default `"deny"`) / `allowedExecutionProfiles`
/ `placementFloor`. The gate-side default is `deny → server-edge`.

**Rationale.** §58/§58.2: the gate also decides placement among three policy-selected places; §9.4:
"placement is a policy choice, not a fork." Constructing the decision over a `GatePass` (never a
`GateReject` or raw output) type-enforces "nothing runs that the gate did not clear" (NFR-002, P6).

**Shipped status.** `packages/core/src/policy/{placement.ts, profile.ts, sandbox.ts}` (seam) +
`packages/plugins/kit-html/src/policy/placement.ts` (`createPlacementDecider`) +
`packages/runtime/src/placement/{decide,ladder,detect,fallback}.ts` (wiring). The decision logic +
sandbox host backends are owned by feature `026-client-execution-tier`; `016` owns the contract shapes.

**Alternatives rejected.** A `placement` field added to `GatePass` — not how it shipped; a *separate*
decision over the cleared `GatePass` keeps the safety machinery un-forked and makes placement strictly
post-gate (the original v2 spec wording "the result MUST include a placement" is satisfied by the
`PlacementDecision` referencing the cleared `GatePass`).

## D16 — v2: the gate is the self-healing loop's failure signal (shipped)

**Decision.** The exact-error feedback the heal loop re-prompts against is the typed **`CompileError`**
(`{ stage, message, location?, span?, ruleId?, rejectReason?, raw? }`). A validate-stage `GateReject`
is mapped into a `CompileError` (carrying the gate's `reason`→`rejectReason` + `ruleId`) via
`buildValidateError`/`validateError`. Retries re-enter the *same* gate; exhaustion routes to the safe
fallback. The gate's own `GateReject` stays `{ ok:false, reason, ruleId? }` (not widened).

**Rationale.** §9.3: "re-prompt with the exact compiler/validator error (message, location, offending
span)"; §9: "Validate, then repair, then fall back." Keeping the detail in the loop's `CompileError`
(owned by 029) rather than on `GateReject` keeps 016's gate contract minimal and lets 029 own the
re-prompt vocabulary (029 CON-001).

**Shipped status.** `packages/runtime/src/tiers/synthesis/{contracts,feedback,heal-loop,attempt,
fallback}.ts` + `packages/plugins/kit-html/src/engine/heal.ts`. The attempt pipeline is
`regenerate → transpile → policyGate.gate → sandbox-load`; a `GateReject` is the validate-stage failure.

## Implementation status & known gaps / follow-ups (recorded; NOT changed in this docs-only pass)

- **AST upgrade (M2).** `analyze.ts` is a source-level scanner (D2 shipped status). The oxc-parser AST
  walk is the M2 target; until then the scanner can match banned tokens inside string/comment literals
  (it biases to over-reject → safe fallback). Tracked, not a defect.
- **No shipped human-render CSP/Trusted-Types response-header builder.** `hardening.contract.md`'s
  illustrative `Content-Security-Policy:` *response header* (with `script-src 'nonce-…'
  'strict-dynamic'` + `require-trusted-types-for 'script'` + `trusted-types <policy>`) is **not** emitted
  by a shipped header builder on the human render path. CSP ships today as the MCP-Apps `<meta
  http-equiv>` bundle CSP (`kit-html/src/projection/mcp-apps.ts`) and the grounding-derived allowlists
  (`proto-mcp-apps/src/meta-ui/derive-csp.ts`). A first-party human-render header builder + a named
  Trusted Types policy installer is a follow-up. (Documented in spec "Known gaps" + the hardening
  contract's status note.)
- **No shipped runtime Worker/QuickJS-WASM/SES host.** The client boundary is a typed `ClientSandbox`
  seam (`core/src/policy/sandbox.ts`, `kit-html/src/policy/placement.ts`). The concrete client-sandbox
  runtime host is a plugin owned by feature 026 and is not yet a wired client-eval path. The no-iframe
  and gate-cleared-only invariants are type-enforced regardless.
- **No `@ever-zero/plugin-policy-gate` package.** The default gate ships in `@ever-zero/kit-html`. If a standalone
  package is ever wanted it would re-export the kit's policy modules; not planned.
- **Spec/plan file-path drift was docs-side, now reconciled.** The planned per-file split + the
  `policy-gate`/`ui/hardening`/`runtime/pipeline` paths predated the consolidation into `@ever-zero/kit-html`
  + `runtime/tiers/synthesis` + `runtime/placement`. The plan's "As-built mapping" table + the spec's
  "Implementation status" section reconcile every reference; the source code was not changed.

## Reference note

The execution-profile model follows Renderify (MIT), credited in the root `CREDITS.md`. The
**security policy engine** (policy-before-execution gate, profiles, banned-pattern analysis, budgets)
and the **supply-chain pinning** (auto-resolve latest → freeze to an SRI-pinned manifest) are Ever
Zero's own implementation (Appendix L). Browser-Babel transpile, Preact hydration, and in-browser
materialization (fetch → lex → rewrite → blob → import) are **not** implemented (§4); CSP + Trusted
Types + Shadow DOM add browser-level guards (§58).
