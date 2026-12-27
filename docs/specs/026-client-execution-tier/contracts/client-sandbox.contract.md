# Contract: ClientSandbox — the governed client execution boundary

**Feature** `026-client-execution-tier` · **Spec** ../spec.md · **Plan** ../plan.md · **Data model** ../data-model.md

**Design anchors:** §9.4 ("Interactivity without iframes" — the Web Worker → QuickJS-WASM/SES boundary; Trusted Types is Chromium-enforced defense-in-depth, not the sandbox; iframe is banned), §58 (`clientExecution` profile setting), §12.1 (the client tier; progressive-enhancement fallback), §60 ("the client can be a tier"), Appendix F (generated-code escape: sandboxed Worker/WASM, no ambient authority). Constitution **P6** (Sandboxed Execution — No iFrames, Ever).

This is the boundary the `client` placement (`./placement.ts`) executes in. The concrete implementation is the plugin `@ever-zero/plugin-client-sandbox`; this contract is vendor-free (no `quickjs-emscripten`, no `ses` named here — only the boundary rules). Anything that runs here has **already** passed the policy gate (`016`) — the client tier never executes un-cleared output (FR-002, FR-012, NFR-002).

> **Shipped status (2026-06):** the `ClientSandbox` *seam* (the interface in this contract) is implemented in `@ever-zero/core` (`packages/core/src/policy/sandbox.ts`). The concrete backend plugin `@ever-zero/plugin-client-sandbox` (and the headless-browser boundary tests proving no host `fetch`/DOM/cookies leak — tasks T014/T015) is **not yet scaffolded**; the type-level shape is asserted today in `packages/core/test/placement.test.ts`. See plan.md "Implementation status".

---

## The boundary ladder (most-trusted-first; only ever escalates trust or falls to the server)

| Boundary | Selected when | Guest gets | Notes |
|---|---|---|---|
| `worker` | `clientExecution: allow-worker` | a separate global, **no DOM**, **no cookies** | the default client boundary (FR-008) |
| `worker-quickjs` | `clientExecution: allow-worker-quickjs` + untrusted code | **zero** injected host capabilities (no host `fetch`) | QuickJS-in-WASM inside the Worker (FR-009) |
| `worker-ses` | in-realm OCap where a WASM hop is too heavy | a `lockdown()`ed Compartment, no ambient authority | SES; `ShadowRealm` deferred (not cross-browser) (FR-009) |

**Rule (FR-015):** the ladder MUST only move **up** in trust (`worker` → `worker-quickjs`/`worker-ses`) or **out** to `server-edge`. It MUST NEVER downgrade isolation to keep execution on the client (e.g. run `worker-quickjs`-required output on a plain `worker`).

---

## Invariants the boundary MUST hold

1. **No iframe, ever (FR-017, P6).** An iframe MUST NOT be used as the isolation boundary for the human projection under any circumstance. (The agent-targeted MCP-Apps `ui://` host-supplied iframe of §36 is a different surface and out of scope.)

2. **Worker is capability-stripped (FR-008).** The Worker is a separate global with **no DOM access** and **no cookie access**; `connect-src` is CSP-locked to the profile's network allowlist; `postMessage` is restricted to an explicit allow-list. No ambient authority (Appendix F).

3. **QuickJS guest gets nothing (FR-009).** On `worker-quickjs`, the QuickJS-in-WASM guest is injected **zero** host capabilities. In particular **no host `fetch`** is exposed (a host `fetch` would leak host cookies — the `quickjs-emscripten` caveat: "you must not run untrusted code if enabling fetch"). The guest cannot reach `document`, `cookie`, `localStorage`, or any host global.

4. **SES is lockdown-first (FR-009).** On `worker-ses`, `lockdown()` MUST be applied before any guest code runs; the guest executes in a `Compartment` with no ambient authority.

5. **Trusted Types / CSP / Shadow DOM are defense-in-depth, NOT the sandbox (FR-013).** CSP nonces + `require-trusted-types-for 'script'` + Shadow DOM are applied as portable hardening, but treated as **Chromium-enforced only** (Firefox / Safari / WebKit "in progress"). They are never the sole guard; the real boundary is the Worker/WASM/SES tier. On a browser where Trusted Types is unenforceable, the **spec-target default is server-fallback**: the placement decision refuses client execution and serves the request server-side, recording a `PlacementEvent` with reason `trusted-types-unenforceable` (FR-021, spec acceptance #8). An operator MAY relax this per opted-in route; even then the Worker/WASM/SES boundary and gate-before-execution floor still hold. *(Shipped status: the branch + reason + event exist in `@ever-zero/kit-html` behind `PlacementOptions.fallbackWhenTrustedTypesUnenforceable`, currently defaulting to PROCEED; `@ever-zero/runtime` `decide()` does not yet read `caps.trustedTypesEnforced` — research.md "Known gaps".)*

6. **Already-compiled/declarative only (FR-018, CON-002).** The boundary accepts only the cleared json-render IR plan or output Oxc already compiled server-side. It MUST NOT perform an **in-browser transpile** (browser-Babel), **runtime-npm** resolution (JSPM), or **Preact** hydration — those remain rejected.

7. **Gate-before-execution (FR-002, NFR-002).** The boundary's `execute()` accepts only a gate-cleared value (a `GatePass`). There is no path that runs raw or rejected output.

8. **Determinism preserved (FR-019, P3).** Projecting the same IR in this boundary MUST yield the same output as the server tier for a fixed `(intent, data-version, seed)`.

---

## Acceptance (maps to spec.md scenarios)

- A plain Worker run never exposes `document`/`cookie`/host `fetch` to its code (browser-context test) — acceptance #3, #5.
- A `worker-quickjs` guest attempting `fetch(...)` or `document.cookie` is unable to resolve them (no such global) — acceptance #5, FR-009.
- An output requiring `worker-quickjs` on a device that can only provide a plain Worker falls back to `server-edge`, never to `worker` — acceptance #12, FR-015 (edge case).
- No code path in the boundary constructs an `<iframe>` — acceptance #10, FR-017.
- A browser without Trusted-Types enforcement still has the Worker/WASM boundary as the real guard; the hardening is reported as `chromium-enforced-only`. By the settled default the placement decision **refuses client execution and falls back to `server-edge`** (reason `trusted-types-unenforceable`, with a `PlacementEvent`) — acceptance #8, FR-013, FR-021.
