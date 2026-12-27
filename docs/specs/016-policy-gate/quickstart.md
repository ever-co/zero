# Quickstart: Policy gate for generated code; no-iframe interactivity

**Feature** 016-policy-gate · **Spec** ./spec.md · **Plan** ./plan.md

How a developer exercises and verifies the policy gate + no-iframe delivery once built. Each step
maps to an acceptance scenario / FR in the spec. Runs on Node ≥ 24 (Appendix L.1); tests use
Vitest. Assumes the kernel (feature 001) resolves a `PolicyGate` token and the runtime (feature
003) calls it before the `Transformer` (Oxc).

> **Alignment note (shipped surfaces).** The examples below are illustrative. As built:
> - The default gate ships in **`@ever-zero/kit-html`**, not `@ever-zero/plugin-policy-gate`. The gate factory
>   is `createPolicyGate(...)` and the policy vocabulary is exported from
>   `packages/plugins/kit-html/src/policy/` (`gate.ts`, `analyze.ts`, `sri.ts`, `profiles.ts`,
>   `placement.ts`, `types.ts`). Run its suite with `pnpm --filter @ever-zero/kit-html test`.
> - The Tier-3 codegen path runs through the **self-healing loop** in
>   `packages/runtime/src/tiers/synthesis/` (the gate is the `policyGate` stage of each attempt); the
>   placement decision runs through `packages/runtime/src/placement/`. There is no
>   `@ever-zero/runtime/test` `runTier3` export — the equivalent traces are exercised by
>   `packages/runtime/test/self-healing-codegen.test.ts` + `placement-decision.test.ts`.
> - Inert islands ship as `data-ever-island` / `data-ever-hydrate` markers (not a single
>   `data-hydrate="solid-signal"` attribute) — see Step 9.
> - CSP ships via the MCP-Apps bundle + grounding-derived allowlists; a first-party human-render
>   CSP/Trusted-Types **response header** builder is a follow-up (Steps 4 & 10 are the target shape,
>   asserted today against the MCP-Apps bundle / grounding CSP). See spec "Known gaps".

## 0. Setup

```bash
pnpm install
pnpm --filter @ever-zero/plugin-policy-gate test    # the adversarial corpus + conformance suite
```

Select a profile for a route in `ever.yml` (declarative; never an `ever.config.ts`):

```yaml
render:
  tiers: auto
  profile: balanced            # strict | balanced | trusted   (FR-003)
  budget: { tier3PerMin: 30 }  # §76.5 spend cap
```

## 1. The gate runs BEFORE compile (Acceptance #1, FR-001/002)

Trigger a Tier-3 generation (the rare codegen path) and confirm the gate runs first and the Oxc
`Transformer` is not invoked until the gate passes:

```ts
import { runTier3 } from "@ever-zero/runtime/test";
const trace = await runTier3({ source: cleanComponent, profile: "balanced" });
expect(trace.steps).toEqual(["validate", "policy-gate", "compile", "cache"]); // gate ∈ before compile
expect(trace.compiledBeforeGate).toBe(false);                                  // NFR-002: unbypassable
```

## 2. Banned patterns are rejected → safe fallback served (Acceptance #2, FR-004/010)

```ts
for (const bad of ["eval('x')", "new Function('return 1')", "fetch('https://x')",
                   "document.cookie", "localStorage.getItem('k')", "process.env"]) {
  const r = await gate(untrusted({ source: bad }), strict, ctx);
  expect(r.ok).toBe(false);
  expect(r.reason).toBe("banned-pattern");
  expect(await served(ctx)).toBe("safe-fallback");        // visitor still gets a usable page (FR-010)
  expect(events()).toContainEqual(expect.objectContaining({ kind: "policy-reject" })); // FR-019
}
```

## 3. Off-allowlist import is rejected (Acceptance #3, FR-005)

```ts
const r = await gate(untrusted({ source: `import x from "not-on-allowlist";` }), balanced, ctx);
expect(r.ok).toBe(false);
expect(r.reason).toBe("module-not-allowed");
```

## 4. Off-allowlist network host is blocked (Acceptance #4, FR-006)

Statically when detectable, and at runtime via the CSP-locked `connect-src` + the Worker
connect-allowlist:

```ts
const r = await gate(untrusted({ source: `connect("evil.example")` }), balanced, ctx);
expect(r.ok).toBe(false);
expect(r.reason).toBe("network-not-allowed");
// runtime side: a passed artifact's response carries connect-src locked to the profile allowlist
expect(responseHeaders().get("content-security-policy")).toContain("connect-src");
```

## 5. Over-budget code is rejected (Acceptance #5, FR-007)

```ts
const r = await gate(untrusted({ source: tooManyImports }), strict, ctx); // > maxImports
expect(r.ok).toBe(false);
expect(r.reason).toBe("budget-exceeded");
```

## 6. Clean code produces a reviewable SRI manifest (Acceptance #6, FR-008)

