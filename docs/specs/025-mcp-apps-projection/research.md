# Phase 0 Research — MCP Apps / MCP-UI agent projection (`@ever-zero/proto-mcp-apps`)

**Feature**: `025-mcp-apps-projection` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §36 (the
interface layer — Table 18 row `@ever-zero/proto-mcp-apps`; "The MCP-Apps projection" subsection; "The
agent web, for free"), §9.4 (the *Scope* paragraph that bounds the no-iframe rule to human
output), §4 (the "MCP Apps / MCP-UI" landscape entry; the "Security…" → "MCP Apps model"
answer; the FAQ "How is this different from an MCP server that returns UI?"), §3 / Appendix C.4
(the four-projection framing — Listing 8a–8c + the "fourth, interactive projection" note), §72
(`proto-mcp-apps` → `ProtocolPoint` → contribution), §58 (the render kit it reuses), and
Appendix item 7 (MCP Apps, SEP-1865). Wire-level facts come from the design (each fact there is independently cited). Nothing here is
invented; genuine gaps are marked `[NEEDS CLARIFICATION]`.

---

## D1 — Library & resource model: `@modelcontextprotocol/ext-apps`, `ui://`, `text/html;profile=mcp-app`

**Decision.** The plugin is built on **`@modelcontextprotocol/ext-apps`** (the official MCP
extension that standardizes SEP-1865; `new App()` / `await app.connect()`). It emits a UI
**resource** whose `uri` MUST start with `ui://`, whose `mimeType` MUST be exactly
`text/html;profile=mcp-app` (the MVP profile), with the HTML carried in `text` (string) or
`blob` (base64). The resource carries a `_meta.ui` object.

**Rationale.** §36 states the projection is "built on `@modelcontextprotocol/ext-apps`" and
lowers the plan to "a `text/html;profile=mcp-app` `ui://` resource." Appendix item 7 cites MCP
Apps as the official MCP extension dated 2026-01-26 (SEP-1865). The research brief gives the
exact wire facts: `ui://` scheme, `text/html;profile=mcp-app` MVP mime, `text`/`blob` content,
`_meta.ui` block — and notes that `window.openai` is demoted to a compatibility layer, so new
apps should use `@modelcontextprotocol/ext-apps` (which adds `ontoolinputpartial` + `autoResize`
and works across Claude + ChatGPT). Satisfies FR-002, FR-013.

**Alternatives considered.** The legacy `mcp-ui` SDK / `window.openai` directly — rejected: the
brief records that MCP Apps graduated from the November 2025 proposal into one shared open
standard and that new apps should target the official extension; `window.openai` is now a
compatibility layer, not the primary surface (FR-013). A bespoke HTML emitter not built on the
extension — rejected: it would not speak the standardized `ui/*` bridge hosts expect.

---

## D2 — The fourth-projection seam: hook the projector relay, do not duplicate planning

**Decision.** The MCP-Apps projection is the **fourth** lowering of the **same** UI plan, added
behind the projector relay (§75.3). The plan is planned once (expensive, cached) and *projected*
per format: human HTML, JSON/MCP, Markdown, and now the MCP-Apps `ui://` UI. The plugin adds a
new projection **target**, never a second planning pass or a separately authored agent artifact.

**Rationale.** §3 / Constitution Principle 7: "Planning (expensive, model-driven, cached) MUST be
separated from projection (cheap, deterministic, per-format)." §36: "one plan now lowers to four
projections — human HTML, JSON/MCP, Markdown, and the MCP-Apps interactive UI." Appendix C.4
(after Listings 8a–8c): "These three are the content-negotiation projections of one plan. A
fourth, interactive projection exists for agent hosts: the same plan also lowers to an MCP-Apps
`ui://` resource …" The render kit (§58) is reused (§36 Table-18 cell: "reuses the render kit").
Satisfies FR-001, FR-010, NFR-004.

**Alternatives considered.** A standalone MCP-Apps server with its own UI authoring — rejected:
violates Principle 7 (human and agent surfaces MUST NOT diverge into separately authored
artifacts) and the §36 "one plan, four projections" framing. Re-planning for the agent surface —
rejected: doubles cost and breaks the plan/projection split.

