# Private channel documents

## FR-007. Opt-in text delivery

A trusted transport can offer a message with a caption and up to eight private text documents. The plain signed JSON endpoint continues to accept text only. Never accept a download URL, bearer credential or active reader from a browser or a message body. Each provider document must have a stable reference to an immutable version, a file name, an exact positive byte count, a supported media type and a host-owned loader.

Deny attachment access by default. Require both a transport selection and a fresh host decision for the verified installation, room, thread, sender, principal, session binding and exact documents. A silent listener must neither open a conversation nor read any bytes. Check that the selected conversation can accept every media type before reading anything. Never drop attachments and send just the caption.

## FR-008. Recovery and retention

Validate the whole manifest and its 64 KiB aggregate limit before loading. Include the ordered reference and metadata in the delivery fingerprint. Preserve the existing fingerprint and operation key for text-only deliveries. A changed document on an existing event conflicts. A declared edit requires its own revision. Perform downloads only inside the winning delivery claim. Recheck access before each read, after the last read and before publication.

Copy admitted byte arrays and validate their actual size and UTF-8 contents. Reject duplicate or unsafe names and unsupported media. Deliver the entire selection through the existing conversation file capability. File contents, transport errors and private locators must stay out of channel receipts and observer notifications. A timeout is indeterminate. An automatic retry must never post twice. Retention and deletion of files inside the conversation remain subject to the selected host's own rules.

## Use from a verified platform callback

With the optional Telegram adapter, pass `documents: "telegram"` to `createChatHandler` on a dedicated installation. The adapter supplies the file identity and an authenticated reader. Captions are required. Photos, audio, mixed batches and documents without a declared size or stable identity are refused. The SDK's reader buffers a response and may continue after the deadline. Enable it only for a trusted transport that enforces download bounds. For other transports use a host-owned `ChannelDocument.read(signal)` that stops at the declared length and honours cancellation.

```ts
const delivery = createChannelDelivery({
  ...installation,
  async authorizeDocuments(address, grant, files) {
    return policy.mayImport(address, grant, files)
  },
})
const handle = createChatHandler({ adapter, audience, delivery, documents: "telegram" })
bot.onDirectMessage(handle)
```

The host supplies the authenticated installation, its policy, scoped ledger and conversation resolver. The policy sees detached metadata only. It must check current permission for the entire selection on each call. If no file policy is supplied, a reply grant alone cannot import a document. The destination must expose `attachments` and advertise the exact media types. Accepted UTF-8 types are plain text, CSV, Markdown and JSON. Media type validation does not parse the document or establish the truth of its contents.

In Rust, call `channel_documents::validate` before claiming the event. Include the ordered manifest in the claim fingerprint. Inside the winning claim, call `channel_documents::with_documents`. Its three closures check the complete selection, load one document under an absolute deadline and submit the validated batch with `Runtime::send_files`. The host owns authentication, the claim, provider admission and the final permission check before posting. Silent listeners skip this path. The [shared cases](./documents-v1.json) apply to both hosts.

A failure before submission returns `invalid`, `denied` or `indeterminate`. A permission change after submission can suppress publication but cannot retract data already accepted by the conversation. Reconcile an uncertain outcome with the operator before starting another operation.

[Acceptance tasks](./tasks.md)
