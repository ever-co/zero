# Capability delivery and release gates

Choose the host first. Use a static publisher when the answer comes entirely from approved public content. Add an application host for private pages and actions. Bind a conversation provider only for routes that need one. Choose a worker, memory store, model and sandbox independently.

## What an application can rely on

| Operation | TypeScript | Rust | Evidence |
|---|---|---|---|
| Route, render, negotiate, export | Document application and HTML kit | Document application and 12-component plan subset | [Web contract](../058-portable-web/spec.md) and shared response fixtures |
| Host a public site with private questions | Native sessions or a bound service session | Local conversation runtime with replaceable text generation | [Library scenario](../059-agent-operations/reading-desk.md) and [browser example](../058-portable-web/application.md) |
| Stage a public site | File table, directory staging and optional Build Output adapter | Native file table that either publisher can stage | [Static publishing](../058-portable-web/static-files.md) and byte comparison in CI |
| Retry a text turn and recover an answer | Native memory or SQLite, plus service receipt lookup | Memory or optional SQLite | [Shared session vectors](../062-rust-agent/spec.md) and [recovery](../059-agent-operations/recovery.md) |
| Submit an application action | Admission, body validation, replay, optional durable ledger and invalidation | Admission, optional shared SQLite receipts and host-owned parsing | [Action contract](../058-portable-web/actions.md) and [shared worker recovery](../059-agent-operations/portable-receipts.md) |
| Pause and resume | Native questions and approvals, host verification of prerequisites, service interaction answers | [Versioned policy, typed answers and scoped withdrawal](../062-rust-agent/continuations.md) | [Conversation controls](../059-agent-operations/conversation-input.md) |
| Process live output | Native and service progress, structured delivery guard | Stored previews and a stream policy for host transports | [Progress](../059-agent-operations/progress.md) and [turn stream](../058-portable-web/turn-stream.md) |
| Connect tools and data | Per-turn resources, step selection, scoped recall, granted MCP tools and selected API reads | Generation routing and bounded history. Tools require provider integration. | [Composition](../063-turn-composition/guide.md), [recall](../064-scoped-recall/spec.md), [connections](../065-api-connections/guide.md) |
| Dispatch and coordinate | Leased schedules, queues, workflows and child dispatch | Private dispatch and an optional [shared task journal](../060-agent-delegation/board.md) | [Delegation](../060-agent-delegation/spec.md) and [job delivery](../061-portable-queues/spec.md) |
| Operate and observe | Redacted spans, scoped receipt inspection and a session format upgrade drill | Session inspection and scoped stores | [Operational checks](../059-agent-operations/telemetry.md) |

Use the [integration directory](../057-optional-integrations/guide.md) to choose individual modules. A listed item can have one of several setup paths. A provider project may expose more functionality than the host contract. Keep those calls in the provider project and publish only capabilities that the selected deployment can exercise.

## Delivery checklist in priority order

### 1. Continue safely after an interruption

- [x] **C01. Reconnect during a turn.** [Private progress reads](../059-agent-operations/progress.md) replace the previous display on a new authorized handle. The loopback service exercises a real disconnect. Rust and TypeScript cover reopened SQLite stores. Reconciliation of abandoned work remains a separate operation.
- [x] **C02. Discover and answer pending input after restart.** Restore bounded [prompt descriptions](../059-agent-operations/conversation-input.md) through a new service handle or a reopened native store. The host still verifies account and budget prerequisites. A foreign caller loses access to both inspection and response.
- [x] **C03. Preserve intent during concurrent work.** Advertise [queue, steer, detach, interrupt and withdrawal](../059-agent-operations/concurrency.md) separately. The service supports explicit steering. Native TypeScript rejects steering and can withdraw a named prompt. Rust fences late writers and supports prompt withdrawal.
- [x] **C04. Offer Rust continuations and action receipts.** Native hosts share [input decisions](../062-rust-agent/continuations.md) and [attachment limits](../062-rust-agent/attachments.md). [Action receipts](../059-agent-operations/portable-receipts.md) support cross-language replay and a recovery drill with an interrupted worker. Keep provider storage, runtime language and deployment choice independent.
- [x] **C05. Operate sessions across releases.** The [local restore tests](../059-agent-operations/maintenance.md) cover callback drain, receipt reconciliation, session expiry, a restored approval and cross-tenant access denial. Each deployment still needs its own exercise across all writers and stores.

