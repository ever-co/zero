# `@ever-zero/provider-claude-code`

> **An `AgentProvider` that shells a locally-installed Claude Code CLI (`claude`) in non-interactive
> print mode — use the model you ALREADY have on your machine, with NO Ever Zero API key.**
> License: Apache-2.0. Private/`restricted` publish.

This plugin `provides` the same `AgentProviderRef` token every other Ever Zero provider does — **exactly
one AgentProvider wins per environment** (§32), so selecting `provider-claude-code` by token replaces
the default with **no edit to `@ever-zero/core` or any other plugin**. The model is one config field of the
Agent, never the contract (Principle 2): the provider extracts the prompt's intent, runs `claude`
once, and wraps stdout as the **same render-IR `Output`** the offline floor emits, so the
projection/console read it with no special-casing.

It is the answer to "how does bare `0` connect to a model if I never set any API keys?" when you
already have Claude Code installed: bare `0` **detects** `claude` on your PATH and **offers** to use
it for the session.

## Non-interactive invocation

```
claude -p "<prompt>" --output-format text
```

- `-p` / `--print` — "Print response and exit", Claude Code's documented non-interactive mode.
- `--output-format text` — plain text on stdout (no JSON envelope to parse).

The prompt is passed as a **single argv element** (via `execFile`, **no shell**), so a hostile intent
can never inject a shell command (no interpolation surface).

## Creds-free + OSS-safe

- **No network, no Ever Zero secret.** A local CLI is a pure local process; the manifest declares
  `needs: { net: [], secrets: [] }`. The `claude` binary owns its **own** auth out-of-band (its login
  or `ANTHROPIC_API_KEY`) — Ever Zero references no secret and opens no socket.
- **Degrades, never throws.** A missing binary, a non-zero exit, or empty stdout each produces a
  deterministic, schema-valid **degraded** `Output` carrying a clear, actionable notice — the console
  surfaces it honestly instead of crashing.
- **Injectable spawn for tests.** The spawn is a `runCli` function defaulting to a real `execFile`;
  tests inject a fake so the suite never spawns a real process (creds-free + deterministic).

## Selection in `ever.yml`

```yaml
plugins:
  - "@ever-zero/provider-claude-code"
agent:
  provider: provider-claude-code   # selects this provider by token (no code edit)
```

`0 add claude-code` (or `0 add claude`) installs it and wires the `plugins:` entry as a reviewable
data diff. Bare `0` offers it automatically when `claude` is detected on PATH and no provider is
configured.

## Public API (named exports, `src/index.ts`)

`default` (the `definePlugin` value), `plugin`, `agentProvider`, `makeClaudeCodeAgent`,
`buildClaudeArgs`, `CliAgent`, `intentTextOf`, `degradedOutput`, `defaultRunCli`, `PLUGIN_NAME`,
`CLI_COMMAND`, `CLAUDE_CODE_CONFIG`, `CLI_PROVENANCE_SOURCE`, `AgentProviderRef`, `VERSION` (+ types
`CliAgentConfig`, `CliAgentDeps`, `CliRunResult`, `RunCli`).

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit
pnpm test        # vitest run (creds-free: a fake runCli, no real spawn)
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`. No commercial dependency, no SDK.

## License

[Apache-2.0](../../../LICENSE).
