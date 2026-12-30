# Portable agents, sites and applications

A project should serve a stable URL, expose the same facts to a machine and continue a private conversation without moving business logic into a hosting provider. TypeScript and Rust are permanent implementation targets. Shared contracts and test vectors define their common behavior. A capability is portable only once a second implementation passes the same tests.

Start with [current host support and remaining work](./delivery.md). The [capability map](./capabilities.md) records provider ownership and failure cases.

## Acceptance gates

| Area | Existing boundary and gap | Delivery gate |
|---|---|---|
| Request and session | 035 and 043 provide a service and request facet. Bind every request facet to its session. A structured result is provisional until the correct delivery settles. | One submitted message, scoped progress, one validated plan after successful settlement. Reopen, cancel and end the same session. No silent empty page. |
| Integration lifecycle | 027 resolves packages and skills. 038 normalizes ingress. A descriptor alone cannot install a service integration. | A searchable inventory, per-item installation plan, reviewed provisioning outside the facts tree, typed unmet requirements. No implicit network on discovery. |
| Memory | 027 has a policy-gated note tool over storage. Notes and factual grounding have different trust and retention needs. | Separate caller scopes, persistent and offline providers, explicit writes and forget, no model instructions from stored bytes. |
| Execution | 054 hosts bounded server runs. 055 tracks durable jobs. A sandbox is neither a workflow nor a browser trust boundary. | Explicitly selected execution backends, denied egress by default, hard deadlines, resource cleanup, truthful failure. |
| Web | 003/004 handle cached projection. 009/025 cover APIs and app resources. 028/039 cover route changes and risk. | Serve a public document and a private app interaction at stable routes. Vary representations correctly. No cross-principal reuse. Mutations need independent authorization and replay protection. |
| Language | The TypeScript runtime and Rust crate in `rust/web/` share request, action admission, stream, document rendering and static export contracts. | Feed identical valid and adversarial inputs through both implementations in CI. Publish the exact subset supported. |

## Delivery order

1. **Compatibility and isolation.** Repair the service adapter on the installed public client. Recheck direct inference, fallback, sandbox provisioning and secrets. Keep native, attached and supervised modes separate. Ship 056 with transport fixtures and an offline boot.
2. **Choose integrations at the edge.** Implement 057. Make all five categories addressable. Let a native host consume connections through a protocol adapter. Add provider-independent memory and isolated execution options. Keep third-party source and credential setup operator-owned.
3. **One application contract.** Implement 058. Start with shared request selection and response policy vectors, then extend the contract to typed plans, cache invalidation, streaming, auth and actions. Validate the first shared slice before porting more runtime code.
4. **Operate across restarts.** Implement 059. Persist session cursors, approvals, scheduled occurrences and run ownership. Exercise a crash during an external effect and resume on a different worker. Never redirect a pending approval to another principal.
5. **Application platform.** Extend the public site example into an authenticated, tenant-isolated application with server actions, forms, uploads, navigation, streaming and incremental revalidation. Test accessibility, no-script navigation, empty states, errors, cache invalidation, cost and cold-start behavior on two deployment targets.

Stages can overlap when their contracts have independent tests. Track implementation in the [runtime](./tasks.md), [integrations](../057-optional-integrations/tasks.md), [web](../058-portable-web/tasks.md), [operations](../059-agent-operations/tasks.md), [delegation](../060-agent-delegation/tasks.md), [queue](../061-portable-queues/tasks.md), [Rust conversation](../062-rust-agent/tasks.md), [turn composition](../063-turn-composition/tasks.md), [recall](../064-scoped-recall/tasks.md), [API connection](../065-api-connections/tasks.md), [channels](../066-conversation-channels/tasks.md), [browser clients](../067-conversation-clients/tasks.md), [protocols](../068-agent-protocols/tasks.md), [workspaces](../069-agent-workspace/spec.md), [release controls](../070-release-controls/tasks.md), [operational telemetry](../071-operational-telemetry/tasks.md), [sandbox sessions](../072-sandbox-sessions/tasks.md), [session records](../073-session-records/tasks.md), [native steering](../074-turn-steering/tasks.md) and [model context windows](../075-model-context/tasks.md) task lists. A release must distinguish an available adapter, an installed integration and a verified live service.

## Constitution check

These specifications keep executable adapters in framework packages and generated projects outside facts. Resolve provider tokens once at boot. Reference secrets by name. Cache public material before inference and validate each plan before projection. Keep private state out of shared caches. Changes to facts, generated capabilities and policy require separate review. Golden vectors constrain both languages. These rules also apply to fixtures and examples.