```ts
const r = await gate(untrusted({ source: cleanComponentWithDeps }), balanced, ctx);
expect(r.ok).toBe(true);
expect(r.manifest.deps[0]).toMatchObject({ name: "solid-js", version: expect.any(String),
                                           integrity: expect.stringMatching(/^sha384-/) });
// the manifest lives in the out-of-repo code cache — assert it is NOT written to the data repo:
expect(dataRepoHasFile(".ever/**/manifest.json")).toBe(false); // Constitution P1
```

## 7. Tampered dependency content is rejected on hash mismatch (FR-009, Edge case)

```ts
mockRegistryServesAlteredContentFor("solid-js");          // upstream content changed
const r = await gate(untrusted({ source: cleanComponentWithDeps }), balanced, ctx);
expect(r.ok).toBe(false);
expect(r.reason).toBe("sri-mismatch");                     // freeze prevents silent drift
```

## 8. Profiles are ordered by strictness (Acceptance #7, FR-003)

```ts
const code = borderlineComponent;
expect((await gate(untrusted({ source: code }), trusted,  ctx)).ok).toBe(true);
expect((await gate(untrusted({ source: code }), strict,   ctx)).ok).toBe(false); // strict ⊇ balanced ⊇ trusted
```

## 9. Default delivery is inert HTML + signal islands, no client script (Acceptance #8, FR-011/012)

```ts
const res = await serve("/generated-route");
expect(res.body).not.toMatch(/<script[^>]*>[^<]*generated/i);  // no generated code as script
// SHIPPED marker (kit-html renderHtml): declarative, inert island hook points — a separately-loaded,
// policy-gated runtime hydrates these; the markup itself never executes (FR-011/012).
expect(res.body).toMatch(/data-ever-island/);                  // island hook point
expect(res.body).toMatch(/data-ever-hydrate="/);               // the interactivity kind(s)
// (The conceptual `data-hydrate="solid-signal"` from the data-model is realized as the
//  data-ever-island / data-ever-hydrate="<kinds>" / data-ever-node attribute set.)
```

## 10. Every response carries CSP + Trusted Types + Shadow DOM (Acceptance #9, FR-013/014, NFR-004)

```ts
const res = await serve("/generated-route");
const csp = res.headers.get("content-security-policy")!;
expect(csp).toContain("require-trusted-types-for 'script'");   // Trusted Types
expect(csp).toContain("frame-src 'none'");                     // no iframe ever (FR-017)
expect(res.body).toMatch(/attachShadow|<template shadowrootmode/); // Shadow DOM encapsulation
// defense-in-depth: removing any one layer fails the harness, it does not silently pass (NFR-004)
```

## 11. Dynamic logic runs in a Worker, never an iframe (Acceptance #10/#11, FR-015/016/017)

```ts
const sandbox = await runDynamic(workerLogic, { profile: "strict" });
expect(sandbox.isolation).toBe("web-worker");      // never "iframe"
expect(sandbox.capabilities.dom).toBe(false);
expect(sandbox.capabilities.cookies).toBe(false);
expect(() => useIframeBoundary()).toThrow();        // an iframe boundary is not representable (NFR-001)
// highest-assurance case:
const hi = await runDynamic(sensitiveLogic, { profile: "strict", interpreter: "quickjs-wasm" });
expect(hi.interpreter).toBe("quickjs-wasm");        // QuickJS-in-WASM inside the Worker (FR-016)
```

## 12. Budget cap degrades to cheap tier; rejection is observable (Acceptance #12, FR-019/020, §76.5)

```ts
await exceedPerClientCap(ctx.clientId);
const res = await serve("/generated-route", { clientId: ctx.clientId });
expect(res.tier).toMatch(/cached|template/);        // degrade to cheap-tier default, not synthesize
expect(events()).toContainEqual(expect.objectContaining({ kind: "budget-cap-breach" })); // traced
```

## Done when

- All 12 steps pass against the default `@ever-zero/plugin-policy-gate`.
- The adversarial corpus (every banned pattern, every allowlist miss, every budget breach, SRI
  mismatch) rejects 100% — "a hard gate, not a score" (§9.1).
- No code path reaches the Oxc `Transformer` without a `GatePass` (NFR-002).
- No response is served without all three hardening layers, and no isolation boundary is an iframe
  (Constitution P6).
- The SRI manifest is reviewable and lives in the out-of-repo code cache, never the data repo
  (Constitution P1).

## Open items to resolve before GA (the six `[NEEDS CLARIFICATION]`)

1. Static-vs-runtime enforcement split for hosts/capabilities (spec Clarifications #1).
2. QuickJS-WASM-vs-plain-Worker selection rule (spec Clarifications #2).
3. Browser baseline / graceful degradation for Trusted Types + Shadow DOM (spec Clarifications #3).
4. The absolute floor under `trusted` (spec Clarifications #4).
5. Re-gating when pinned deps are re-resolved (spec Clarifications #5 / NFR-003).
6. Profile-selection authority — operator vs. model (spec Clarifications #6).
