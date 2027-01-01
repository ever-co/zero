# A private tool catalog

Enable composition in the native runtime when the host can select trusted resources after authenticating the caller. The host chooses providers independently of the catalog. A turn can use the same search contract with different models.

```ts
import { makeNativeRuntime } from "@ever-zero/runtime-native"

const runtime = makeNativeRuntime(agent, {
  store,
  scope: currentVerifiedActor,
  composition: {
    maxSteps: 6,
    maxOperations: 8,
    async select({ scope, turnId, signal }) {
      const inventory = await registry.resolve(scope, { turnId, signal })
      return {
        model: inventory.model,
        skills: inventory.skills,
        memory: inventory.privateMemory,
        catalog: [{
          namespace: "atlas",
          tool: inventory.distance,
          usage: 'Supply a trail name in {"trail":"river"}',
        }],
      }
    },
    authorize(ctx, grant) {
      return grant.kind === "discover"
        ? access.canList(ctx.scope, grant.name)
        : access.canRead(ctx.scope, ctx.turnId, grant.name, grant.input)
    },
    observe(event) {
      metrics.increment(event.operation, event.outcome)
    },
  },
})
```

Here the agent, store, identity resolver, inventory registry, access service and metrics belong to the application. `inventory.distance` is a reviewed `ToolDef` named `distance` with a Standard Schema input validator and an executable function. Bind its downstream data access to the authenticated scope and pass the supplied signal to long operations. Keep descriptions short and public to the permitted audience. Avoid transforms that depend on the caller's object identity.

The inference adapter receives two gated tools when the catalog is nonempty. The model calls `catalog_search` with a keyword to receive a [ranked list](./catalog.md) of authorized entries. The default limit is eight. An optional `limit` accepts 1 through 50. It can then call `catalog_call` with a qualified name and an input object. Both operations consume the shared allowance. Failed validation and denied access yield a generic response. An invocation cannot use a name learned in a previous turn without rediscovering it. A tool can still have completed an effect when its result cannot be delivered. Use application-level deduplication for effects.

For a decision before each model call, see [step controls and context limits](./step-control.md). These include the Rust generation router and shared UTF-8 history cases.

## Operational limits

| Resource | Limit |
|---|---|
| Catalog | 128 entries per turn |
| Names | Two lowercase segments of up to 31 characters each, separated by a period |
| Search | 96 UTF-16 code units, matches qualified name or description |
| Operation budget | Default 12, configurable up to 64 per turn |
| Model step budget | Default 8, configurable up to 64 on adapters supporting bounded steps |
| Arguments | 8 KiB JSON including the call envelope |
| Observation | 16 KiB JSON before provider framing |

Observers receive no prompt, input, result or caller identity. Use the provider's separate trace settings to control its own telemetry. The tool allowance does not cover directly selected skill or memory operations. Those use the provider's own policy gate and must have their own grants.

[Requirements](./spec.md) · [Acceptance tasks](./tasks.md)

Call `catalog_search` with a keyword like `lookup` or the qualified name of a reviewed tool. If the query starts with the separate word `catalog_search` or `catalog_call`, the tool returns `catalog_command`. The command does not search for you again or reveal any tool. Resubmit only the relevant keywords within the remaining operation budget.

## Keep a session inventory

When resolving a remote registry is expensive, [cache the read-only input](./selection.md) to selection in private storage. Both native hosts can reopen the same inventory and still require live grants before discovery and execution.

To mount the same reviewed package under more than one namespace, use [tool extensions](./mounts.md). Each instance receives an independent state prefix and membership check. The host policy remains responsible for authorization of the exact call.
