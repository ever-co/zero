# `@ever-zero/provider-ai-openrouter`

> **Opt-in `AgentProvider` for the OpenRouter neutral gateway — env-gated, never the default; emits
> the real, at-cost `cost.usd` so the host can meter** (pricing plan §5.2).
> License: Apache-2.0. Private/`restricted` publish.

This plugin `provides` the same `AgentProviderRef` token as `@ever-zero/provider-ai-sdk` — **exactly one
AgentProvider wins per environment** (§32), so selecting `provider-ai-openrouter` by token replaces
the default with **no edit to `@ever-zero/core` or any other plugin** (FR-010, NFR-004).

## Opt-in by design (OSS-only-defaults)

- **Never the default.** It is reached only when the env-gated **`OPENROUTER_API_KEY`** resolves.
- **Creds-free degradation.** With no key it degrades to the deterministic, schema-valid **offline**
  plan (the same `MaybeOfflineAgent` path), so `0`, the examples, and the console still run.
- **Paid path, at cost (not zero).** Unlike the local OSS provider, this is a paid route: the
  `agent.generate` OTel span carries the turn's **real `cost.usd`**, which Ever One meters **at cost,
  with no markup** (R110/R124). Every request turns on OpenRouter's usage accounting
  (`usage: { include: true }`); the agent reads each call's `usage.cost` and, on a **BYOK** call (where
  `usage.cost` is only OpenRouter's fee), adds the provider-billed
  `usage.cost_details.upstream_inference_cost`. Every call of the turn counts (tool-loop steps and
  repairs). Cost is never zeroed here.

## How it reuses the existing seam (no SDK re-import)

The **only** place `ai` (the Vercel AI SDK) is imported stays `@ever-zero/provider-ai-sdk` (Principle 8).
This plugin composes that package:

- the credential-aware **`MaybeOfflineAgent`** runner drives the real call + the offline path;
- the additive **`gatewayFactory`** seam (`resolveCustomGateway({ baseURL })`) routes the **same**
  `AiSdkAgent` through OpenRouter's OpenAI-compatible base URL (`https://openrouter.ai/api/v1`),
  with the additive `extraBody` option adding `usage: { include: true }` to every request;
- the additive **`ambientCredentialEnv`** seam points the opt-in selector at `OPENROUTER_API_KEY`
  (not the gateway's default `AI_GATEWAY_API_KEY`).

## Selection in `ever.yml`

```yaml
agent:
  provider: provider-ai-openrouter     # selects this provider by token (no code edit)
  model: { vendor: anthropic, name: claude-sonnet-4.6 }   # an OpenRouter model slug (a FIELD)
  secretRef: OPENROUTER_API_KEY        # a NAME, never a value (FR-009, Principle 9)
  openrouter:
    baseURL: https://openrouter.ai/api/v1   # optional override
```

## Public API (named exports, `src/index.ts`)

`default` (the `definePlugin` value), `plugin`, `agentProvider`, `openRouterDepsFromContext`,
`openRouterGatewayFactory`, `parseOpenRouterAgentConfig`, `PLUGIN_NAME`, `PROVIDER_ID`,
`OPENROUTER_BASE_URL`, `OPENROUTER_SECRET_REF`, `OPENROUTER_USAGE_ACCOUNTING`, `DEFAULT_OPENROUTER_MODEL`, `AgentProviderRef`,
`VERSION` (+ types `OpenRouterAgentBootContext`, `OpenRouterAgentConfig`, `StartSpan`).

## Develop

The adapter uses the shared AI SDK 7 provider. Model credentials and routing remain specific to this plugin.

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit
pnpm test        # vitest run (creds-free; the `ai` vendor module is mocked)
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@ever-zero/provider-ai-sdk`. The live OpenRouter leg is
env-gated (`OPENROUTER_API_KEY`); tests mock the vendor SDK and never reach the network.

## License

[Apache-2.0](../../../LICENSE).
