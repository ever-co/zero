# @ever-zero/shadow

Ever Zero **shadow-mode** plugin (feature 014, token `shadow`): the runtime-installed reverse-proxy front plus the **observe → learn → shadow-render → score → cut-over** loop that adopts a live origin from its request/response traffic alone — Ever Zero never reads the origin's source.

- **Byte-faithful on the hot path** (FR-002 / AS-1): a non-cut-over route is proxied to the origin and the response is returned unchanged; observation runs **off** the hot path (R7).
- **Gate before persist** (FR-015 / NFR-005 / R9): every pair is PII/secret-stripped and visitor-class bucketed **before** it is stored. `strip()` is the only constructor of a persistable pair (`piiStripped: true`).
- **Mutations are never replayed** (FR-013): a side-effecting route is classified `mutation` (default-deny: anything ambiguous is `unknown`), forced to `state:"excluded"`, never shadow-rendered, scored, or auto-promoted.
- **Corpus + parity time-series persist through `unstorage`, never the data repo** (NFR-002).
- **Creds-free seams**: the Agent is reached only through an injected `AgentProvider` (NFR-008); the render path only through an injected `RenderEngine` (NFR-003). No vendor SDK is imported by this package.

## The loop

```ts
import {
  createShadowStorage,
  createPrivacyGate,
  createObserver,
  createProxyHandler,
  createLearner,
  createShadowRenderer,
  createParityScorer,
  createCutoverController,
} from "@ever-zero/shadow";

const tenantId = "t1";
const origin = { id: "o1", url: "https://shop.acme.example", tenantId, reachable: true };

// 1. start shadow — the proxy fronts the origin, capturing off the hot path into storage
const storage = createShadowStorage({ tenantId });
const gate = createPrivacyGate({ tenantId });
const observer = createObserver({ gate, storage, tenantId });
const proxy = createProxyHandler({
  origin,
  observe: (input) => void observer.capture(input), // fire-and-forget, off the hot path (R7)
});

// 2. drive read-only traffic through `proxy.handle(req)`; the origin response is byte-faithful.

// 3. learn routes from the accumulated corpus (the Agent is the INJECTED provider — NFR-008)
const learner = createLearner({ agent, tenantId, coldThreshold: 2 });
const routes = await learner.learn(await storage.getCorpus(tenantId));
// `/cart` (POST) comes back kind:"mutation", state:"excluded" — never replayed.

// 4. shadow-render the read routes on the owner-only domain (deterministic — NFR-003)
const renderer = createShadowRenderer({ engine, shadowDomain, tenantId });
const render = await renderer.render(routes.find((r) => r.routePattern === "/products")!);
await storage.putRender(render);

// 5. score parity against the live origin (a continuous time-series — FR-010)
const scorer = createParityScorer({ storage, tenantId });
const score = await scorer.score({ route, render, origin }); // contentParity ∈ [0,1]

// 6. promote a cleared route — origin retained as fallback, reversible (FR-011/FR-012/NFR-004)
const ctl = createCutoverController({ storage, tenantId, bar: { minContentParity: 0.95, requireBoundDataSource: false } });
const cutover = await ctl.promote("/products", "owner@acme.example");
// Below-bar and mutation routes are REFUSED. If the origin later goes down,
// `ctl.onOriginUnavailable("/products")` serves the last-good render (R4) — not a hard 5xx.
```

## Manifest (least privilege — R1)

The plugin is selected by `token: "shadow"` in `ever.yml` (not build-wired). `declaredCapabilities({ origin, secrets })` scopes the grant from the configured origin:

- `networkHosts` — **exactly** the origin host(s); no wildcard, no undeclared host.
- `secrets` — referenced **by name only**; never a value embedded here or in `ever.yml`.
- `storage` — `unstorage` (corpus + parity series; never the data repo).

## Contracts

The pure-type contracts (`Learner`, `ShadowRenderer`, `ParityScorer`, `CutoverController`, `ReverseProxyFront`, `Observer`, `PrivacyGate`, and their models) live in `@ever-zero/core/shadow`. The runtime Zod validation sketches that mirror them 1:1 live in `src/schemas.ts` (this package is the only place `zod` is a legitimate dependency — `@ever-zero/core` stays vendor-free).
