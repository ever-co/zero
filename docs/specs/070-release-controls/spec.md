# 070 · Server configuration and feature flags

A site can select a layout, a private app can turn on a form and an agent can select a reviewed model policy without importing a hosting platform into the renderer. The same setting names and value contracts work in TypeScript and Rust.

## Contract

- **FR-001.** The host defines a bounded table of settings. Each has a lowercase key, one named source, a typed fallback and a closed value domain. Support booleans, allowlisted string variants and integers in an inclusive safe range. Validate the entire table before calling a source. No configuration value can inject executable code, a URL, a secret name or an unreviewed agent into the application.
- **FR-002.** Capture one snapshot per request or task. A scoped source sees only the application, tenant, environment and an optional opaque targeting key. Keep provider clients and credentials server-side. Do not copy prompts, request headers, cookies, identities or targeting keys to traces or snapshots. The host chooses each source. Do not silently fall through to a differently scoped provider.
- **FR-003.** Resolve one typed value per key. A missing provider or key, wrong type, unapproved variant, invalid integer, exception or provider failure uses the declared fallback and reports a fixed reason. Never return an SDK error to an application. Enforce a caller deadline in the asynchronous host and check cancellation between synchronous calls. Never reuse a previous user's outcome.
- **FR-004.** Support local values, an OpenFeature client and optional managed flag and configuration adapters. Import provider SDKs only through dedicated server entries. SDK setup and shutdown belong to the host. Test with actual local SDKs or test transports, without remote credentials. Rust applications can use their own provider implementation and the shared contract with no JavaScript runtime.
- **FR-005.** Treat decisions as preferences. Authorization, release grants, tooling, data access, budget limits and model allowlists always take precedence. Check an existing task placement before routing new work. Never use a flag to reassign an in-flight child. Keep a targeted request private. To serve a variant publicly, publish it under a distinct release with a public, untargeted configuration and follow [page withdrawal](../058-portable-web/page-cache.md) when changing it.

## Acceptance

- T001. Exercise the same source, domain, fallback and privacy cases in Rust and TypeScript. Reject an invalid declaration before the first read.
- T002. Verify SDK imports are optional. Exercise real local providers and control transport failures. Fail closed on missing values and cancelled work.
- T003. Use a validated setting to narrow a [delegation menu](../060-agent-delegation/routing.md). Exercise two audiences and pin an in-flight task to its original placement.
- T004. Verify production-equivalent identity, targeting rules, region consistency and provider outage in isolated deployments before publishing any targeted rollouts.
