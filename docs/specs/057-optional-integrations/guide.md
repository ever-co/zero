# Install and use an optional integration

For a native agent, [route private messages](../066-conversation-channels/guide.md), [grant selected API reads](../065-api-connections/guide.md), [bind a private recall provider](../064-scoped-recall/spec.md) or [connect a private tool catalog](../063-turn-composition/guide.md). These host libraries can run without a service project.

Start with `0 integrations list`. This offline command returns the ID, display name, group, installation mode and MCP endpoint when applicable. Use the complete ID to distinguish, for example, a chat channel from an API connection with the same name.

```sh
0 integrations list memory
0 integrations plan channel/slack
0 integrations install channel/slack --project ../agent-build
```

The last command targets a trusted, separate provider workspace that declares and has installed the optional Eve provider (1.30.0 or a compatible later 1.x release). Use a single-agent build project. Keep the facts tree, source templates and provider build projects separate. Review each plan before installation. The provider installer can write files and install dependencies. It runs without a shell or inherited application tokens, with interactive setup disabled. Inspect its generated changes, dependency lock and required host grants before building. For accounts, callbacks or billing, complete setup separately with the service operator. A successful install is not evidence that the remote account is connected.

An exit code of 2 means setup needs a decision or a separate workflow. Inspect the plan again. Do not retry with blanket approval. The web template uses the pinned scaffold command printed as pnpm arguments. Run it interactively in an empty web development workspace. The starter can stop in an automated session without creating a project. Check for `my-app/package.json` before configuring the authenticated session endpoint. The plan selects pnpm and skips optional coding assistant skills. The video extension is distributed from a source workspace. Review its dependency graph before linking `@mux/eve-video` and mounting it in the agent project. Configure `MUX_TOKEN_ID` and `MUX_TOKEN_SECRET` through the secret store. Keep approval for asset creation and asynchronous jobs. Neither path copies application code into the data repo.

## Choose a host provider

A host choice connects application code to a package or crate. Browse the choices before creating a service project. Ask for the role you need and select a language.

```sh
0 integrations providers
0 integrations providers sandbox --host typescript
0 integrations providers recall --host rust --local
0 integrations plan host/recall/mem0 --host rust
0 integrations plan host/page-cache/sqlite
```

The host directory contains 80 choices and 119 language bindings. Use `--host typescript` or `--host rust` to see only the selected binding. The CLI reports the import path or crate, symbol, any required Rust feature and setup guidance. A plan for an unavailable language or an incompatible `--local` request fails. An ID starting with `host/` never runs an installer. Add the selected dependency to the application, configure its binding and supply any live permissions in the host.

