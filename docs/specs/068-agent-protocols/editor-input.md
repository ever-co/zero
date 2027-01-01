# One-time editor input

**068 FR-007.** A user may need to approve one operation or answer one question without leaving a private editor session. Both features are opt-in. The application must recognize the exact prompt, approve its presentation and independently authorize the answer before applying it. The runtime still validates the answer and enforces any tool grant. Use a host that trusts its client to handle these decisions. Some editors can answer permission requests automatically under local user settings.

## Contract

- Resolve a single pending request belonging to the operation just admitted by this connection. Validate the session's current owner and exact receipt. Keep the interaction ID, choice IDs, provider arguments and private state on the server. No sign-in, account linking, budget or credential prompts.
- For an approval use [single-use permission options](https://agentclientprotocol.com/protocol/tool-calls#requesting-permission). Only an explicit positive selection can resume the operation. Offer no persistent grant.
- For a question require explicit [form support](https://agentclientprotocol.com/protocol/v1/elicitation) at initialization. Send one required field. Offer either a bounded free-text answer or a fixed set of labelled alternatives with request-local values. Never elicit sensitive information or a URL. Ignore editor metadata. Reject unknown or additional answer fields.
- Recheck the pending interaction and the current policy on receipt. Decline, cancellation, timeout, malformed content and loss of permission cannot cause inference. Stop the original turn if it still owns the request. Preserve a new owner or a different pending request. Never resend an uncertain answer. Limit each prompt to one editor exchange.
- Route responses by a fresh agent request ID within the same transport. Enforce a finite deadline. Discard out-of-order or late replies. Disconnect must release the wait and fence late results. The editor transcript contains submitted text and completed answers only.

## Acceptance

Use a real client and native workers. Verify a selected approval, a refusal, a question with and without choices, absence of form support, unknown values, changed grants, interruption and blocked account flows. Check that the selected label reaches the model and no raw private interaction ID reaches the client.

## Enable one application question

First [attach a private editor](./editor.md#attach-native-workers) to a runtime with a [human input policy](../059-agent-operations/spec.md). Keep a narrow allowlist. Here the host offers a choice between two shelves. The application supplies `canAsk` and `can_ask` to check the current identity and grant at each phase. Check the interaction ID against a trusted operation where the prompt alone would be ambiguous.

```ts
import type { InputGate } from "@ever-zero/plugin-agent-protocols/acp";

const authorizeInput: InputGate = input =>
  input.kind === "question" && input.prompt === "Which shelf?" &&
  input.choices.length === 2 && input.choices[0] === "East" && input.choices[1] === "West" &&
  canAsk(owner, input.sessionId, input.interactionId, input.phase);

const transport = connectNativeEditor(stream, {
  sessions: runtime.sessions, handle, workspace, authorize, authorizeInput,
});
```

Pass a synchronous gate to the Rust editor. It receives the retained request. Return promptly on both `Phase::Display` and `Phase::Submit`.

```rust
use ever_zero_agent::InputKind;

editor.serve_with_input(reader, writer, &|id, phase, item| {
    let InputKind::Question { choices } = &item.request.kind else {
        return false;
    };
    item.request.prompt == "Which shelf?"
        && choices.len() == 2 && choices[0].label == "East" && choices[1].label == "West"
        && can_ask(id, &item.id, phase)
})?;
```

The client must advertise `clientCapabilities.elicitation.form` to receive a question. The form accepts one `answer` field. Choice values are decimal positions starting at zero. An answer of `"1"` selects West. The host resolves the original ID privately and validates the answer. A question with no choices accepts nonblank text through 4,096 UTF-8 bytes. Treat that text as untrusted. Do not collect secrets.

For approvals, allowlist a separate operation with kind `approval` or `InputKind::Approval`. Only `allow_once` with the offered positive option resumes the pending turn. This does not grant filesystem access, permanent consent or a tool execution capability. Keep independent checks on the underlying action.

## Failure and recovery

The editor response has a 60-second limit. A shorter session lifetime or interaction expiry takes precedence. Refusals include unsupported forms, unexpected choices and answers the runtime rejects. A cancelled request discards any later answer. A transport or provider failure can leave the result uncertain. Inspect the original operation before deciding how to recover. Never submit the answer again automatically.

The [local verification command](./editor.md#operate-a-private-connection) also runs the private input cases. The Rust example enables its demonstration policy only with `--input-demo` after the disposable database path.
