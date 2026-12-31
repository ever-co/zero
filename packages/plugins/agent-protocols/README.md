# @ever-zero/plugin-agent-protocols

Use `connectTaskPeer` for explicitly authorized A2A 1.0 JSON-RPC text tasks. Bind `createCommerceDiscovery` only when your application already operates the reviewed Common Ask service. Neither import loads an editor SDK.

Opt into [streaming and subscriptions](../../../docs/specs/068-agent-protocols/task-stream.md) and [private context history](../../../docs/specs/068-agent-protocols/task-context.md) separately. Use the [Rust task peer](../../../docs/specs/068-agent-protocols/native-tasks.md) to continue the same task on another authorized worker.

The optional `@ever-zero/plugin-agent-protocols/acp` entrypoint uses the installed `@agentclientprotocol/sdk` peer. Connect one private editor owner at a time with `connectEditor`. Its v1 transport accepts one text block per prompt. It grants no filesystem access, shell or additional servers to the application.

For [retained threads](../../../docs/specs/068-agent-protocols/editor.md), `connectNativeEditor` supports separate load and resume grants. Use the optional Rust `editor` feature to reconnect the same client across hosts.

See the [host guide](../../../docs/specs/068-agent-protocols/guide.md) for authorization, message limits and examples. The [loopback app](../../../examples/agent-loopback) also demonstrates inbound task delivery and selective MCP publication with a service provider.

```sh
pnpm --filter '@ever-zero/plugin-agent-protocols...' build
pnpm --filter @ever-zero/plugin-agent-protocols typecheck
pnpm --filter @ever-zero/plugin-agent-protocols test
```
