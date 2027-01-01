# Local service round trip

This example runs the optional Eve provider on loopback with the real CLI, session client, local workflow store and an AI SDK test model. The probe and each reader use separate ephemeral bearers. A new random seed is generated in memory on every run. No hosted credentials or deployed services are needed.

After installing workspace dependencies and building the framework, reserve port 43117 and run the following command from the repository root.

```sh
pnpm --filter @ever-zero-example/agent-loopback start
```

A [completion hook](../../docs/specs/059-agent-operations/session-events.md#use-a-service-callback) grants only the synthetic checker one automatic index verification. The second fixture reader can send ordinary messages. The test reopens both sessions and checks their separate turn counts.

The check builds its own service project, opens and resumes a conversation, reads an accepted delivery without resending the message, closes it and requests a separate structured plan. Temporary service output remains in this example's ignored build directories. Run one copy at a time.

The [reading desk scenario](../../docs/specs/059-agent-operations/reading-desk.md) runs 17 requests once with the native runtime and once through the service. Run `cargo test --locked --manifest-path rust/examples/site-agent/Cargo.toml` from the repository root for the Rust implementation. Both hosts check public exports before and after the readers ask private questions.

An authenticated second reader tries both the existing handle and a fresh attachment by ID. The host rejects the handle and the service rejects the attachment. The original owner can still recover the reply. The demo issues test identities locally. A deployed host must authenticate callers before mapping their identity to a session. The local shell is for this controlled fixture and supplies no network isolation. See the [provider guide](../../docs/integrations/runtime-eve.md) and [application action](../../docs/specs/059-agent-operations/application.md).

The conversation sends an inline text note. A fresh handle reads back its file descriptor and checks the committed text, delivery ID and token counts reported by the deterministic model. No hosted account is needed.

Use `pnpm --filter @ever-zero-example/agent-loopback exec tsx src/export.ts` from the repository root to print a public file table. Pass an absolute path to the Rust host's file table as an argument to compare the exported UTF-8 contents instead. See [public site files](../../docs/specs/058-portable-web/static-files.md).

The agent also asks a question through an optional workflow tool. The example restores it on a fresh handle, rejects a second reader's inspection and answer, then continues with the owner's answer. The prompt disappears from the settled view.

A slow answer exercises [progress recovery](../../docs/specs/059-agent-operations/progress.md) on fresh, authenticated service handles. The scenario disconnects the initial reader, denies a different principal and checks the selected conversation after clearing it.

The [steering check](../../docs/specs/059-agent-operations/concurrency.md) sends a revision during generation before the first text appears. It asserts the selected conversation contains both receipts on one turn. Run one copy of this service per local port.

A [reviewed handoff](../../docs/specs/059-agent-operations/transfer.md) selects one excerpt from a native answer. A new service session receives the question and a text file. Repeating the operation opens no additional session. The test checks the destination descriptor, admission receipt and denial of a guest retry.

The reading desk uses the same [site settings](../../docs/specs/058-portable-web/site.md) as the Rust host. Its public export includes a complete HTML document plus JSON and Markdown.

The [browser store](../../docs/specs/067-conversation-clients/guide.md) uses local application requests to watch a preview and detach. A fresh reader recovers the answer. Responding to a new question journals the continuation delivery, then a third store restores the result. Browser requests run in process and the service runs over loopback HTTP.

The [protocol scenario](../../docs/specs/068-agent-protocols/guide.md) serves two optional authenticated routes. The reader discovers an A2A task interface, receives a reply, restores it, answers a question and cancels another. The installed MCP client reads a public skill and invokes one allowlisted lookup. The guest cannot call that tool. Never add a private procedure to this fixture's published skill tree.

The browser scenario delivers [a private text file](../../docs/specs/058-portable-web/uploads.md) through the service. It checks recovery, denial for another identity and a repeat submission with one accepted attachment descriptor. It uses synthetic evidence only.

The [sandbox example](../../docs/specs/069-agent-workspace/service.md) opens a trusted local JavaScript environment, writes a fixed public library card, reads it through the bounded file selector and returns one matching line. This development environment has unrestricted networking. The fixture accepts no shell commands, URLs or file paths from a caller.

The two session providers each run [three conversation cases](../../docs/specs/059-agent-operations/evaluations.md) including an intentional content regression. Run `pnpm --filter @ever-zero-example/agent-loopback run test:eval` separately to exercise four required gates through the optional provider CLI. This command launches a fresh local server with an ephemeral service principal. It never uses an ordinary reader to access operator endpoints.

The [delegation check](../../docs/specs/060-agent-delegation/routing.md) uses a second offline model with an explicit context window. Only one authenticated reader receives that option. The example verifies the guest denial and reads both original receipts. A previous-version workflow may remain parked during an upgrade. Do not retry an uncertain effect automatically.

The specialist [release setting](src/release.ts) uses an in-memory OpenFeature domain. A reader in the enabled cohort sees the offer. A reader in the second cohort and a guest in the enabled cohort do not. The authorization check runs before the preference. Keep targeted responses private.

A local [measurement writer](../../packages/plugins/telemetry/README.md) records service lifecycle, native text and service attachment operations. Only the operation, outcome and latency bucket are retained. The example checks the records without starting any remote analytics client.

The [books memory slot](agent/memory/books.ts) selects a synthetic local index for a specific question. The offline model sees a private reading preference for one reader. A guest asks the same question and receives no preference. The slot has no write callbacks or external search credentials. Native TypeScript runs the same [reader and guest checks](../../docs/specs/064-scoped-recall/reading-preference-v1.json) with a scoped local index. A repeated delivery must return the original receipt on both hosts. The [Rust example](../../rust/agent/examples/preference.rs) uses that same file and also checks the provider call count.

## Run the optional program worker

From the repository root, build the existing example dependencies. Use a separate supervised project to test [isolated programs](../../docs/specs/063-turn-composition/programs.md).

```sh
pnpm --filter '@ever-zero-example/agent-loopback^...' build
pnpm --filter @ever-zero-example/agent-loopback run test:program
```

This project binds to loopback port 43119. It uses two public fixture reads, an explicitly direct-only lookup and a question. Optional default tools are disabled. The host checks a complete static inventory before building. It restarts the service during a question, verifies the resumed decision and its receipts, checks a rejected call and cancels another pending question. The test uses a deterministic model and a fresh route credential. It needs local build space and a writable project cache. Normal example startup uses its own independent project.