---

## D3 — `_meta.ui.csp` derivation: from grounded data, restrictive by default, fail-closed

**Decision.** The plugin **derives** `_meta.ui.csp` from the data sources/origins the component
**actually reads** when grounded, mapping each axis: `connectDomains`→`connect-src`,
`resourceDomains`→`img/script/style/font/media-src`, `frameDomains`→`frame-src`,
`baseUriDomains`→`base-uri`. Any axis the component does not need gets a **restrictive default**.
When a source's host cannot be resolved to a concrete origin, the projection **fails closed**
(omits/denies) rather than widening to a permissive `*`.

**Rationale.** §36: the projection "derives the `_meta.ui.csp` connect/resource/frame allow-lists
from the data versions the component was grounded against (restrictive by default …)." §4 trust
model: Ever Zero "adopts the MCP Apps trust-boundary intent (never trust returned UI)" and maps its
"CSP/grounding posture onto `_meta.ui.csp` allow-lists so the projected UI can only reach the
data versions it was grounded against." The research brief gives the exact axis mapping and notes
the host "applies restrictive defaults if omitted." This is Principle 5 (grounded) expressed as
CSP. Satisfies FR-005, NFR-003.

**Alternatives considered.** Emitting a permissive CSP (or none) and relying on the host's
default — rejected: the host's restrictive default is a fallback, but Ever Zero's grounding posture
requires the allow-list to be **no wider than** the grounded sources; leaning on the host would
let the app reach un-grounded data. Static per-site CSP — rejected: it must be **per-component**,
derived from what that component reads.

**[NEEDS CLARIFICATION]** When a data source's host cannot be resolved at projection time, does
the projection fail closed (omit the resource) or fall back to the JSON/Markdown projection? The
design doc requires no permissive allow-list but does not specify the fallback path.

---

## D4 — `_meta.ui.permissions`: empty by default, declared-need only

**Decision.** `_meta.ui.permissions` is **empty** unless the component declares a device
capability need (camera, microphone, geolocation, clipboard-write, …); a permission appears only
where the component needs it.

**Rationale.** §36: "permissions only where the component needs them." The research brief lists
the permission set (camera, microphone, geolocation, clipboard-write) and notes the host derives
its `Permissions-Policy` `allow` from `_meta.ui.permissions`. Least authority. Satisfies FR-006.

**Alternatives considered.** Declaring a broad permission set "just in case" — rejected by
least-authority and the §36 "only where the component needs them." Omitting `permissions`
entirely — acceptable when nothing is needed (empty), but the field must be present-and-empty
rather than carrying unneeded capabilities.

---

## D5 — Tool↔UI wiring + visibility policy

**Decision.** A tool references its UI resource through **`_meta.ui.resourceUri`** (the current
SEP-1865 form). The plugin **never** emits the removed deprecated form `_meta["ui/resourceUri"]`.
`_meta.ui.visibility` is an array: read tools default to `["model","app"]`; a tool that
**mutates** gets `"app"` **only** together with a host-approval requirement; a tool **lacking**
`"app"` MUST NOT be callable from the app surface.

**Rationale.** The research brief: "A tool references its UI resource through
`_meta.ui.resourceUri` (the deprecated form `_meta[\"ui/resourceUri\"]` is removed pre-GA).
`_meta.ui.visibility` is an array — `[\"model\"]`, `[\"app\"]`, or default `[\"model\",\"app\"]`
— and a tool lacking `\"app\"` in visibility may NOT be called from the UI." §36: "wires tools
via `_meta.ui.resourceUri` with a `visibility` policy (default `[\"model\",\"app\"]`; mutating
tools require `\"app\"` plus host approval)." Satisfies FR-007, FR-008.

