# `@ever-zero/provider-ai-local`

> **The OSS-default `AgentProvider`: local OpenAI-compatible inference (Ollama / llama.cpp /
> LM Studio) — selectable with NO credentials and NO markup** (pricing plan §5.2, D6).
> License: Apache-2.0. Private/`restricted` publish.

This plugin `provides` the same `AgentProviderRef` token as `@ever-zero/provider-ai-sdk` — **exactly one
AgentProvider wins per environment** (§32), so selecting `provider-ai-local` by token replaces the
default with **no edit to `@ever-zero/core` or any other plugin** (FR-010, NFR-004). It is the true OSS
inference path: it runs **creds-free**, talks only to a **local** server, and is **never marked up**.

## When a local model answers without using a tool

Some local servers always produce the final JSON if a request also offers tools.
For these servers, set `EVER_LOCAL_AI_TOOL_MODE=separate` in the environment
that starts Zero. Leave it unset for normal operation.

The first request asks the model to choose an action or `answer-directly`.
That choice reads and changes nothing. The same permission checks apply to
every action. The next request receives the result and produces the structured
reply. Even an ordinary question can cost two local calls when tools are available.
This mode supports one batch of actions per turn. Leave it off for workflows
that require several successive tool decisions.

The normal path still handles turns without tools, a one-step budget, stop
tools, a custom step policy or a tool already named `answer-directly`.

## Why it satisfies the OSS-only-defaults rule

- **No credentials required.** A local server needs no API key; this provider is constructible and
  selectable with an empty config.
- **Creds-free degradation.** With nothing configured it degrades to the deterministic, schema-valid
  **offline** plan (the same `MaybeOfflineAgent` path `@ever-zero/provider-ai-sdk` ships), so `0`, the
  examples, and the console run end-to-end with **no local server present**.
- **Real local inference when configured.** Point it at a local OpenAI-compatible server — set
  `agent.local.baseURL`, `local.enabled: true`, or the `EVER_LOCAL_AI_BASE_URL` env — and it routes
  real inference through that host. It **never** reaches a commercial gateway.
- **Zero cost, never marked up (D6).** The `agent.generate` OTel span carries `cost.usd` for Platform
  metering; this plugin wraps the span so **`cost.usd = 0`** on the local path — the Platform meters
  it at zero (the 0% OSS BYOK path).

## How it reuses the existing seam (no SDK re-import)

The **only** place the Vercel AI SDK (`ai`) is imported stays `@ever-zero/provider-ai-sdk` (Constitution
Principle 8). This plugin composes that package:

- the credential-aware **`MaybeOfflineAgent`** runner drives both the real call and the offline path;
- the additive **`gatewayFactory`** seam (`resolveCustomGateway({ baseURL })`) routes the **same**
  `AiSdkAgent` through the local server's OpenAI-compatible base URL — no `ai` import here;
- the **`SpanSink`** seam is wrapped (`zeroCostSink`) to pin `cost.usd = 0`.

## Selection in `ever.yml`

```yaml
agent:
  provider: provider-ai-local          # selects this provider by token (no code edit)
  model: { vendor: ollama, name: llama3.1 }   # a FIELD — your local server's model name
  local:
    baseURL: http://127.0.0.1:11434/v1 # OpenAI-compatible local host (Ollama default)
    enabled: true                      # force the real local path (else: creds-free offline)
```

Defaults: model `ollama/llama3.1`, base URL `http://127.0.0.1:11434/v1` (overridable via
`EVER_LOCAL_AI_BASE_URL`). No `secretRef` is required; a key-gated local server may name one.

### Match the server's model IDs

By default the request sends `vendor/name`. Check the IDs your local server
lists at `GET /v1/models`. If it lists `model.one` and rejects
`local/model.one`, set `agent.local.modelIdFormat` to `name`.

```yaml
agent:
  provider: provider-ai-local
  model: { vendor: local, name: model.one }
  local:
    baseURL: http://127.0.0.1:8080/v1
    modelIdFormat: name
```

In this mode the provider sends each configured model's exact `name`,
including any slashes or tags in that field. The same rule applies to
`agent.routing.fallbacks`. Routing and traces keep the qualified IDs.
An explicit `vendor/name` selects the default. The format by itself
does not enable network access.

## Public API (named exports, `src/index.ts`)

`default` (the `definePlugin` value), `plugin`, `agentProvider`, `localDepsFromContext`,
`resolveLocalMode`, `localGatewayFactory`, `parseLocalAgentConfig`, `localServerConfigured`,
`zeroCostSink`, `zeroCostStartSpan`, `PLUGIN_NAME`, `PROVIDER_ID`, `DEFAULT_LOCAL_BASE_URL`,
`DEFAULT_LOCAL_MODEL`, `LOCAL_BASE_URL_ENV`, `AgentProviderRef`, `VERSION` (+ types
`LocalAgentBootContext`, `LocalAgentConfig`, `StartSpan`).

## Optional authentication from the CLI

The manifest declares one optional secret name, `LOCAL_AI_API_KEY`.
The CLI requests a handle only for an explicit `agent.secretRef` with that
name and a loopback server pinned by `EVER_LOCAL_AI_BASE_URL`. If the
project specifies a base URL it must match the pin. A keyless server
needs neither the reference nor a secret. Never put a value in `ever.yml`.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit
pnpm test        # vitest run (creds-free, offline)
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@ever-zero/provider-ai-sdk`. No commercial dependency.

## License

[Apache-2.0](../../../LICENSE).
