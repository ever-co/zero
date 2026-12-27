# Quickstart — Plugin kernel & typed capability registry

**Feature**: `001-plugin-kernel` · **Plan**: ./plan.md

How a developer exercises and verifies the kernel + plugin surface once `packages/kernel` and
`packages/plugin` are built. Everything here maps to an acceptance scenario in `./spec.md` and a
design-doc section (§31, §32, §33, §73.1, §73.2, §75.3). No vendor plugin is required — the goal
is to prove the **seams are real and typed** (M0, §44).

> **As-built import names.** Provider refs carry the `…Ref` suffix (`DataSourceRef`,
> `AgentProviderRef`, …); points are `…Point`. The kernel's `KernelOptions` also accepts optional
> `mode` (default `'dev'`) and `secretsProvider` (default env-backed). `boot()` returns a
> `ResolvedRuntime` that additionally carries a `degraded: string[]` list (FR-027). A second
> programmatic entry, `bootFromPlugins(opts, plugins)`, boots already-resolved plugins (FR-025).

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS) — Appendix L.1.
- The workspace built: `pnpm -w build` (or the repo's package manager).
- `@ever-zero/plugin` and `@ever-zero/kernel` resolvable from the workspace.

---

## 1. Author a one-file plugin that uses all three shapes

`definePlugin` is the single entry point — it does no work, only infers types and validates the
shape (FR-020). Tokens are **imported**, never strings (FR-002).

```ts
// fixtures/ever-plugin-demo/index.ts
import {
  definePlugin,
  DataSourceRef,        // a PROVIDER ref  (one wins, §32)
  ProtocolPoint,        // an extension POINT (all accumulate, §32)
  ObservabilityPoint,
} from '@ever-zero/plugin';

export default definePlugin({
  name: 'ever-plugin-demo',
  enforce: 'post',                                   // order vs core (Vite-style)
  apply: 'dev',                                      // applicability filter
  // (1) PROVIDER — one implementation of a token (FR-003)
  provides: [{ ref: DataSourceRef, impl: (ctx) => new DemoSource(ctx) }],
  // (2) CONTRIBUTION — accumulates against a point (FR-004)
  register(reg) {
    reg.get(ProtocolPoint).add({ path: '/demo', build: makeDemoHandler });
  },
  // (3) HOOKS — refine config (waterfall) + observe (parallel)  (FR-006)
  hooks: {
    config: (cfg) => ({ render: { budget: { tier3PerMin: 5 } } }),
    observe: (e) => console.log('demo observed', e),
  },
});
```

**Compile-time check (FR-002, acceptance #10).** Swap `DataSourceRef` for a non-existent token
(e.g. `NotARef`) — `tsc` MUST fail. A string key (`reg.get('protocol')`) MUST also fail to
type-check. This is the proof that a mistyped token is a compile error, not a runtime miss.

---

## 2. Add a manifest the kernel can read WITHOUT executing the plugin

```jsonc
// fixtures/ever-plugin-demo/package.json
{
  "name": "ever-plugin-demo",
  "ever": {
    "provides":     ["ever.datasource"],
    "contributes":  ["ever.protocol"],
    "needs":  { "net": ["api.demo.test"], "secrets": ["DEMO_KEY"] },
    "configSchema": "./ever.schema.json"
  }
}
```

**Verify (FR-012, §73.2, acceptance #6).**

```ts
const kernel = createKernel({ root, env, selection });
const [demo] = await kernel.discover();
expect(demo.name).toBe('ever-plugin-demo');
expect(demo.manifest.provides).toContain('ever.datasource');
// the plugin module has NOT been imported yet — manifest is pure data
```

---

## 3. Select the provider in declarative config (ever.yml)

Selection is data the Agent edits; the manifest is read-only (NFR-006, §73.2).

```yaml
# ever.yml (selection surface)
providers:
  datasource: demo          # selects which DataSource token wins
extensions:
  - demo                    # switches on the /demo contribution
secrets:
  demo: env:DEMO_KEY        # by NAME — value never inlined (FR-015)
```

---

## 4. Boot once and observe the lifecycle order

```ts
const plugins = await kernel.discover();
const runtime = await kernel.boot(plugins);
// boot ran, in order (§73.1):
//   load -> config(waterfall, deep-merged) -> select -> resolve(first/bail)
//        -> register(accumulate) -> render:setup / server:setup
```

**Verify boot-once (FR-010, NFR-007, §75.3, acceptance #12).** After `boot`, `runtime.registry`
holds typed tokens. Resolving twice returns the **same** singleton; there is no API to re-resolve
per request.

```ts
const a = runtime.registry.resolve(DataSourceRef);
const b = runtime.registry.resolve(DataSourceRef);
expect(a).toBe(b);                       // resolved once, held thereafter
```

---

## 5. Verify provider = one wins; contribution = all run

**One wins (FR-003, acceptance #1, #2).** Add a second plugin that also `provides` `DataSourceRef`.
With `ever.yml` selecting `demo`, first/bail stops at the selected provider; the other does not
bind.

```ts
expect(runtime.registry.resolve(DataSourceRef)).toBeInstanceOf(DemoSource);  // not the other
```

**All accumulate (FR-004, acceptance #3).** Add a second plugin contributing to `ProtocolPoint`
(e.g. `/graphql`). Both contributions are kept and active.

```ts
const protocols = runtime.registry.contributions(ProtocolPoint);
expect(protocols.map((p) => p.path)).toEqual(expect.arrayContaining(['/demo', '/graphql']));
```

---

## 6. Verify config waterfall (deep-merge)

Two plugins each tap `config`; partials deep-merge before selection (FR-007, acceptance #4).

```ts
// plugin A: { render: { budget: { tier3PerMin: 5 } } }
// plugin B: { render: { theme: 'dark' } }
expect(runtime.config.render).toEqual({ budget: { tier3PerMin: 5 }, theme: 'dark' });
```

---

## 7. Verify sequential vs parallel phases

```ts
await kernel.runSequential('build', ctx);   // build hooks run in order, awaited (FR-006, #5)
await kernel.runSequential('deploy', ctx);  // deploy hooks run in order, awaited
kernel.fireParallel('observe', event);      // observe hooks fire unordered, fire-and-forget
```

---

## 8. Verify the safety guarantees (§33)

**Redeclaration is an error (FR-016, acceptance #8).** Two plugins binding the same token in the
same scope:

```ts
await expect(kernel.boot([demo, demoClone])).rejects.toMatchObject({ code: 'TOKEN_REDECLARED' });
```

**Least privilege (FR-014, acceptance #7).** The grant equals the manifest `needs` — no more.

```ts
const grant = runtime.grants.get('ever-plugin-demo')!;
expect(grant.net).toEqual(['api.demo.test']);
expect(grant.secrets.map((s) => s.name)).toEqual(['DEMO_KEY']);
// a fetch to an undeclared host, or a read of an undeclared secret, is denied
```

**Secrets by name (FR-015).** `DEMO_KEY` is resolved through the secrets provider, never read
from `ever.yml`; no secret value appears in the config.

**Failure isolation (FR-017, acceptance #9).** A plugin that throws in a phase is attributed and
contained — the rest of the runtime keeps working.

```ts
const runtime = await kernel.boot([demo, throwsInConfig]);
// throwsInConfig's failure is attributed to it (KernelError.plugin === 'throwsInConfig',
// code 'PLUGIN_PHASE_THROW'); demo still resolves; the renderer/runtime does not crash
expect(runtime.registry.resolve(DataSourceRef)).toBeDefined();
// AS-BUILT (FR-027): the boot result names the degraded plugin
expect(runtime.degraded).toContain('throwsInConfig');
```

> **Structural vs plugin errors (FR-031).** A plugin's own throw is contained as above. A
> `TOKEN_REDECLARED` or `PROVIDER_UNRESOLVED` is STRUCTURAL — by default the isolator re-throws it so
> `boot()` rejects (a misconfiguration the operator must fix). A host may flip `rethrowStructural`
> off to contain those too.

**Same trust boundary as generated code (FR-018).** Anything the `/demo` contribution renders or
runs passes the same constrained-decoding/validation/sandbox gate as model output — confirm no
plugin path bypasses the policy gate (no iframe, no raw client script). (Cross-feature:
`016-policy-gate`.)

---

## 9. Runtime install, no rebuild (FR-013, acceptance #11)

Install a fresh plugin by name and re-boot WITHOUT rebuilding the core. The selection is appended
to `ever.yml` as a reviewable diff (the `0 add <name>` flow's mechanism; the CLI verb itself is
out of scope here).

```ts
// after `npm i ever-plugin-newthing` into the project
const plugins = await kernel.discover();        // picks up the new package
const runtime = await kernel.boot(plugins);     // no core rebuild; resolved through the lifecycle
```

---

## 10. (As-built) Exercise the additive seams (FR-022 … FR-038)

**Mint a custom token (FR-022).** Authors normally import the known refs, but a downstream package can
mint its own:

```ts
import { defineToken, definePoint } from '@ever-zero/plugin';
const PaymentsRef = defineToken<PaymentsProvider>('acme.payments'); // frozen; empty id throws
const HookPoint = definePoint<MyHook>('acme.hook');
```

**Probe an optional capability without throwing (FR-029).**

```ts
expect(runtime.registry.tryResolve(CacheProviderRef)).toBeUndefined(); // unbound → undefined, no throw
expect(runtime.registry.isBound(DataSourceRef)).toBe(true);
```

**Validate plugin options against a `configSchema` (FR-036).**

```ts
import { validateOptions } from '@ever-zero/kernel';
const res = await validateOptions(optionsSchema, rawOptions); // Standard-Schema (Zod/Valibot/ArkType)
if (!res.ok) throw new Error(res.issues.map((i) => i.message).join(', '));
```

**Contribute an agentic Skill/Tool (FR-037, 027 §16b).** Skills + Tools are *contributions* (all run):

```ts
import { SkillPoint, ToolPoint, defineSkill, defineTool } from '@ever-zero/plugin';
register(reg) {
  reg.get(SkillPoint).add(defineSkill({ manifest: { name: 'query-pg', description: '…' }, /* … */ }));
  reg.get(ToolPoint).add(defineTool({ name: 'lookup', inputSchema, execute }));
}
```

**Set a route's execution placement (FR-038, 026 §58).** Declarative, gate-cleared, never an iframe:

```ts
import { definePlacementOptIn } from '@ever-zero/plugin';
const optIn = definePlacementOptIn({ placement: 'client', profile: 'strict', clientExecution: 'allow-worker-quickjs' });
// an unknown placement / clientExecution / execution profile throws at the authoring site
```

---

## Done — what you have proven

- Typed tokens give compile-time safety (§2).
- A provider resolves to exactly one winner; contributions all accumulate (§5).
- Config deep-merges as a waterfall before selection (§6); build/deploy are sequential, observe
  is parallel (§7).
- Manifests are readable without execution (§2); selection is declarative `ever.yml` data (§3).
- Resolution happens once at boot and is never re-decided per request (§4).
- The four safety guarantees hold: redeclaration error, least privilege, secrets by name, failure
  isolation, same trust boundary (§8).
- Runtime install needs no core rebuild (§9).

These collectively satisfy the spec's Review & Acceptance Checklist for `001-plugin-kernel`.