| Task | Starting point | What to check |
|---|---|---|
| Generate text and use tools | `host/model/chat-completions` | Select a [compatible endpoint](../062-rust-agent/chat.md) explicitly. Rust receives the host's HTTP transport. |
| Continue a conversation in either native host | `host/session/shared-sqlite` | Use a [private journal](../062-rust-agent/shared-sessions.md) on one machine. Choose the same identity and approval policy in both applications. |
| Reuse a tool package | `host/tools/mounts` | [Mount reviewed tools](../063-turn-composition/mounts.md) with a separate namespace and permission check for each instance. |
| Review program access | `host/tools/programs`, `host/tools/service-programs` | [Check a fixed inventory and budget](../063-turn-composition/programs.md). The optional service worker needs an isolated engine. |
| Publish public indexes | `host/web/discovery` | [Select public documents](../058-portable-web/discovery.md). Use a configured origin and verify every exported Markdown URL. |
| Dispatch scheduled work | `host/schedule/sqlite`, `host/schedule/route`, `host/queue/sqlite` | [Exchange scheduled jobs](../061-portable-queues/mixed-workers.md) across hosts. A [managed timer](../061-portable-queues/scheduled-providers.md) needs its own credential and verified consumer. |
| Subscribe to a private conversation | `host/session/journal`, `host/session/event-source`, `host/session/hooks` | [Deliver committed events](../059-agent-operations/session-events.md) with a checkpoint per subscriber and an idempotent destination. A [follow-up](../059-agent-operations/session-events.md#request-a-follow-up) needs a separate grant. |
| Ask for one more turn on a service | `host/session/service-follow-up` | Bind an [inline callback](../059-agent-operations/session-events.md#use-a-service-callback) on an authenticated channel. The native hosts use `host/session/hooks`. |
| Continue a remote task | `host/agent/tasks` | [Use the same private task handle](../068-agent-protocols/native-tasks.md) across both languages with a live endpoint and scoped grants. |
| Reconnect an editor | `host/agent/editor` | [Resume or load private text sessions](../068-agent-protocols/editor.md) from an authorized local transport. |
| Serve a progress card to a browser | `host/web/progress-card` | Bind [one private item](../067-conversation-clients/cards.md) to a retained turn and grant read access separately. |
| Publish a report | `host/session/data`, `host/session/service-data` | [Read validated application data](../059-agent-operations/application-data.md) by session or retained turn. Choose a native feed for conditional updates across languages. |
| Reuse an inventory | `host/session/selection`, `host/records/sqlite`, `host/records/memory` | [Reuse private selection inputs](../063-turn-composition/selection.md) across turns or workers. Refresh permissions on each operation. |
| Keep private notes | `host/memory/sqlite`, `host/memory/redis`, `host/memory/blob` | Select a scoped read-write store. Use `host/memory/custom` to supply a driver. |
| Find earlier evidence | `host/recall/lexical`, `host/recall/hindsight`, `host/recall/mem0`, `host/recall/supermemory` | [Read-only retrieval](../064-scoped-recall/providers.md) requires current grants. For remote search Rust delegates HTTPS to the host. |
| Run one approved job | `host/sandbox/agentos`, `host/sandbox/e2b`, `host/sandbox/daytona`, `host/sandbox/vercel` | Check the [execution policy](../054-server-sandbox-providers/spec.md) against the chosen TypeScript provider. Client execution has its own policy. |
| Resume a workspace | `host/sandbox-session/e2b`, `host/sandbox-session/daytona`, `host/sandbox-session/custom` | Choose the [persistent lifecycle](../072-sandbox-sessions/guide.md) for private files across turns. The [file-only driver](../072-sandbox-sessions/daytona.md) denies commands. Rust exposes a driver interface. |
| Arrange approved sections | `host/web/grounded`, `host/web/model-layout`, `host/web/service-layout` | [Reuse a layout](../058-portable-web/grounded-pages.md) offline in either language, bind a model in either, or use a scoped service in TypeScript. |
| Stream a document over HTTP | `host/web/http1` | [Deliver each section](../058-portable-web/http-stream.md) to a Node response or an accepted Tokio socket. |
| Serve a public document | `host/web/documents`, `host/page-cache/sqlite` | Both languages support the [document application](../058-portable-web/application.md). Private responses must bypass the shared cache. |
| Publish public files | `host/publish/directory`, `host/publish/vercel` | Stage a file table from either language with a TypeScript publisher. Deployment is separate. |

The `access` field describes the component. A `local` binding can run on the host. A `network` binding uses a remote service. A `host` binding depends on the application's own environment or implementation. An `interface` entry needs a driver. The local filter excludes both network and host-dependent choices. It cannot police a model, tool or callback that an application subsequently attaches. Enforce actual access in the deployment and at the operation boundary.

Use the existing registry list for channel and connection setup. Its counts and installation IDs are independent of these host choices.

## Additional service capabilities

The default directory covers 135 integrations. Use `0 integrations list --all` for the additional 17 entries in the optional provider [registry](https://eve.dev/r/registry.json). An exact ID works with `plan` regardless of the listing flag. The extended inventory contains 146 registry installation plans and six setup paths. A plan describes how to add a capability. A host must separately authorize its use.

| Operation | Exact ID | Policy to check |
|---|---|---|
| Delegation and human input | `tool/agent`, `tool/ask_question` | Bind the child or pending interaction to the caller. |
| Files | `tool/read_file`, `tool/write_file`, `tool/edit_file`, `tool/glob`, `tool/grep` | Grant only the intended sandbox workspace. Review changes outside facts. |
| Execution | `tool/bash` | Select an isolation backend and enforce a deadline and egress policy. |
| Network and search | `tool/web_fetch`, `tool/web_search` | Approve destinations separately. Application-side requests can have different network access than sandbox tools. |
| Durable control | `tool/sleep`, `tool/no_reply` | Test restart and explicit no-response behavior. |
| Meeting channel | `channel/recall` | Verify operator consent, participant notification and retention before enabling. |
| Browser variants | `channel/web-tanstack`, `channel/web-sign-in-with-vercel` | Choose the framework and identity integration in project setup. |
| Reviewable modifications | `eve/self-modification`, `experimental/self-modification` | Review proposed edits in an isolated branch. These paths expose instructions only. |

## Direct protocol connections

A host can choose the outbound adapter from `@ever-zero/proto-mcp` without installing a service runtime. Supply specific host and tool grants, a named credential resolver and an authorization decision for the exact call. The example uses host-owned functions and an operator-verified tool ID.

```ts
import { callIntegration } from "@ever-zero/proto-mcp";

const result = await callIntegration({
  integration: "connection/linear",
  hosts: ["mcp.linear.app"],
  tools: [approvedTool],
  credential: { name: "ISSUE_TOKEN", resolve: resolveSecret },
  authorize: request => policy.allows(principal, request),
}, approvedTool, validatedInput, signal);
```

The SDK negotiates Streamable HTTP. A call has its own client, deadline and teardown. No result is trusted markup. Missing grants or credentials fail before invocation. Hosts must implement their own user authorization, rate limits, valid access-token lifecycle and audit. Omit the credential only for a public endpoint. A shop-specific endpoint requires a single DNS label in `shop`. Some endpoints require a service-specific OAuth flow, account selection, headers or additional scopes. Use the provider project for managed authorization or a protocol other than MCP. Direct mode does not silently launch an OAuth flow.

## Inventory

The following IDs identify 135 optional choices. The provider registry handles 133. Two use separate setup procedures as described above. Run `0 integrations list <name>` for the display name and endpoint. For a new provider, verify its package, ID, destination, scopes and failure modes, add a catalog row and test how it is installed. Adding a display name alone cannot enable a capability.

### Channel

- AgentPhone — `channel/chat-sdk-agentphone`
- Beeper — `channel/chat-sdk-beeper`
- Blooio — `channel/blooio`
- Dial — `channel/chat-sdk-dial`
- Discord — `channel/discord`
- GitHub — `channel/github`
- Gmail — `channel/chat-sdk-gmail`
- Google Chat — `channel/chat-sdk-gchat`
- Inkbox — `channel/chat-sdk-inkbox`
- Kapso — `channel/chat-sdk-kapso`
- Lark / Feishu — `channel/chat-sdk-lark`
- Linear Agent — `channel/linear`
- Linq — `channel/linq`
- Liveblocks — `channel/chat-sdk-liveblocks`
- Messenger — `channel/chat-sdk-messenger`
- Microsoft Teams — `channel/teams`
- Novu — `channel/chat-sdk-novu`
- Photon — `channel/photon-imessage`
- Resend — `channel/chat-sdk-resend`
- Sendblue — `channel/chat-sdk-sendblue`
- Slack — `channel/slack`
- Telegram — `channel/telegram`
- Twilio — `channel/twilio`
- Velt — `channel/chat-sdk-velt`
- Web Chat — `channel/web`
- WhatsApp — `channel/chat-sdk-whatsapp`
- X — `channel/chat-sdk-x`
- Zernio — `channel/chat-sdk-zernio`
- assistant-ui — `channel/assistant-ui` (web scaffold)

### Connection

- Agentcard — `connection/agentcard`
- Airtable — `connection/airtable`
- Attio — `connection/attio`
- Bitly — `connection/bitly`
- Brex — `connection/brex`
- Bright Data — `connection/brightdata`
- Browser Use — `connection/browser-use`
- Candid — `connection/candid`
- ClickHouse — `connection/clickhouse`
- Cloudflare — `connection/cloudflare`
- Cloudinary — `connection/cloudinary`
- Coda — `connection/coda`
- Context7 — `connection/context7`
- DataForSEO — `connection/dataforseo`
- Datadog — `connection/datadog`
- Egnyte — `connection/egnyte`
- Embat — `connection/embat`
- Exa — `connection/exa`
- FLORA — `connection/flora`
- Firecrawl — `connection/firecrawl`
- Fireflies — `connection/fireflies`
- Fly.io — `connection/fly`
- GitLab — `connection/gitlab`
- Honeycomb — `connection/honeycomb`
- Hugging Face — `connection/hugging-face`
- Inkbox — `connection/inkbox`
- Jira — `connection/jira`
- Keenable — `connection/keenable`
- Klaviyo — `connection/klaviyo`
- Linear — `connection/linear`
- Local Falcon — `connection/local-falcon`
- Make — `connection/make`
- Manufact — `connection/manufact`
- Mem0 — `connection/mem0`
- Miro — `connection/miro`
- Mixpanel — `connection/mixpanel`
- Natural — `connection/natural`
- Neon — `connection/neon`
- Netlify — `connection/netlify`
- Notion — `connection/notion`
- O'Reilly — `connection/oreilly`
- Parallel — `connection/parallel`
- PlanetScale — `connection/planetscale`
- PostHog — `connection/posthog`
- Postman — `connection/postman`
- Razorpay — `connection/razorpay`
- Resend — `connection/resend`
- Sanity — `connection/sanity`
- Search1API — `connection/search1api`
- Sent — `connection/sent`
- Sentry — `connection/sentry`
- Shopify — `connection/shopify`
- Similarweb — `connection/similarweb`
- SpecStream — `connection/specstream`
- Stacktree — `connection/stacktree`
- Stripe — `connection/stripe`
- Supabase — `connection/supabase`
- Tavily — `connection/tavily`
- TickTick — `connection/ticktick`
- Ticket Tailor — `connection/ticket-tailor`
- TinyFish — `connection/tinyfish`
- Tinybird — `connection/tinybird`
- Todoist — `connection/todoist`
- Upstash — `connection/upstash`
- Vercel — `connection/vercel`
- Waydock — `connection/waydock`
- Webflow — `connection/webflow`
- Wix — `connection/wix`
- Zapier — `connection/zapier`
- Zomato — `connection/zomato`
- context.dev — `connection/context`
- incident.io — `connection/incident-io`

### Extension

- BlitzReels — `extension/blitzreels`
- Browserbase — `extension/browserbase`
- Code — `extension/code`
- GitHub Tools — `extension/github-tools`
- Jetty — `extension/jetty`
- KERNEL — `extension/kernel`
- Link — `extension/link`
- Mux Video — `extension/mux-video` (reviewed source)
- Nimble — `extension/nimble`
- Sanity Context — `extension/sanity-context`
- Self-Improvement — `extension/self-improvement`
- Vercel Board — `extension/board`
- agent-browser — `extension/agent-browser`
- agent-desktop — `extension/agent-desktop`

### Memory

- File memory — `memory/file`
- Hindsight — `memory/hindsight`
- Kybernesis Arcana — `memory/arcana`
- Memanto — `memory/memanto`
- Supermemory — `memory/supermemory`
- Upstash AgentKit — `memory/upstash-agentkit`
- claude-mem — `memory/claude-mem`
- memco — `memory/memco`

### Instrumentation

- Arize — `instrumentation/arize`
- Braintrust — `instrumentation/braintrust`
- Datadog — `instrumentation/datadog`
- Honeycomb — `instrumentation/honeycomb`
- Jaeger — `instrumentation/jaeger`
- Laminar — `instrumentation/laminar`
- LangSmith — `instrumentation/langsmith`
- Langfuse — `instrumentation/langfuse`
- Oodle — `instrumentation/oodle`
- PostHog — `instrumentation/posthog`
- Raindrop — `instrumentation/raindrop`
- Sentry — `instrumentation/sentry`

## Switching backends

- Choose a scoped SQLite, Redis or private object store in the inference adapter. Scope each handle to the authenticated application, tenant and principal. Do not let a prompt supply the namespace.
- Choose execution independently through [the sandbox contract](../054-server-sandbox-providers/spec.md). An isolated host must support every requested policy limit. Keep the local default unless a reviewed job requires more.
- Use [the capability map](../056-portable-agent-runtime/capabilities.md) to check which behavior depends on service configuration. The service registry is only one possible installer. It is not loaded by the kernel on every request.

## Check a provider update

Save the optional Eve provider's [registry index](https://eve.dev/r/registry.json) in a local operator workspace. Use the raw JSON file. The CLI needs no credentials for this check.

```sh
0 integrations check ./registry.json --json
```

The check compares 150 provider IDs, including four setup variants, and excludes two external projects. Exit code 0 means the sets match. Exit code 2 reports added and missing identifiers for review. Exit code 1 indicates an unreadable or malformed index. The command accepts a regular local file up to 2 MiB. It neither downloads packages nor runs setup. A match says nothing about changed code within a module. Review package versions, permissions and the provider project separately.

### Check runtime requirements

Use an explicit stable runtime version when checking a provider update. The optional Eve provider can declare requirements per item. The directory check reports which entries need review without executing them.

```sh
0 integrations check ./registry.json --runtime-version 1.32.0 --json
```

The `compatibility` section reports the supported runtime line, counts of declared and unspecified requirements, incompatible IDs, unrecognized declarations and changes in hidden setup entries. The supported runtime line is stable 1.x starting at 1.30.0. Use a release number with three numeric components. The checker accepts exact versions and a conjunction of up to eight space-separated comparisons using `=`, `>`, `>=`, `<` or `<=`. An unsupported expression requires review. An unspecified requirement gives no version assurance. A version or setup mismatch returns exit code 2. Invalid command input or an unreadable index returns 1.

An operator can opt into a check at installation time. This command can change files in the separate provider project.

```sh
0 integrations install channel/slack --project ../agent-build --registry-index ./registry.json
```

The installer reads the installed package version in that project. A missing, hidden, incompatible or unrecognized selection stops before the provider runs. A change to an unrelated item does not block the selected one. The local index cannot override the command, destination or granted credentials. It describes compatibility at a point in time. Inspect the resulting diff and dependencies before activation, since a remote service can change the content behind an ID.
