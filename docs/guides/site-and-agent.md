---
title: "A public site with a private agent"
description: "Build and test public pages, private conversations and background updates in TypeScript and Rust."
---

# A public site with a private agent

A reader can open a public page, change the response format and ask a private question about the same content. Publish the page once. Keep the question, its answer and the reader's identity on the authenticated path.

## Try it locally

Both examples work without a hosted model. Run the commands from the repository root.

### TypeScript trail guide

Use Node 26.15.1 or later and pnpm 9.15.0.

```sh
pnpm --filter '@ever-zero-example/portable-app...' install --frozen-lockfile
pnpm --filter '@ever-zero-example/portable-app^...' build
pnpm --filter @ever-zero-example/portable-app start
```

Open [the local guide](http://127.0.0.1:4173/), choose **Ask the guide**, and start as a guest. Ask which walk is shorter. Follow up with a question about the ridge. A separate browser profile gets its own private conversation. Signing out ends the guest session.

The [trail guide](../specs/058-portable-web/application.md) uses local fictional data, a deterministic answer provider and in-memory state. The HTTP test checks duplicate submissions, changes under the same request key, invalid origins, guest isolation and logout. Run the export and test independently of the server.

```sh
pnpm --filter @ever-zero-example/portable-app export
pnpm --filter @ever-zero-example/portable-app test
```

### Rust reading desk

Use stable Rust with edition 2024 support. The standalone host links the web and agent crates. Its answer provider selects sentences from the public article. Run the tests to exercise two private reader identities with temporary credentials.

```sh
cargo test --locked --manifest-path rust/examples/site-agent/Cargo.toml
cargo run --locked --manifest-path rust/examples/site-agent/Cargo.toml -- export
cargo run --locked --manifest-path rust/examples/site-agent/Cargo.toml
```

Open [the local library](http://127.0.0.1:8081/). The public article works immediately. Private readers are disabled until configured. The README in `rust/examples/site-agent/` shows the authenticated request sequence. Keep those credentials local and temporary.

The [reading desk](../specs/062-rust-agent/site.md) uses memory. To check a restart with persisted conversations, run the [Rust agent suite](../specs/062-rust-agent/usage.md) with its SQLite feature. This build requires a C compiler.

```sh
cargo test --locked --manifest-path rust/agent/Cargo.toml --all-features
```

The [shared reading desk scenario](../specs/059-agent-operations/reading-desk.md) runs the same library visits against the Rust listener and two TypeScript runtime configurations. It checks private answers and stable public exports across all three runs.

## Choose a host

| Work | TypeScript | Rust |
|---|---|---|
| Public documents and export | Document application, HTML kit and plugin-provided projections | HTTP application with a bounded 14-component plan subset |
| Private actions | Typed body validation, replay, invalidation and optional durable action ledger | Shared request admission with host-owned body validation and effects |
| Conversations | Native agent, optional service adapters, tool discovery, attachments and continuations where supported | In-process text provider with typed messages, scoped stores and receipts |
| Recovery | Memory or SQLite for native sessions, provider-owned retention for service sessions | Memory or optional SQLite for native sessions |
| Delivery | Host-driven scheduler, queue and durable execution adapters | Host supplies its worker integration |

The languages use shared fixtures for routing, response privacy, rendered bytes, action admission, stream sequencing and conversation behavior. Their storage formats are independent. Changing a host or provider requires an explicit migration or a fresh session binding. Keep a session on its original provider until outstanding effects and approvals are reconciled.

For a public file server, [export and stage static documents](../specs/058-portable-web/static-files.md). Both hosts can produce the same file tree. Keep the private action service on an authenticated origin.

## Build the request path

1. **Declare the page.** Register a public route and its layouts in the [document application](../specs/058-portable-web/documents.md). Resolve the page from reviewed content. Test HTML, JSON and Markdown. Export only public paths.
2. **Resolve the reader.** Use server-side authentication before loading a private document. Return private responses with caching disabled. Never recover the reader from model input.
3. **Bind the question.** A [conversation action](../specs/059-agent-operations/application.md) verifies origin, CSRF, actor and message before passing text to an authorized session. The application stores the receipt privately. A duplicate request must still be authorized.
4. **Select resources.** Let the host choose [tools, skills and memory](../specs/063-turn-composition/guide.md) for the turn. Grant [a reviewed API operation](../specs/065-api-connections/guide.md) or [a scoped recall index](../specs/064-scoped-recall/spec.md) separately. Keep every search result and answer untrusted.
5. **Resume safely.** Use [session inspection](../specs/059-agent-operations/conversation-input.md) for the reader's current view and [receipt recovery](../specs/059-agent-operations/recovery.md) for one committed answer. An interrupted mutation may require [reconciliation](../specs/059-agent-operations/durable-ledger.md).
6. **Refresh public data.** The [scheduled queue example](../specs/061-portable-queues/spec.md) hands off one page update, restarts workers and commits the publication once. It uses a dedicated local SQLite file. Give every external publishing effect an idempotency key before enabling retries.

## Connect an independent service

The optional [Eve service provider](../integrations/runtime-eve.md) supports attached and supervised projects. The [integration catalog](../specs/057-optional-integrations/guide.md) distinguishes installable modules from setup instructions. Installing a module does not authenticate its user, activate a callback or authorize a tool. Keep provider code, executable dependencies and private journals outside the facts repository.

For the host and adapter boundaries, see the [capability map](../specs/056-portable-agent-runtime/capabilities.md) and [current support by host](../specs/056-portable-agent-runtime/delivery.md).
