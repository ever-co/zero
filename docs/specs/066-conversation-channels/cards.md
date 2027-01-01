# Private answers in a messaging client

## Admission

1. Receive an authenticated interaction from the configured installation. Resolve the real audience, room, thread, sender, current membership and session through trusted host records. Require a separate grant to show questions and accept answers in a private destination.
2. Load an open prompt from the current authorized session. Bind it to a host-selected opaque route scoped to that installation, audience, destination, principal, session and authorization version. Rotate this route on any change. Never use a caller-supplied route to choose the session.
3. Display labels and prompt as untrusted plain text. Never put a credential, raw route, session ID, callback URL or challenge in a native control. Let the client collect free text in a private form only. A host may require its own app for sensitive work.
4. On a verified callback, reauthorize, reopen the current prompt and regenerate the action from the trusted route. Refuse mismatches and invalid answers. Submit the exact answer through the host's session controls. The session owns expiry, current status, atomic consumption and any additional approval checks. Recheck access before projecting a result.

## Native contract

TypeScript and Rust accept private approval prompts with Approve and Deny, a closed list of up to 16 choices, or one free-text question. Unknown audiences, public rooms, mixed questions, sign-in and budget requests have no native controls. Handle the latter in the authenticated app. A control contains a label, mode and correlation value. An opaque value identifies the original choice after a change of layout.

Build a SHA-256 digest from the sequence `card-v1`, host route, interaction ID, kind, prompt, then each option ID and label in presentation order. Encode each string as UTF-8 bytes preceded by a four-byte big-endian byte count. Use lowercase hexadecimal followed by a dot and a zero-based decimal index or `text`. This is a correlation check. Authenticate the callback independently and never log the correlation value or answer.

## Service renderer

An optional Slack binding renders private controls in the provider's interaction-card hook. Hand the full provider card to the adapter so direct, ephemeral and custom-keyed thread routes survive presentation changes. The service owns action IDs, free-text dialogs, signed callbacks and session delivery. Keep routing data internal. Never translate service callbacks into native action IDs. Reject unknown or public audiences and leave sign-in and budget controls to the host app.

## Acceptance

- T006. Exchange native controls between hosts. Verify an approval, Unicode labels, free text, changed identity, changed options and unsupported prompts.
- T007. Render controls through the installed service provider. Recover the exact selected option, request ID and return route. Suppress controls for public, unknown, sign-in, budget, submitted and settled cards.
- T008. Exercise signed callbacks on a private installation, including expiry, revocation between delivery and click, and a double click. Keep this gate open until tested against the selected deployment.
