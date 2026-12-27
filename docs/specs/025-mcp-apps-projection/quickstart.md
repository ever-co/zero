# Quickstart — MCP Apps / MCP-UI agent projection (`@ever-zero/proto-mcp-apps`)

**Feature**: `025-mcp-apps-projection` · **Plan**: ./plan.md

How a developer exercises and verifies the MCP-Apps projection once `packages/plugins/proto-mcp-apps`
is built. Everything here maps to an acceptance scenario in `./spec.md` and a design-doc section
(§36, §9.4, §4, §3, §72, §58). The goal is to prove that the **same plan** that produces the human
HTML also lowers to a grounded, sandboxed `ui://` MCP App — Ever Zero's **fourth** projection — without
changing the human surface.

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS) — Appendix L.1.
- An Ever Zero app already serving a route's plan to humans (HTML) and agents (MCP/REST/Markdown) — the
  day-0 surfaces from `009-interface-protocols`.
- The render kit (§58) + projector relay (§75.3) available (upstream: `004`/`019`).
- `@modelcontextprotocol/ext-apps` resolvable (FR-013).

---

## 1. Install and select the plugin (runtime, no rebuild)

`@ever-zero/proto-mcp-apps` is a swappable `ProtocolPoint` contribution selected by token in `ever.yml`
(FR-009, NFR-005, Principle 8/9). It is a **post-MVP extension**, not a day-0 surface.

```bash
0 add mcp-apps          # installs the package and appends the selection as a reviewable ever.yml diff
```

```yaml
# ever.yml (selection surface)
extensions:
  - mcp-apps            # switches on the MCP-Apps ProtocolPoint contribution
```

