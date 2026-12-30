# Live chat completions

Use an optional [event stream](https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events/) for the same [model binding](./chat.md). The settings below select a single-choice, serial tool protocol. Existing complete requests and other stream protocols keep their current behavior. A provider with a different end marker, multiple parallel calls or its own reasoning protocol needs a separate binding.

## Delivery contract

- **FR-016.** Ask for a stream and usage. Parse [event stream framing](https://html.spec.whatwg.org/multipage/server-sent-events.html) across arbitrary byte boundaries. Accept a leading UTF-8 BOM, comments, CR, LF and CRLF, and join data lines in a message. Require valid UTF-8 and cap the decoded HTTP body at 262,144 bytes per step, including comments. Reject a partial event or any data after the end marker. Keep credentials, raw frames and transport diagnostics private.
- **FR-017.** Read one assistant choice at index zero. Accumulate content as replacement [progress snapshots](../059-agent-operations/progress.md). TypeScript projects text from partial structured plans. Rust accepts plain text. Both keep the final reply separate from drafts. Hidden reasoning, metadata, tool arguments and usage are never progress text. Stop on lost ownership or rejection of a write. Recover by receipt without opening a second model stream.
- **FR-018.** Require a matching finish reason, exactly one `[DONE]` event and successful transport completion. Handle usage on the finishing choice or a separate usage-only event. Fail closed on refusal, conflicting decisions, malformed fragments, overflow, interrupted transport and unsupported finish reasons. A syntactically complete answer or tool input alone cannot settle a step.
- **FR-019.** Keep tool fragments private until completion. Accept a single function with a stable ID, name and object input per step. Apply the existing local schema, grant and budget checks before invocation. Keep the final request text-only when the catalog step limit is reached. A late read failure must suppress a pending tool. A later model failure cannot undo an operation from an earlier completed step.

## Bindings

On a TypeScript server, select `strictChatStream: true` in `resolveOpenAICompatibleGateway` with an explicit approved base URL. Set `streamReplies: true` on the native session runtime. The transport checks the media type and framing before forwarding data to the installed SDK. Model routing and structured validation stay with the SDK adapter. The ordinary gateway path remains available to endpoints with different protocols.

In Rust, enable the optional `chat` feature. Use `ChatCompletions::streaming(model, allowance, send)` in place of the complete-response constructor. Pass a synchronous function `send(request, feed)` that posts to the fixed destination, verifies HTTP 200 and `text/event-stream`, and calls `feed(bytes)?` for each decoded chunk. Stop on the first failure. Enforce the absolute request deadline during blocking reads and return success only after clean EOF. The adapter also checks the deadline and byte count. Both constructors share context counting, output limits, tool permissions and session storage.

## Acceptance

Use [the shared exchange](./chat-v1.json) with [these stream fragments](./chat-stream-v1.json) in each language. Split UTF-8 characters and tool inputs across reads. Observe an intermediate prefix while the receipt is still running, then verify settlement, replay and terminal preview removal. Repeat with interruptions and invalid decisions. Run against in-process transports without credentials. Verify proxies, timeouts, accounting and cancellation separately for each hosted deployment.
