# Contract: Worker sandbox — the sole client-eval escape hatch (never an iframe)

**Feature** 016-policy-gate · **Design** §9.4 ("The escape hatch is a Web Worker, not an iframe.
Genuinely dynamic client logic runs in a Worker (separate global, no DOM, no cookies, CSP-locked
connect-src, postMessage allow-list); for the highest assurance, a QuickJS-in-WASM interpreter
inside that Worker. (ShadowRealm would be ideal but is not yet shipping in browsers.)"). §58.
FR-015/016/017, NFR-001. Constitution P6.

**The invariant.** Genuinely dynamic client-side logic — the rare case the inert-HTML + signal
islands default cannot express — runs in a **capability-stripped Web Worker**, and **nowhere
else**. An **iframe is never** used as the isolation boundary, under any circumstance.

> **Shipped shape (additive alignment note).** The Worker capability contract below ships as the
> typed **`ClientSandbox`** seam in `packages/core/src/policy/sandbox.ts` and
> `packages/plugins/kit-html/src/policy/placement.ts`:
> `ClientSandbox.worker = { noDom: true, noCookies: true, connectSrc, postMessageAllow }`, an optional
> `quickjs = { injectedCapabilities: never[], hostFetch: false }`, an optional
> `ses = { lockdownApplied: true }`, and `hardening = { cspNonce: true, trustedTypes:
> "chromium-enforced-only", shadowDom: true }`. The boundary type is `ClientBoundary =
> "worker" | "worker-quickjs" | "worker-ses"` — an iframe is **not representable** (FR-017).
> `ClientSandbox.execute(cleared: GatePass)` accepts ONLY a gate-cleared value (NFR-002).
>
> **KNOWN GAP (docs-only pass — not fixed here):** the CONCRETE runtime Worker host (spawn,
> `connect-src` enforcement, QuickJS-WASM/SES instantiation, `postMessage` channel) is a plugin owned
> by feature `026-client-execution-tier` and is not yet a shipped client-eval host. The no-iframe and
> gate-cleared-only invariants are type-enforced regardless. Tracked in spec "Known gaps / follow-ups".

## Worker capability strip (FR-015)

```ts
interface WorkerSandbox {
  isolation: "web-worker";          // NEVER "iframe" — an iframe is not a representable value (FR-017)
  capabilities: {
    dom: false;                     // no DOM access (§9.4)
    cookies: false;                 // no cookie access (§9.4)
    connect: Host[];                // CSP-locked connect-src allowlist (§9.4) — runtime host enforcement
    messageChannel: { allow: string[] }; // restricted postMessage allow-list (§9.4)
  };
  interpreter?: "quickjs-wasm";     // OPTIONAL highest-assurance tier inside the Worker (FR-016)
}
```

- **Separate global** — the Worker has its own global scope; no `window`, no `document`.
- **No DOM, no cookies** — structurally unavailable in the Worker context (§9.4, Acceptance #10).
- **Restricted connect** — outbound connections limited to the profile's host allowlist via the
  CSP-locked `connect-src` (FR-006 runtime side; cross-ref `hardening.contract.md`).
- **Restricted message channel** — only allow-listed `postMessage` types cross the host↔Worker
  boundary; everything else is dropped (§9.4).

## QuickJS-in-WASM tier (FR-016)

For the highest-assurance case, dynamic logic runs inside a **QuickJS interpreter compiled to
WASM**, hosted *within* the Worker — a second isolation layer (interpreter-in-Worker) so the code
never touches even the Worker's host realm directly.

- `ShadowRealm` is **explicitly deferred** — "would be ideal but is not yet shipping in browsers"
  (§9.4). It is NOT the MVP boundary.

> [NEEDS CLARIFICATION: the rule for when the QuickJS-WASM tier is REQUIRED vs. when the plain
> capability-stripped Worker suffices — §9.4 says "for the highest assurance" with no selection
> rule — spec Clarifications #2.]

## Invariants (asserted by the sandbox harness)

1. **Worker-only** — `isolation === "web-worker"`; the dynamic-client-logic path has no other
   sanctioned form (FR-015, Acceptance #10).
2. **No iframe, ever** — there is no representable iframe isolation value; any attempt to use an
   iframe as a boundary is rejected by type and by review (FR-017, NFR-001, Acceptance #11,
   Constitution P6).
3. **DOM/cookie-free** — `dom === false`, `cookies === false` (Acceptance #10).
4. **Allow-listed connect + messages** — outbound hosts and inbound/outbound message types are
   both restricted (FR-006/015, §9.4).
5. **Gate still applies** — code destined for the Worker is generated code and MUST have cleared
   the policy gate first (NFR-002, NFR-008 — the escape hatch does not bypass the gate's
   guarantees).
