# Contract: Browser hardening stack — CSP + Trusted Types + Shadow DOM

**Feature** 016-policy-gate · **Design** §9.4 ("Strict CSP with nonces +
require-trusted-types-for 'script' (now cross-browser) neutralizes DOM-XSS sinks; Shadow DOM
encapsulates the output's styles and markup") + §58 ("under CSP + Trusted Types"). FR-013/014, NFR-004/006.
Constitution P6/P11.

**The invariant.** Every browser response — plan-based or code-based, any tier — carries **all
three** layers. They are **defense-in-depth**: removing any one layer MUST NOT silently pass the
gate (NFR-004). This is a browser-level guard in addition to the policy
engine alone (§58).

> **Shipped status (additive alignment note).** What ships today:
> - **Inert default + no iframe (Layer-4 invariant + Layer-3 markup encapsulation goal):** the kit
>   renderer `packages/plugins/kit-html/src/renderer/render-html.ts` emits inert markup with
>   declarative island hook points (`data-ever-island` / `data-ever-hydrate` / `data-ever-node`),
>   never a `<script>` carrying generated code, never an `<iframe>` (FR-011/012/017).
> - **CSP (Layer 1):** ships as the **MCP-Apps projection bundle CSP** (`<meta http-equiv>` with a
>   restrictive `default-src 'none'` + per-axis allowlists + `frame-src`,
>   `packages/plugins/kit-html/src/projection/mcp-apps.ts`) and the **grounding-derived, fail-closed**
>   allowlists (`packages/plugins/proto-mcp-apps/src/meta-ui/derive-csp.ts`) — CSP is derived from the
>   grounded origins the component reads and NEVER widened to `*` (NFR-003).
> - **Trusted Types (Layer 2):** carried as the `ClientSandbox.hardening.trustedTypes:
>   "chromium-enforced-only"` declaration in the sandbox seam (`core/src/policy/sandbox.ts`); a named
>   Trusted Types **policy installer** on the human render path is a follow-up.
> - **Shadow DOM (Layer 3):** carried as `ClientSandbox.hardening.shadowDom: true`; a shipped
>   Shadow-DOM encapsulator on the human render path is a follow-up.
>
> **KNOWN GAP (docs-only pass — not fixed here):** there is no shipped first-party **human-render
> CSP/Trusted-Types response-header builder** emitting the illustrative `Content-Security-Policy:`
> header below. The header shape below is the TARGET; today the CSP invariants are met by the
> MCP-Apps bundle + grounding-derived allowlists. Tracked in spec "Known gaps / follow-ups".

## Layer 1 — Strict Content-Security-Policy with nonces (FR-013)

- A strict CSP is set on every browser response.
- It includes `require-trusted-types-for 'script'` (mandates Layer 2).
- Script execution is gated by a per-response **nonce**; no inline/eval script runs without it.
- `connect-src` is locked to the active profile's **network allowlist** (FR-006) — this is the
  *runtime* half of host enforcement (research D5).

```
Content-Security-Policy:
  default-src 'self';
  script-src 'nonce-<per-response-nonce>' 'strict-dynamic';
  connect-src <profile.network.allow…>;
  require-trusted-types-for 'script';
  trusted-types <policy-name>;
  object-src 'none'; base-uri 'none';
  frame-src 'none';            ← no iframe is ever embedded (Constitution P6 / FR-017)
```

> Header syntax is illustrative; the exact directive set is an implementation detail (spec
> Out-of-Scope: "Any specific … CSP header syntax … deferred to the implementation plan").

## Layer 2 — Trusted Types for script (FR-013)

- `require-trusted-types-for 'script'` is enforced (from Layer 1), so DOM-XSS injection sinks
  (`innerHTML`, `script.src`, …) reject untyped strings.
- A named Trusted Types policy is installed; only typed values pass the sinks.

## Layer 3 — Shadow DOM encapsulation (FR-014)

- The generated output's **markup and styles** are encapsulated in a Shadow DOM boundary, so
  generated styling cannot leak into or be reached from the host page (§9.4).
- The **primary content projection MUST remain crawlable/indexable** despite encapsulation
  (NFR-006, Constitution P11) — Shadow DOM encapsulates styling/markup scope, it MUST NOT hide the
  indexable content.

## Invariants (asserted by the response harness)

1. **All-three-present** — a response missing CSP **or** Trusted Types **or** Shadow DOM is a gate
   failure, not a warning (NFR-004, Acceptance #9).
2. **No-iframe** — `frame-src 'none'`; no isolation iframe is ever embedded (FR-017, NFR-001,
   Constitution P6).
3. **Crawlable** — the inert-HTML projection stays indexable (NFR-006, Constitution P11).
4. **Inert default** — the response ships already-rendered, inert HTML + serialized state;
   generated code does not reach the client as script on the default path (FR-011, cross-ref
   `worker-sandbox.contract.md` for the sole exception).

> [NEEDS CLARIFICATION: minimum supported browser baseline and the graceful-degradation policy
> when Trusted Types or Shadow DOM is unavailable — §9.4 says "now cross-browser" but states no
> baseline — spec Clarifications #3.]
