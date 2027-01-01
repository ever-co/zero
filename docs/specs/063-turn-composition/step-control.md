# Choosing what reaches each model call

A private application can choose an inference route once per turn or review the next step before each call. The routing decision comes from an authenticated host. Keep model identifiers, credentials, prices and policy functions out of user input. A caller may request a different model through an application control, subject to the same host checks.

## TypeScript

Set `composition.select` to resolve the turn's approved resources after any required approval. An explicit `model` pins the base route for that turn. With no pin, the adapter's configured failover chain applies. Opt in to `planStep` only with an inference provider that advertises `modelSteps: true`. The native host refuses the turn before sending private input to an unsupported provider.

```ts
const composition: NativeComposition = {
  maxSteps: 6,
  maxOperations: 8,
  select: ctx => resources.forActor(ctx.scope),
  authorize: (ctx, grant) => access.check(ctx.scope, grant),
  async planStep(ctx, step) {
    const current = await access.current(ctx.scope, ctx.signal)
    const crowded = step.contextBytes > 24_000
    return {
      model: current.privateModel,
      namespaces: current.canReadMaps ? ["maps"] : [],
      skills: current.canReadMaps ? ["directions"] : [],
      reasoning: step.step === 0 ? "low" : "medium",
      cache: "avoid",
      ...(crowded && { keepToolSteps: 1 }),
    }
  },
}
```

The example assumes `resources` returns the reviewed `maps` namespace and the skill with ID `directions`. Both callbacks belong to the application. An unknown ID or namespace rejects selection. A host can suppress every namespace with an empty list. Skills default to none for step-based selection. Only approved names and descriptions appear in the model's view. The metadata is replaced on the next step. A separate gate still controls access to the full skill and every tool effect.

The step number starts at zero and increases across new attempts and repairs. `contextBytes` measures the current serialized messages before the edit. It excludes tool schemas and provider overhead. `toolSteps` counts previous assistant groups in this request. A step model override lasts for that call. A smaller `maxTokens` is allowed. A value above the host ceiling fails before inference. Reasoning effort and cache preferences are hints. The optional AI SDK provider takes a host-owned `cacheOptions` mapper for deployment-specific hints. A deployment that requires a particular retention policy must enforce it independently. Do not send sensitive content to a provider on the strength of a cache hint.

The selector runs before ordinary model calls. The adapter disables its SDK retry loop for this mode. The normal host budget counts new decisions and tool operations separately. Authorization and selection failures end the request. An observer can see the outcome of selection without receiving tool arguments or a prompt.

## Rust

A Rust host can register a roster of approved `AgentProvider` implementations with `RoutedAgent::new`. Bind the selector to trusted application state. It sees message length in bytes, history length, file count and whether this generation is a continuation. A missing provider or failed selector stops the turn. No implicit fallback sends input to another model. The adapter forwards previews from the selected provider. It advertises attachment support and token enforcement only when every selectable provider supports the corresponding operation.

```rust
use ever_zero_agent::{AgentProvider, RoutedAgent, Runtime};

let choices: Vec<(String, Box<dyn AgentProvider>)> = vec![
    ("general".into(), general),
    ("followup".into(), followup),
];
let router = RoutedAgent::new(choices, |step| {
    Ok(if step.history_turns == 0 { "general" } else { "followup" }.to_owned())
})?;
let runtime = Runtime::new(router, store).with_history_bytes(16_384)?;
```

The native Rust contract routes a generation. Providers with an internal multi-step tool loop must enforce their own step controls. A host can use the separate [task dispatcher](../060-agent-delegation/board.md) for private bounded work.

For [per-model context limits](../075-model-context/guide.md), budget whole prior exchanges before generation. A separate SDK check measures the tool and output schemas on each selected model.

## Control what remains in view

Use TypeScript `limits.maxHistoryBytes` or Rust `with_history_bytes` to limit the prior exchanges visible to the model. Start with the newest complete exchange. Stop when the next one would exceed the UTF-8 byte limit. Count the escaped JSON data array including separators. No partial exchange can appear. This limit excludes the current input and its attachments. It leaves the stored transcript and idempotency receipts intact. The [shared cases](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/063-turn-composition/history-v1.json) cover Unicode, escaped punctuation and control characters.

Within a TypeScript tool loop, `keepToolSteps` retains whole assistant messages and their tool results. The initial request stays in view. Trimming a group clears catalog discovery. Removing a namespace also invalidates discovery for that namespace. If a namespace returns, search again before invoking it. A tool whose authorization is still pending when the step changes cannot start. A previously completed external effect still needs its own idempotency policy.

[Optional summaries](./recap.md) · [Host guide](./guide.md) · [Requirements](./spec.md) · [Acceptance tasks](./tasks.md)