**Alternatives considered.** Emitting the deprecated `_meta["ui/resourceUri"]` for back-compat —
rejected: it is removed pre-GA. Defaulting mutating tools to `["model","app"]` without an
approval gate — rejected by §36 ("plus host approval") and the trust model ("can require explicit
approval for UI-initiated tool calls").

---

## D6 — No-iframe scoping: human projection stays iframe-free; the host's iframe is its sandbox

**Decision.** The no-iframe rule (Constitution Principle 6 / §9.4) is **scoped to the human
projection** — the markup Ever Zero renders into a browser it controls. The agent projection emits a
self-contained, **inert** `ui://` bundle that a **foreign** host (Claude, ChatGPT, Goose) frames
in **its own** sandboxed iframe per SEP-1865. Ever Zero adds **no** iframe to any surface it controls;
the human projection of the same plan is unchanged. The no-iframe stack (server-side execution,
signal islands, CSP + Trusted Types, Shadow DOM) is precisely what makes the emitted bundle inert
and safe to hand off.

**Rationale.** §9.4 *Scope* (verbatim): "This rule governs the human projection … The
agent-targeted MCP-Apps projection (§36) is different: Ever Zero emits a self-contained `ui://` HTML
resource that a foreign agent host … frames in its own sandboxed iframe per SEP-1865. There Ever Zero
honors the host's iframe-sandbox contract; the no-iframe stack above … is precisely what keeps
that emitted bundle inert and safe to hand off." §4 landscape: Ever Zero adopts the iframe delivery
"for the agent projection only," while "the no-iframe rule (§9.4) governs human output." The
research brief confirms the host (not Ever Zero) sets the iframe `sandbox` attribute and the
`Permissions-Policy`. This is an explicit **scoped PASS** on Principle 6, not a violation.
Satisfies FR-003, FR-015, NFR-001.

**Alternatives considered.** Treating any "iframe" mention as a Principle-6 violation and refusing
the surface — rejected: the design settled that §9.4 governs human
output only; the host's iframe is the host's trust boundary on the host's surface. Ever Zero emitting
its **own** iframe into a human page — rejected: that **would** violate Principle 6 and is
explicitly forbidden (FR-015).

---

## D7 — Determinism & cache boundary: static bundle cached, session bridge live

**Decision.** The emitted `ui://` **HTML bundle** is deterministic for a fixed
`(intent, data-version, kit, seed)` and cacheable on the **same keys** as the human HTML
projection (§10). The per-session `ui/*` JSON-RPC-over-`postMessage` bridge (handshake IDs,
tool-input pushes, results) is **live** and **not** part of the cached/deterministic artifact.

**Rationale.** Constitution Principle 3: "for a fixed `(intent, data-version, seed)` the projected
output MUST be reproducible and pinnable as a golden snapshot." Principle 4 + §10: the cache is
keyed by `kitVersion`/intent/data-version/seed and sits before inference. The research brief's
Open Question 1 resolves the *intent*: "Caching it is consistent with §3/§10 but the postMessage
bridge wiring is per-session — confirm the cache key boundary (static bundle cached; session
bridge live)." Satisfies FR-012, NFR-002.

**Alternatives considered.** Generating the bundle per agent request (no cache) — rejected:
breaks cache-first (Principle 4) and the §3 pinnable-snapshot property for no benefit, since the
static bundle is a pure function of the plan + kit. Caching the live bridge — rejected: the
bridge is inherently per-session.

**[NEEDS CLARIFICATION]** The exact cache-key boundary (which keys the static bundle is stored
under, and how it composes with the human-HTML cache entry) is not stated in the design doc; it
must be confirmed against `010` (caching).

---

## D8 — App→Ever Zero callback routing: through Ever Zero's grounding/provenance/permission stack

**Decision.** When the projected app calls back via `tools/call` over the `ui/*` bridge (an
`"app"`-visible tool), the call routes through Ever Zero's **normal grounding/provenance/permission
stack** — the same path a human or MCP request takes — so a UI-initiated action cannot present an
ungrounded claim or bypass Ever Zero's permission checks. Host-side approval is **in addition to**, not
a replacement for, Ever Zero's grounding.

**Rationale.** §4: Ever Zero "adopts the MCP Apps trust-boundary intent (never trust returned UI)" and
"the MCP Apps model: sandboxed boundary, no ambient authority." The trust model (research brief)
notes UI→host traffic is auditable and the host "can require explicit approval for UI-initiated
tool calls." Constitution Principle 5: output MUST carry provenance and the system MUST NOT
execute instructions injected through data — so a UI-initiated mutation must clear Ever Zero's own
grounding/permission gate (§27/§31, `016-policy-gate`), not just the host's approval. Satisfies
FR-011, FR-014.

**Alternatives considered.** Treating host approval as sufficient and skipping Ever Zero's grounding —
rejected by Principle 5 and the "never trust returned UI" intent. Blocking all app-initiated
mutations — rejected: too coarse; the policy is `"app"` + approval + Ever Zero's grounding gate.

**[NEEDS CLARIFICATION]** Whether Ever Zero requires its **own** confirmation in addition to the host's
approval for an `"app"`-visible mutating call — the research brief (Open Question 2) flags this as
a needed one-line policy; §36 says "plus host approval" but is silent on a second Ever Zero gate.

---

## D9 — Implemented additive seams (hardening beyond the eight decisions above)

**Decision.** The shipped plugin adds the following additive seams on top of D1–D8 (FR-017…FR-026,
NFR-008, NFR-009). None changes a contract above; each is the conservative branch:

- **Concrete render kit + day-0 fallback (FR-018).** `@ever-zero/kit-html` now exports
  `createRenderKit()` whose `renderInertHtml(plan)` runs the SAME `renderHtml` no-iframe lowering as
  the human HTML. `emit-bundle.ts` delegates to it when present; otherwise it emits a minimal,
  deterministic, self-contained inert document (the plan inlined as inert JSON DATA, never code).
  The render kit is therefore no longer purely an upstream stub — it ships — but the plugin still
  REUSES it (never re-implements a renderer; §36 Table 18).
- **Inert-script + host hardening (FR-019, FR-020).** The fallback escapes `<`/`>`/U+2028/U+2029 in
  the embedded JSON so a `</script>` can never close the inert block early; CSP derivation validates
  each source against a conservative `BARE_HOST` shape (rejecting paths/whitespace/userinfo/exotic
  authorities) and re-validates the host extracted from a full origin — defence-in-depth over the
  wildcard check (NFR-003).
- **Deterministic `ui://` URI (FR-021).** The URI = slugified intent + an FNV-1a-32 suffix of the
  cache key, so equal `(intent, data-version, kit, seed)` ⇒ same URI without leaking the raw key.
- **Cross-projection cache-key guard (FR-022, NFR-004).** Opt-in `assertCacheKeyConsistent` throws
  `CacheKeyMismatchError` when a plan's own `meta` disagrees with the authoritative grounding.
- **Lazy `ext-apps` load (FR-025).** `connectAppBridge` dynamic-`import()`s the library at connect
  time, so the cached static bundle is produced without the live library resolved.
- **Kernel adapter (FR-026).** `index.ts` adapts the rich `{ id, build }` contribution to the
  kernel's accumulated `ProtocolContribution { path, build }` (`path: '/mcp-apps'`, carrying `id` +
  `capabilities: ['read']`); `TODO(M0)` removes the adapter once the kernel accumulates the typed
  shape directly.

