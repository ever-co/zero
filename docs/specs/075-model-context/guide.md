# Fit a conversation to a model

Choose a counter for each receiving model at host boot. Reserve room for the reply and any protocol cost the counter cannot see. For example, a 4,096-token window with a 512-token answer and 128 tokens of overhead allows 3,456 measured input tokens. A smaller requested answer still leaves the full reservation in place.

A counter runs synchronously on private data. Use a local function and keep that data out of logs, traces and diagnostics. Do not fetch a tokenizer on the request path. Missing encodings and invalid counts stop the call. A counter has no authority to edit the request or invoke tools.

## TypeScript

The native conversation can use any compatible `TokenWindow<ContextInput>`. To install the optional text counters alongside the runtime, run `pnpm add gpt-tokenizer` in the host project. Loading the tokenizer entry selects one vocabulary and keeps its merge cache disabled. Ordinary requests have no tokenizer dependency.

```ts
import { makeNativeRuntime } from "@ever-zero/runtime-native";
import { loadTextCounter } from "@ever-zero/runtime-native/tokenizer";
import { AiSdkAgent, type ModelWindow } from "@ever-zero/provider-ai-sdk";

const count = await loadTextCounter("o200k_base");
const profile = { capacityTokens: 4096, outputTokens: 512, overheadTokens: 128 };

// Keep this map in trusted host configuration. Select an appropriate encoder per route.
const modelWindow: ModelWindow = id =>
  id === selectedModel ? { ...profile, count } : undefined;
const agent = new AiSdkAgent({ ...agentOptions, modelWindow });

const runtime = makeNativeRuntime(agent, {
  store,
  scope: () => authenticatedRequest.getStore()!.caller,
  contextWindow: {
    ...profile,
    count: input => count([input.instructions, input.prompt].filter(Boolean).join("\n")),
  },
});
```

The example assumes the host supplies `agentOptions`, `selectedModel`, the store and the authenticated scope. The numbers are illustrative. Verify the actual model and provider framing before deployment.

**At conversation admission** the native host first applies its retained-exchange limit, UTF-8 byte limit and optional [summary](../063-turn-composition/recap.md). It then measures a complete candidate. The prompt already includes the current question, any file evidence, approved answer, recap and exact history. The counter can also inspect the base model ID, host instruction text and available tool names. Do not count the same exchange twice. Budget remaining space for skills, memory and tool schemas. Limit measured history to at most 64 exchanges. The ordinary default is eight.

If the candidate is too large, the host drops the optional recap and measures again. Then it removes one complete exchange at a time, oldest first. It never removes the current question. Each changed candidate is counted in full because token boundaries can change when text is joined. When the current request alone is too large, the turn fails before inference. A failed or completed receipt stays replayable under the normal retention rules.

**At the receiving model** the optional SDK adapter checks the assembled request again. Set `modelWindow` on the agent to cover direct rendering, streams, fallback models, [step selection](../063-turn-composition/step-control.md) and validation repairs. The counter receives a JSON representation of prompt messages, tool definitions, tool selection and output format. Transport headers, credentials and provider metadata on message envelopes stay out of this representation. Identically named fields inside user arguments remain data. A local refusal stops failover. A configured global model name with no explicit model object cannot enter this guarded path.

The final check enforces the lower output cap. If extra tools or a smaller step model leave insufficient space, it refuses the request. Select a smaller tool history with `keepToolSteps` before the call. A guard cannot undo an effect that completed on a previous step. For a routing pool use the most restrictive approved native window or create separate native bindings. The provider check uses the actual selected route. The native session policy alone does not govern the independent request facet.

## Rust

Wrap each provider before placing it in a `RoutedAgent` roster. The selected provider measures its own input. Other providers never receive that history for counting. The optional `tokenizer` feature supplies `TextEncoding`. The basic wrapper accepts an injected counter without the feature.

```rust
use ever_zero_agent::{ContextInput, Runtime, TextEncoding, TokenWindow, WindowedAgent};

let window = TokenWindow::new(4096, 512, 128)?;
let provider = build_model_with_output_cap(window.output_tokens());
let measured = WindowedAgent::new(provider, window, |view: &ContextInput<'_>| {
    let payload = render_model_input(view);
    TextEncoding::O200kBase.count(&payload)
});
let runtime = Runtime::new(measured, store);
```

Here `render_model_input` is the application's serializer for that provider. Include fixed instructions, `view.recap`, all pairs in `view.history`, `view.message`, `view.files` and any `view.continuation`. Count schema and tool cost in the payload or reserve space for it separately. The wrapper receives private text without receipts. It forwards the selected suffix, original continuation, progress callback and cooperative cancellation check. The provider must enforce its own output cap, including any tighter approved continuation limit, and apply the same check to internal tool loops.

## Local verification and deployment

The [selection cases](./cases-v1.json) use a deterministic cost per exchange to check boundaries in both languages. The [text cases](./text-v1.json) record literal input followed by the expected o200k_base and cl100k_base counts. Both local bindings treat special markers as ordinary text and reject inputs above 256 KiB. No normalization is applied. Use a counter approved for the exact vocabulary if these encodings do not match the model.

The optional [Eve service provider](https://eve.dev/docs/concepts/default-harness) manages model routing and compaction inside its own deployment. Configure the service separately. A client cannot enforce the contents of an opaque remote prompt.

Local counts describe the selected representation. Actual billed input can include additional message framing, cached prefixes, reasoning and media. On an isolated deployment compare provider-reported input and output to a consented test corpus for every approved model. Test the smallest route, a large schema, multilingual input and an output near the limit. Record counts and outcomes only. Increase the protocol allowance for any discrepancy before enabling user traffic.

[Acceptance tasks](./tasks.md) · [Native corrections](../074-turn-steering/guide.md) · [Context and routing](../063-turn-composition/guide.md)
