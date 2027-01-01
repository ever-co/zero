# `@ever-zero/provider-ai-anthropic`

> **Opt-in direct-vendor (gateway-bypass) `AgentProvider` for a direct vendor billing relationship —
> env-gated, never the default; `cost.usd` passes through at cost, never marked up** (pricing plan §5.2).
> License: Apache-2.0. Private/`restricted` publish.

This plugin `provides` the same `AgentProviderRef` token as `@ever-zero/provider-ai-sdk` — **exactly one
AgentProvider wins per environment** (§32), so selecting `provider-ai-anthropic` by token replaces
the default with **no edit to `@ever-zero/core` or any other plugin** (FR-010, NFR-004). It is the
**direct-SDK** path the plan names: a direct vendor relationship instead of the Vercel AI Gateway or
OpenRouter.

## Opt-in by design (OSS-only-defaults)

- **Never the default.** Reached only when the env-gated **`ANTHROPIC_API_KEY`** resolves.
- **Creds-free degradation.** With no key it degrades to the deterministic, schema-valid **offline**
  plan (the same `MaybeOfflineAgent` path), so `0`, the examples, and the console still run.
- **Paid path, at cost (not zeroed).** The `agent.generate` OTel span carries `cost.usd` unchanged
  and Ever One meters it **at cost, with no markup** (R110/R124). Anthropic's Messages API reports
  token counts but **no price**, so a direct call's cost is unreported and reads `0` — the agent never
  invents a figure (FR-012). The token counts ride the same span.

## How it reuses the existing seam (no second vendor edge)

The **only** place a model SDK is imported stays `@ever-zero/provider-ai-sdk` (Principle 8). This plugin
routes through the vendor's **OpenAI-compatible base URL** (`https://api.anthropic.com/v1`) via the
additive **`gatewayFactory`** seam (`resolveCustomGateway({ baseURL })`) — so it pulls in **no**
additional `ai`/`@ai-sdk/*` dependency. The additive **`ambientCredentialEnv`** seam points the
opt-in selector at `ANTHROPIC_API_KEY`.

## Selection in `ever.yml`

```yaml
agent:
  provider: provider-ai-anthropic      # selects this provider by token (no code edit)
  model: { vendor: anthropic, name: claude-sonnet-4-5 }   # a FIELD
  secretRef: ANTHROPIC_API_KEY         # a NAME, never a value (FR-009, Principle 9)
  direct:
    baseURL: https://api.anthropic.com/v1   # optional override (e.g. a vendor-compatible proxy)
```

## Public API (named exports, `src/index.ts`)

`default` (the `definePlugin` value), `plugin`, `agentProvider`, `anthropicDepsFromContext`,
`anthropicGatewayFactory`, `parseAnthropicAgentConfig`, `PLUGIN_NAME`, `PROVIDER_ID`,
`ANTHROPIC_BASE_URL`, `ANTHROPIC_SECRET_REF`, `DEFAULT_ANTHROPIC_MODEL`, `AgentProviderRef`,
`VERSION` (+ types `AnthropicAgentBootContext`, `AnthropicAgentConfig`, `StartSpan`).

## Develop

The adapter uses the shared AI SDK 7 provider. Model credentials and routing remain specific to this plugin.

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit
pnpm test        # vitest run (creds-free; the `ai` vendor module is mocked)
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@ever-zero/provider-ai-sdk`. The live vendor leg is
env-gated (`ANTHROPIC_API_KEY`); tests mock the vendor SDK and never reach the network.

## License

[Apache-2.0](../../../LICENSE).