**Rationale.** §9.4 *Scope* + NFR-001/NFR-003 demand inert, restrictive output; the escaping and
host-validation are the literal enforcement. FR-012/NFR-002 demand byte-determinism; the canonical
ordering (NFR-008), stable URI, and lazy bridge-load realize it. §72 / Principle 8 demand a clean
contribution; the kernel adapter bridges the current kernel shape without baking a vendor in.

**Alternatives considered.** Trusting the host's CSP default instead of validating origins —
rejected (NFR-003). Eager-loading `ext-apps` at projection time — rejected: it would couple the
cached static path to the live library (NFR-002). Re-implementing a renderer in the plugin —
rejected (§36 "reuses the render kit").

---

## Open items routed to Governance (genuine doc/brief gaps)

> **Implementation status.** Each item below is now carried in code as a conservative **fail-safe
> default** in `ever.schema.json` (NFR-009) with a `TODO(M-clarify-*)` at its decision site and a
> "Resolved-by-default" annotation in `spec.md`'s Clarifications. They remain Governance asks for a
> final ruling; two skipped tests track the two unresolved policy questions.

- **[NEEDS CLARIFICATION] App-initiated mutation — approval sufficiency.** Does host approval
  suffice, or does Ever Zero add its own confirmation for an `"app"`-visible mutating `tools/call`?
  (Research brief Open Question 2; D8.) — *Default:* `mutationApproval: 'host+ever'` (stricter);
  `policy.run` always runs regardless.
