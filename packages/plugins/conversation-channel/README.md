# @ever-zero/plugin-conversation-channel

Receive verified text from a signed webhook or an optional Chat SDK installation. Select a native or service conversation independently of the messaging adapter. No listener or SDK starts on import.

## Bind one installation

```ts
import { createChannelDelivery, createSignedChannel } from "@ever-zero/plugin-conversation-channel"
import { createSqliteActionLedger } from "@ever-zero/runtime"

const ledger = await createSqliteActionLedger({ filename: privateReceiptFile })
const installation = { channel: "local", audience: "desk" }
const delivery = createChannelDelivery({
  ...installation, application: "library", ledger,
  authorize: directory.currentGrant,
  conversation: sessions.resolveAuthorized,
  project: policy.approvedPlainText,
})

const receive = createSignedChannel({
  ...installation, delivery, url: "https://desk.example.com/events",
  verification: { secretName: "WEBHOOK_KEY", secrets: namedSecret },
  post: messaging.replyToExactThread,
})
```

The example assumes host functions already bound to their dependencies. `currentGrant` checks installation, room, thread, sender, revocation and membership. Return `undefined` on refusal. A grant carries a tenant, principal, versioned session binding and either `reply` or `listen`. Resolve a conversation only for the entire verified address and grant. Rotate the binding when either the provider or authorized conversation changes. A public room must never reuse a private direct-message session.

The publication callback receives untrusted answer text. Suppress unsafe replies by returning `undefined`. Enforce the destination's length, link, markup and mention rules. The projection is a pure check and must not send anything. Only the transport publishes. Grant checks are repeated before publication.

## Optional platform callbacks

```ts
import { createChatHandler } from "@ever-zero/plugin-conversation-channel/chat"

const handler = createChatHandler({
  adapter, audience: installation.audience, delivery, observe: counters.delivery,
})
bot.onNewMention(handler)
bot.onDirectMessage(handler)
bot.onSubscribedMessage(handler)
```

Use a dedicated authenticated adapter per installation, set the delivery's channel to `adapter.name` and mount the SDK's verified webhook. Confirm the platform workspace or installation matches the configured audience. Reject mismatches before dispatch. Never instantiate handlers from user-supplied message objects. The adapter verifies its own wire protocol. The application controls subscription and platform visibility. Use a shared state adapter when running several workers. There is no automatic subscription or forwarding to a different room.

The optional [private document path](../../../docs/specs/066-conversation-channels/documents.md) requires both a verified adapter and `authorizeDocuments`. A reply grant alone is insufficient. The signed JSON endpoint accepts text only.

The [operator guide](../../../docs/specs/066-conversation-channels/guide.md) covers the signed request format, retention, recovery and local checks.

## Private controls

Use `privateCard` with a current pending prompt and a host-owned private binding. After verifying the sender, use `privateAnswer` with a fresh inspection and the same binding to obtain a candidate for `conversation.respond`. Only a host with explicit approval permission should offer this action. See [admission and routes](../../../docs/specs/066-conversation-channels/cards.md) and the [session test](test/cards.test.ts). Neither helper posts or receives network messages.