**Verify (acceptance #7, FR-009, FR-010).** After boot, the MCP-Apps surface is registered as a
`ProtocolPoint` contribution **alongside** `@ever-zero/proto-mcp` / `@ever-zero/proto-rest` / `@ever-zero/llms-txt` — none is
disabled.

```ts
const protocols = runtime.registry.contributions(ProtocolPoint);
expect(protocols.map((p) => p.id)).toEqual(
  expect.arrayContaining(['mcp', 'rest', 'llms-txt', 'mcp-apps']),
);
```

---

## 2. Project a route's plan to a `ui://` resource

The projection lowers the **same** plan the human HTML comes from (FR-001) — no second artifact.

```ts
import { projectMcpApp } from '@ever-zero/proto-mcp-apps';

const resource = projectMcpApp({ plan, grounding, kit, seed });
// IMPLEMENTED: projectMcpApp accepts an optional second arg:
//   projectMcpApp({ plan, grounding, kit, seed }, { delivery: 'blob', display: { border: true } })
// `delivery` defaults to 'text'; `display` is attached to _meta.ui only when a real pref exists (FR-017, FR-004).
```

**Verify the resource shape (acceptance #1, FR-002, FR-003).**

```ts
expect(resource.uri.startsWith('ui://')).toBe(true);
expect(resource.mimeType).toBe('text/html;profile=mcp-app');     // the MVP profile
expect(resource.text ?? resource.blob).toBeDefined();            // inline (text) or base64 (blob)
// the HTML is self-contained + inert: no <script src> to a foreign origin, no live surface but the ui/* bridge
expect(hasOnlyUiBridgeAsLiveSurface(resource)).toBe(true);
```

---

## 3. Confirm `_meta.ui.csp` is DERIVED from the grounded data (restrictive by default)

The component in this fixture reads from data sources A (`api.acme.test`) and B
(`data.acme.test`) and loads images from `img.acme.test` (FR-005, NFR-003, acceptance #2).

```ts
expect(resource._meta.ui.csp.connectDomains).toEqual(['api.acme.test', 'data.acme.test']);
expect(resource._meta.ui.csp.resourceDomains).toEqual(['img.acme.test']);
expect(resource._meta.ui.csp.frameDomains).toEqual([]);          // restrictive default — nothing needed
expect(resource._meta.ui.csp.baseUriDomains).toEqual([]);        // restrictive default
// NO axis is `*` / permissive — the app can reach ONLY what it was grounded against (Principle 5)
expect(JSON.stringify(resource._meta.ui.csp)).not.toContain('*');
```

**Fail-closed (edge case, D3).** A fixture whose source origin cannot be resolved MUST NOT emit a
permissive CSP — the projection fails closed.

```ts
expect(() => projectMcpApp({ plan: unresolvableSourcePlan, grounding, kit, seed }))
  .toThrow(/cannot derive CSP|fail.?closed/i);   // never a wildcard allow-list
```

---

## 4. Confirm permissions are empty unless declared

```ts
// component declares NO device capability:
expect(resource._meta.ui.permissions).toEqual([]);               // acceptance #3, FR-006

// a component that declares clipboard-write:
const withClip = projectMcpApp({ plan: clipboardPlan, grounding: clipboardGrounding, kit, seed });
expect(withClip._meta.ui.permissions).toEqual(['clipboard-write']);
```

---

## 5. Wire tools — current form + visibility policy

Read tools default to `["model","app"]`; mutating tools are gated; the deprecated form is never
emitted (FR-007, FR-008, acceptance #4–#6).

```ts
const wirings = surface.wireTools(resource, [readTool, mutateTool, modelOnlyTool]);

// read tool: default visibility, callable from model + app
expect(wirings[0]).toEqual({ resourceUri: resource.uri, visibility: ['model', 'app'] });

// mutating tool: "app" present BUT host approval required
const mutate = decideVisibility({ mutates: true });
expect(mutate).toEqual({ visibility: ['model', 'app'], requiresHostApproval: true });

// model-only tool: lacks "app" -> NOT callable from the app surface
const modelOnly = decideVisibility({ mutates: false, modelOnly: true });
expect(modelOnly.visibility).toEqual(['model']);

// the DEPRECATED form is never emitted anywhere (FR-007)
expect(serialize(wirings)).not.toContain('ui/resourceUri');       // i.e. no _meta["ui/resourceUri"]
```

---

## 6. Confirm the human projection is unchanged — no iframe (Principle 6, scoped)

The MCP-Apps projection is a **distinct** target, not a regression of §9.4 (FR-015, NFR-001,
acceptance #9).

```ts
const humanHtml = await renderHuman(plan, kit);       // the SAME plan, human projection
expect(humanHtml).not.toContain('<iframe');           // Ever Zero emits NO iframe into a surface it controls
// the agent host (Claude/ChatGPT/Goose) — NOT Ever Zero — frames the ui:// bundle in its own sandbox
```

---

## 7. App-initiated `tools/call` routes through Ever Zero's grounding stack

An `"app"`-visible tool call over the `ui/*` bridge goes through Ever Zero's normal
grounding/provenance/permission stack — host approval is **additive**, not a bypass (FR-011,
acceptance #10).

```ts
const result = await surface.handleAppCall({ tool: 'update_profile', args, hostApproved: true });
// the call ran through the SAME policy/grounding path a human/MCP request takes:
expect(policy.run).toHaveBeenCalledWith(expect.objectContaining({ tool: 'update_profile' }));
// hostApproved alone does NOT skip Ever Zero's grounding gate
```

---

## 8. Pin the static bundle as a golden snapshot (determinism)

For a fixed `(intent, data-version, kit, seed)` the emitted HTML bundle is byte-identical and
cacheable on the human-HTML keys; only the per-session `ui/*` bridge is live (FR-012, NFR-002,
acceptance #11).

```ts
const a = projectMcpApp({ plan, grounding, kit, seed });
const b = projectMcpApp({ plan, grounding, kit, seed });
expect(a.text).toBe(b.text);                          // byte-identical — pinnable golden snapshot
expect(a.text).toMatchSnapshot();                     // stored under __snapshots__/
// the live ui/* handshake (session ids etc.) is NOT part of this bundle
```

---

## 9. Confirm the projection is additive (graceful for non-MCP-Apps hosts)

A host that does not support MCP Apps still receives an existing projection (FR-010, acceptance
#12).

```ts
// a reading agent still gets Markdown; an acting agent still gets JSON/MCP — unchanged
expect(await projectMarkdown(plan)).toBeDefined();
expect(await projectMcpResult(plan)).toBeDefined();
```

---

## 10. (Implemented) Choose a delivery mode + use the concrete render kit

The bundle is carried inline (`text`) or base64 (`blob`); exactly one key is present (FR-002, FR-017).
The concrete no-iframe lowering ships in `@ever-zero/kit-html` (`createRenderKit()` → `renderInertHtml`),
the SAME stack that produces the human HTML (FR-018); a bare kit triggers the deterministic inert
fallback.

```ts
import { createRenderKit } from '@ever-zero/kit-html';
const kit = createRenderKit();                       // real no-iframe lowering (delegate path wins)

const inline = projectMcpApp({ plan, grounding, kit, seed }, { delivery: 'text' });
expect(Object.prototype.hasOwnProperty.call(inline, 'text')).toBe(true);
expect(Object.prototype.hasOwnProperty.call(inline, 'blob')).toBe(false);   // no stray key (exactOptionalPropertyTypes)

const based = projectMcpApp({ plan, grounding, kit, seed }, { delivery: 'blob' });
expect(typeof based.blob).toBe('string');            // base64; exactly one of text|blob
```

## 11. (Implemented) Safety + determinism guards

```ts
import {
  isSelfContained, containsIframe, assertNoWildcard, isAppCallable,
  assertCacheKeyConsistent, bundleCacheKey, connectAppBridge, BRIDGE_SURFACE,
} from '@ever-zero/proto-mcp-apps';

// self-contained + iframe-free (FR-003, FR-015)
expect(isSelfContained(resource.text!)).toBe(true);
expect(containsIframe(resource.text!)).toBe(false);

// no CSP axis is a wildcard (FR-020, NFR-003) — throws FailClosedCspError if one is
assertNoWildcard(resource._meta.ui.csp);

// app-callability predicate the boundary uses (FR-023)
expect(isAppCallable(['model', 'app'])).toBe(true);
expect(isAppCallable(['model'])).toBe(false);

// cross-projection cache-key consistency (FR-022, NFR-004) — throws CacheKeyMismatchError on drift
assertCacheKeyConsistent({ plan, grounding, kit, seed });
expect(bundleCacheKey({ plan, grounding, kit, seed })).toContain(grounding.intent);

// the live bridge loads @modelcontextprotocol/ext-apps LAZILY — NOT needed for the static bundle (FR-025)
expect(BRIDGE_SURFACE).toBe('ext-apps');             // never the legacy window.openai
// const app = await connectAppBridge({ autoResize: true }); // runtime-only, inside a host-framed app
```

## 12. (Implemented) Option defaults are fail-safe (ever.schema.json)

The open `[NEEDS CLARIFICATION]` items ship as conservative defaults (NFR-009); change them in
`ever.yml`, never in code:

| Option | Default | Meaning |
|---|---|---|
| `delivery` | `text` | inline vs. base64 bundle (FR-017) |
| `mutationApproval` | `host+ever` | Ever Zero adds its own gate; `policy.run` always runs (FR-024) |
| `externalUrl` | `false` | inline self-contained only; legacy external-URL path gated off (FR-017) |
| `failClosedCsp` | `deny` | unresolvable origin → throw, never widen to `*` (FR-020, NFR-003) |

## Done — what you have proven

- The **same** plan lowers to a `ui://` `text/html;profile=mcp-app` resource — Ever Zero's fourth
  projection (§2, §1; Principle 7).
- `_meta.ui.csp` is **derived** from the grounded data, restrictive by default, and fail-closed —
  the app reaches only what it was grounded against (§3; Principle 5).
- `permissions` are empty unless declared (§4).
- Tools are wired with the **current** `_meta.ui.resourceUri` form + a `visibility` policy;
  mutating tools require `"app"` + host approval; the deprecated form is never emitted (§5).
- The human projection has **no** iframe and is unchanged — the host's iframe is the host's
  sandbox on an inert bundle (§6; Principle 6 scoped).
- App-initiated `tools/call` routes through Ever Zero's grounding/permission stack (§7; Principle 5).
- The static bundle is deterministic/pinnable; only the session `ui/*` bridge is live (§8;
  Principle 3).
- The projection is additive — other surfaces are unchanged (§1, §9; Principle 7/8).
- (Implemented) Delivery mode is selectable and the concrete `@ever-zero/kit-html` render kit drives the
  inert lowering; safety/determinism guards (`isSelfContained`, `assertNoWildcard`, `isAppCallable`,
  `assertCacheKeyConsistent`, lazy `connectAppBridge`) hold; option defaults are fail-safe (§10–§12;
  FR-017…FR-026, NFR-008, NFR-009).

These collectively satisfy the spec's Review & Acceptance Checklist for `025-mcp-apps-projection`.