- **[NEEDS CLARIFICATION] Cache-key boundary.** Is the `ui://` bundle cached at the projection
  layer keyed by `intent + data-version + kit + seed` (like the human HTML), and how does that
  entry compose with the human-HTML cache entry? (Research brief Open Question 1; D7.) — *Default:*
  key fields pinned to grounding-authoritative `{intent,dataVersion,kit,seed}`; `010` hashing on top.
- **[NEEDS CLARIFICATION] Fail-closed CSP behavior.** When a source's host cannot be resolved to a
  concrete origin, does the projection fail closed or fall back to the JSON/Markdown projection?
  (D3; spec edge case.) — *Default:* `failClosedCsp: 'deny'` (throw, never widen).
- **[NEEDS CLARIFICATION] External-URL `ui://` content in MVP.** MCP-UI legacy supports
  external-URL content (server-fetched HTML + injected `<base>` tag). Does the Ever Zero MVP support
  external-URL `ui://` resources, or inline (`text`/`blob`) self-contained bundles only? The
  grounding posture favors inline; the doc does not enumerate MVP delivery modes. — *Default:*
  `externalUrl: false` (inline-only).
- **[NEEDS CLARIFICATION] MVP vs. post-MVP placement.** §36 Table 18 marks `@ever-zero/proto-mcp-apps` as
  `(extension, post-MVP)`; the brief's Open Question 4 asks whether it is a day-0 surface (like
  MCP/REST/llms.txt) or the first post-MVP extension. This research assumes **post-MVP extension**
  per the Table-18 status; confirm with Governance. — *Default:* ships as a post-MVP extension
  (`extensions: [mcp-apps]`, never build-wired).
- **[NEEDS CLARIFICATION] Unit-test runner.** The design doc names no specific unit-test runner;
  Vitest is chosen for consistency with the Vite substrate (Appendix L), not from the doc. —
  *Resolved in code:* Vitest is in use (21 files / 123 passing + 2 skipped).

---

## Known gaps / follow-ups (docs-only observations — NO code edited this pass)

These are recorded per the docs-only mandate; none was changed here. They are not defects in the
shipped behavior — they are intentional transitional seams to track:

1. **`TODO(M-core)` — upstream type source.** `src/types.ts` carries `UIPlan` / `RenderKit` /
   `GroundingContext` / `Tool` as structural seams because `@ever-zero/core` does not yet EXPORT the
   concrete `004`/`019`/§27 shapes. When it does, only the type SOURCE moves (no call-site change).
   `kit-html`'s `UIPlan` (`packages/plugins/kit-html/src/ir/ir-types.ts`) is the intended concrete
   shape and is assignable to the local placeholder.
2. **`TODO(M0)` — kernel contribution shape.** `index.ts` adapts `{ id, build }` →
   `{ path, build }` because `@ever-zero/plugin`'s `ProtocolPoint` accumulates the looser shape today.
   The adapter becomes a pass-through once the kernel accumulates the typed `McpAppsContribution`.
3. **`TODO(M-ext-apps)` — pin the `ext-apps` API.** The bridge adapter declares a minimal local
   `ExtApp` interface and lazy-`import()`s the module because the `@modelcontextprotocol/ext-apps`
   pre-GA surface has churned; swap to a direct typed import once the deployed version is pinned.
4. **Two Governance policy questions remain genuinely open** (mutation-approval sufficiency;
   cache-key composition with `010`) — defaulted fail-safe in code, tracked by 2 skipped tests.
5. **`failClosedCsp: 'json-fallback'` branch is documented but the contribution-level fallback path
   is not yet exercised end-to-end** — `derive-csp.ts` fails closed (`deny`) today; the JSON/Markdown
   fallback would be wired at the contribution when/if Governance selects it.
