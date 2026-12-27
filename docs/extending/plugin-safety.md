---
title: Plugin Safety
sidebar_position: 6
description: How third-party plugins stay safe in Ever Zero through capability scoping, least privilege, runtime install, secrets-by-name, and namespacing.
---

# Plugin Safety

A modular system invites untrusted code. Ever Zero treats plugins the way it treats the model and the data (Appendix F): useful, but not trusted by default. This page covers the four mechanisms the kernel (§31) enforces so that any plugin from any author can run without compromising the renderer, the data repo, or the host runtime.

## The trust boundary

A plugin widens what a site can *do* — it never widens what the site is allowed to *bypass*. Anything a plugin causes to be rendered or run passes the same constrained-decoding, validation, and sandbox guarantees as direct model output (§9, Appendix F). The kernel draws the boundary; the plugin operates inside it.

## Safety mechanisms

### Namespacing and encapsulation

Plugin packages use a scoped naming convention (`@ever-zero/plugin-NAME` or `ever-plugin-NAME`). Inside the kernel, capabilities are registered in *scoped contexts* (Fastify-style) that enforce isolation:

- Every capability token is **namespaced** (ESLint-style), so two plugins that both want to provide, say, a cache adapter register under distinct, non-colliding names.
- **Redeclaring a token in the same scope is a hard error**, not a silent overwrite. Conflicts surface immediately at boot rather than producing unpredictable runtime behavior.

### Declared capabilities and least privilege

A plugin's npm manifest includes an `ever` field that declares, ahead of installation, every token the plugin provides and every resource it needs:

```json
{
  "ever": {
    "provides": ["ever.git"],
    "needs": {
      "net": ["api.github.com"],
      "secrets": ["GITHUB_TOKEN"]
    }
  }
}
```

The kernel reads this manifest at install time. It grants **only** the declared resources — if the manifest does not list a network host or secret name, the plugin cannot reach it. This is the same capability-scoping model used by browser extension manifests and mobile app permissions.

### Secrets by name, never in config

Plugins reference secrets by a logical name (e.g. `GITHUB_TOKEN`). The kernel resolves that name through a **secrets provider** at runtime. Secret values are:

- Never stored in `ever.yml`
- Never passed as plaintext through the plugin API surface
- Injected only into the plugin that declared the dependency, inside a scoped context

This keeps the data repo credential-free by construction (Constitution P9).

### Isolated failure

A plugin that throws during a lifecycle phase is **attributed and contained** (Backstage-style):

- The failure is tagged with the plugin's name in the error record.
- The kernel degrades the affected capability gracefully rather than crashing the renderer.
- Other plugins and the core render pipeline continue uninterrupted.

One bad extension degrades a capability; it does not take down the site.

### Runtime install under the same guarantee

Plugins install at runtime via `0 add <name>`. Because the manifest is machine-readable, the **model** can reason about a capability before it is installed — deciding whether to install it based on declared resources and tokens alone. After install, the same boot-time scoping, least-privilege grant, and secret-resolution rules apply immediately; there is no elevated trust for freshly installed packages.

## Summary table

| Mechanism | What it prevents |
|---|---|
| Namespaced tokens + scoped contexts | Silent clobbering between plugins; redeclare = error |
| Declared capabilities, kernel-granted only | Unapproved network access or filesystem access |
| Secrets by name via secrets provider | Credential leakage into `ever.yml` or the data repo |
| Isolated failure attribution | One plugin crash bringing down the renderer |
| Same sandbox as model output | Plugin-triggered renders bypassing validation |

## Relationship to the plugin manifest

The `ever` manifest field is what makes this work end-to-end. It lets the kernel enforce least privilege before a single line of plugin code runs, lets the CLI present a clear install-time permissions summary, and lets the model (`0 add`) make informed decisions about which plugins to suggest.

The full `EverPlugin` interface — `provides`, `register`, and `hooks` — is defined in §31. Safety constraints apply to all three entry points equally.

:::info
The manifest-driven approach also enables the Ever Zero marketplace: third parties can publish Git hosts, model backends, protocols, and deploy targets without a pull request to the core, and the kernel enforces the same safety rules for marketplace plugins as for first-party ones.
:::

:::warning
Secrets must always be referenced by name in plugin code — never hardcoded, interpolated from env at build time, or written to `ever.yml`. The kernel's secrets provider is the only sanctioned resolution path (Constitution P9).
:::

:::note
Provider resolution happens **once at boot**, not per request. A plugin cannot re-register or escalate its declared capabilities after the kernel has completed the boot lifecycle. The request path never re-resolves providers.
:::

## Learn more

- [Part VII: The Modular Architecture](../design/07-modular-architecture.md) — §33 Keeping third-party plugins safe, §31 The plugin kernel, §32 Two shapes of extension
