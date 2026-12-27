---
title: Writing a Plugin
sidebar_position: 2
---

# Writing a Plugin

Everything in Ever Zero except the fixed substrate is a plugin (Constitution [Principle 8](../concepts/the-constitution.md)). A plugin is a typed object passed to `definePlugin` — it either **provides** a capability (one wins per seam) or **registers** contributions to an extension point (all accumulate). See [Plugins & the kernel](../concepts/plugins-and-the-kernel.md) for the model; this guide is the how-to.

## 1. Package shape

A plugin is an ordinary package the kernel can discover. Discovery recognizes `@ever-zero/*`, `@ever-zero/plugin-*`, and `ever-plugin-*` names. It must be ESM (`"type": "module"`) and carry an `ever` manifest:

```jsonc
// package.json
{
  "name": "ever-plugin-acme",
  "version": "0.1.0",
  "type": "module",
  "exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } },
  "dependencies": { "@ever-zero/core": "*", "@ever-zero/plugin": "*" },
  "ever": {
    "provides": ["@ever-zero/core:data-source"],
    "needs": { "net": ["api.acme.com"], "secrets": ["ACME_API_KEY"] }
  }
}
```

The `ever` manifest is **pure data** the kernel reads *before* importing your code — to derive grants and validate structure. Keep `provides`/`needs` honest: they are your least-privilege contract.

## 2. `definePlugin` — the typed entry point

`definePlugin` is a typed identity helper: it returns your object unchanged but gives you full inference against the imported tokens. It does **no work** and has **no side effects**, so a plugin module can be imported for its shape without running anything.

### Providing a capability

```ts
import { definePlugin, DataSourceRef } from "@ever-zero/plugin";
import { AcmeSource } from "./acme-source.js";   // note the explicit .js extension (NodeNext ESM)

export default definePlugin({
  name: "ever-plugin-acme",
  provides: [
    // `impl` may be an eager value or a `(ctx) => T` factory that receives the
    // least-privilege PluginContext (config, env, granted net/secret handles).
    { ref: DataSourceRef, impl: (ctx) => new AcmeSource(ctx) },
  ],
});
```

Because `DataSourceRef` is a phantom-typed token, `impl` **must** satisfy the `DataSource` interface or the build fails. Exactly one provider wins per ref; if two plugins provide the same ref, an operator disambiguates with a selection in [`ever.yml`](./configuration.md#provider-selection-by-token).

### Contributing to an extension point

Contributions **accumulate** — every plugin's items coexist. This is how protocols stack (`llms-txt`, `proto-rest`, `proto-mcp`, … all add to `ProtocolPoint`):

```ts
import { definePlugin, ProtocolPoint } from "@ever-zero/plugin";

export default definePlugin({
  name: "ever-plugin-acme-feed",
  register(reg) {
    reg.get(ProtocolPoint).add({
      path: "/acme.json",
      build: async (ctx) => ({ body: JSON.stringify(await ctx.facts("acme")) }),
    });
  },
});
```

### Riding the lifecycle

`hooks` tap the kernel's typed lifecycle bus — config waterfall, resolve, setup, observe:

```ts
export default definePlugin({
  name: "ever-plugin-acme",
  hooks: {
    config: (cfg) => ({ ...cfg, acme: { region: cfg.acme?.region ?? "us" } }),
    observe: (event) => log(event),
  },
});
```

## 3. Capabilities and secrets {#capabilities-and-secrets}

Zero runs every plugin under **least privilege** (Constitution [Principle 9](../concepts/the-constitution.md)). You declare what you need in the manifest; the kernel grants only that and threads it into your `PluginContext`:

```ts
{ ref: DataSourceRef, impl: (ctx) => {
    // ctx.grant.net   — only the hosts you declared in needs.net
    // ctx.grant.secret(name) — resolves a secret by NAME (declared in needs.secrets)
    const key = ctx.grant.secret("ACME_API_KEY");   // value comes from the secrets provider
    return new AcmeSource({ key, fetch: ctx.grant.net });
  }
}
```

- **Net**: a host not in `needs.net` is not reachable.
- **Secrets**: referenced **by name only**. The value never appears in `ever.yml`, your code, or the manifest — it is resolved at boot from the environment or a vault. A `needs.secrets` entry that looks like a value (`env:X=...`) is rejected as a malformed manifest.

## 4. Ordering & applicability

Control when your plugin runs, Vite-style:

```ts
definePlugin({
  name: "ever-plugin-acme",
  enforce: "pre",          // run before core/unenforced plugins ("pre" | "post" | omit)
  apply: "deploy",         // only in deploy mode ("dev" | "build" | "deploy" | (cfg, env) => boolean)
  // ...
});
```

## 5. Install and verify

A plugin installs **at runtime** — no core rebuild:

```bash
0 add acme               # resolves the short name → ever-plugin-acme, wires ever.yml as a data diff
0 check                  # confirms it loaded, resolved, and is not degraded
```

`0 check` lists `resolved providers` and `degraded: []`. If your plugin appears in `degraded`, its manifest failed validation or it threw during load — the kernel contains it and attributes the failure rather than crashing the boot.

## 6. Test it against the real kernel

You don't need to publish to test. Hand your plugin to the kernel programmatically — the embedding path the framework's own examples use:

```ts
import { bootFromPlugins } from "@ever-zero/kernel";
import acme from "../src/index.js";

const resolved = await bootFromPlugins(
  { root: ".", env: {}, selection: { providers: {}, extensions: [] } },
  [acme],
);
const source = resolved.registry.resolve(DataSourceRef);   // your impl, bound
```

Programmatic boot accepts any valid package name (the node_modules name-shape gate applies only to disk discovery), so an in-process fixture boots the **real** kernel, registry, and lifecycle — see the [hello-ever](../examples.md) example for a full end-to-end wiring.

## Conventions

- **ESM only**, `NodeNext` — relative imports use explicit `.js` extensions.
- Provider refs end in `Ref`; extension points end in `Point`.
- Open each source file with a `/** … */` header citing the design-doc `§NN` / spec `FR-xxx` it implements.
- Ship a `README.md`; keep `pnpm build`, `pnpm typecheck`, `pnpm test` green.