### 2. Finish tool and channel delivery

- [ ] **D01. Prove each enabled channel.** [Private channel delivery](../066-conversation-channels/guide.md) covers a signed webhook and local Slack and Telegram callbacks through installed adapters. Verify live installations and bind each callback to its audience. Test signatures, duplicate delivery, room and thread membership, temporary uploads, reactions, proactive replies, edit handling and account revocation. Test voice and meeting inputs with consent and retention rules. Confirm that read-only listeners can remain silent.
- [ ] **D02. Route background work.** Rust and TypeScript workers share a [private journal](../060-agent-delegation/board.md) that persists grants, budgets, cancellation, progress and terminal notices across workers. A local queue handles a lost acknowledgement with one visible delivery. Verify authenticated board assignment and a managed queue with a retry after publication in an isolated deployment.
- [x] **D03. Fork or hand off a conversation.** [Reviewed handoff](../059-agent-operations/transfer.md) works with new and existing sessions. Both languages check separate permissions and exchange private receipts. The service example accepts a native excerpt. Each chat adapter still needs its own audience and publication checks.
- [x] **D04. Bind protocols.** [Protocol bindings](../068-agent-protocols/guide.md) cover a text-only ACP v1 editor, private A2A 1.0 tasks, MCP tool and skill publication, and optional UCP discovery for an existing Common Ask service. The loopback service and local client tests use isolated identities. Hosted account verification and any checkout, payment or signing functions require separate grants.
- [ ] **D05. Extend connected APIs.** Add scoped writes with operation-specific confirmation, subscriptions and authenticated callbacks. Test OAuth refresh, reconnect, revocation and each supported credential source. Never replay a write based solely on a client timeout.
- [ ] **D06. Standardize isolated tools.** Exercise shell, file read, write, edit, glob, search, web retrieval, browser, desktop, code execution and Git publishing with declared resource ceilings. Test snapshots, shutdown, blocked egress and cancellation on each backend. Require a reviewed diff for changes to deployed code or skills.

### 3. Complete the application and operator experience

- [ ] **A01. Compose interactive applications.** [Site pages](../058-portable-web/site.md) cover metadata, redirects, error and missing pages on both hosts. Complete accessible forms, private uploads, navigation and progressive streaming. Run browser checks with and without scripts. Keep a working HTML response for public pages.
- [ ] **A02. Revalidate across replicas.** Attach deployment cache and invalidation adapters to tenant-safe tags. Verify static assets, images, fonts, redirects, preview access and an interrupted regeneration on two targets. Check private requests against the actual edge cache.
- [x] **A03. Publish client bindings.** The [browser conversation client](../067-conversation-clients/guide.md) shares one transport across plain JavaScript, React, Vue, Svelte and Solid. Local checks cover mounting, interruption, recovery, framework subscriptions and [Rust control routes](../067-conversation-clients/guide.md#mount-rust-actions). Five independently compiled browser applications submit a question, display untrusted text and recover after reload in Chromium. Each imports only its own binding. Hosted identity and deployment routing require separate verification.
- [ ] **A04. Select context and models per step.** [Step controls](../063-turn-composition/step-control.md) cover approved skill metadata, namespace changes, model routing, context trimming, reasoning and cache preferences. Test support for each deployed model and verify retention controls. Automatic summaries, skill publication and optional provider-specific harness changes still require explicit support.
- [ ] **A05. Measure actual service outcomes.** Exercise trace export and expiry, remote debugging, cost reconciliation and regression suites on a hosted worker. Compare deterministic and live evaluation cases. Keep account identifiers, model input and credentials out of operator-visible telemetry.
- [ ] **A06. Operate deployment features independently.** Verify managed identity, delegated accounts, configuration, flags, analytics, tracing and cache control in isolated environments. Each needs a documented failure mode and local or alternate-provider path. No application may require every service to be configured.

[Delivery order](./plan.md) · [Capability boundaries](./capabilities.md) · [Provider setup](../../integrations/runtime-eve.md)
