# Chat completions

Run text generation through a host-selected model. The same application can use the [AI Gateway provider](https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions/chat-completions), a [compatible local server](https://docs.ollama.com/api/openai-compatibility) or another implementation of [chat completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/). Choose a complete reply or opt into [live chat completions](./chat-stream.md). Interactive approval and receipt recovery remain in the native hosts.

## Structured replies

Use `ChatCompletions::structured_json(prompt, name, schema)` for a single host-defined JSON object. The receiver must support a strict JSON schema. The serialized schema counts against the configured window. The adapter sends no conversation history or tool catalog and exposes no partial result. It checks stop, refusal, response size, reported usage and object decoding. The host must deserialize and validate the shape and permissions independently before using the data. [Page planning](../058-portable-web/grounded-pages.md) demonstrates both checks.

## Requirements

- **FR-011.** The server binds the endpoint, model name, transport, optional trusted instructions and output allowance. Keep transport, credentials, request headers and endpoint selection out of the model's control. Use one explicit model per route. Never retry a failed operation on a different deployment implicitly. Require a bounded response, absolute deadline, authorized destinations, no redirects and private handling of inputs.
- **FR-012.** Preserve chronological user and assistant messages. Present a recap, approved answer and text files as untrusted data. Do not copy application identity, session IDs, receipts or grants into the request. Serialize only the necessary fields. Count the actual messages and active tool definitions locally before every dispatch when a window is configured. Refuse overflow before transport.
- **FR-013.** Use one supported output field per deployment. Request the smaller of the remaining allowance and any approved ceiling. Require a trusted provider limit before accepting a budget approval. Debit reported completion tokens across the whole tool loop. Require valid usage before executing a tool or accepting a budgeted answer. Never claim that a post-response check prevents a provider overcharge.
- **FR-014.** Accept exactly one complete text answer or one recognized catalog operation. Retain the original provider call ID alongside its result while the step is visible. Reject multiple choices, ambiguous decisions, unknown functions, missing or duplicate call IDs, partial responses, refusals and malformed arguments. Recheck live grants in the [catalog](../063-turn-composition/catalog.md). Never expose a raw transport failure as an answer.
- **FR-015.** Use the [same synthetic exchange](./chat-v1.json) with both language bindings. Inspect actual outbound model requests and recover the resulting receipt without new model work. Keep concrete network clients optional and separate from the storage runtime.

## Bind the endpoint

Run `0 integrations plan host/model/chat-completions --host rust` to see the crate and feature. Choose an approved destination at boot and keep its identity immutable for each call. Configure an explicit base URL in TypeScript. The following bindings assume a server has already authorized the selected deployment. Use a separate binding for each model and trust boundary.

```ts
import { resolveOpenAICompatibleGateway } from "@ever-zero/provider-ai-sdk"

const gateway = resolveOpenAICompatibleGateway(config, {
  protocol: "openai-compatible",
  baseURL: approvedBaseURL,
  apiKey: await modelKey.resolve(),
})
```

Pass the gateway through the inference adapter's `gatewayFactory`. An explicit compatible base URL normally includes the version prefix. Supply the actual model ID expected by that deployment. Select a model supporting the output schema and tool operations used by the application. The native TypeScript runtime checks the returned plan before exposing text. See [model windows](../075-model-context/guide.md) for admission at the receiving model and [catalog selection](../063-turn-composition/guide.md) for live grants.

The optional Rust `chat` feature includes the bounded tool loop. It adds no HTTP or TLS library. The `send` closure accepts a borrowed `chat::Request` and returns response bytes or `GenerationFailed`.

```rust
use ever_zero_agent::{Runtime, TokenWindow, chat::ChatCompletions};

let model = ChatCompletions::new("desk-small", 512, send)?
    .instructions("Use permitted sources only.")?
    .with_window(TokenWindow::new(8192, 512, 96)?, count_request);
let host = Runtime::new(model, store).with_catalog(binding)?;
```

Here `desk-small` is a fixture ID. Replace it with the approved model. Supply the [catalog binding](../063-turn-composition/catalog.md) for tool use or omit `with_catalog` for direct text answers. Supply a trusted local `count_request` function that measures a serialized body for this deployment. The final window guard sees the schemas and tool responses on every step. An outer `WindowedAgent` can first reduce retained history. A failed measurement or oversized final input stops the turn. No implicit route change occurs.

Bind `send` to a trusted client that performs an authenticated POST to the selected chat completions endpoint. Reject redirects, non-200 responses and unexpected media types. Enforce `deadline` during connection and reads, stop at `max_response_bytes` after decompression, and disable caching and automatic retries. Keep headers, diagnostics and the body private. A timeout does not establish that the provider cancelled work. The default constructor receives a complete reply. Select the [streaming binding](./chat-stream.md) for live previews.

## Output and tool limits

The default Rust output field is `max_completion_tokens`. Select `OutputField::MaxTokens` only for an endpoint that accepts the older spelling. The adapter sends one field. It refuses to participate in budget approvals until the application calls `verified_limits()` after independent provider validation. The adapter reduces the remaining turn allowance by reported completion usage on each tool step. A missing count, an overrun or an exhausted allowance blocks a requested operation. A terminal plain answer outside a budget or tool loop does not require accounting.

The shared fixture starts with 64 tokens and reports six for discovery and eight for invocation. The third Rust request reserves the remaining 50. The TypeScript adapter applies its configured per-call limit. Neither path establishes a price or a provider billing guarantee. Verify token accounting, charge attribution and cancellation separately in each selected deployment.

Only one tool call per reply is supported. A tool request on the final model step cannot start another effect. Names and validated inputs still need authorization. Hosted models that require parallel calls, special reasoning fields or provider-specific continuations need their own adapter.
