/** 057 FR-007–009. Offline binding metadata. Never import or activate a listed adapter here. */
export type HostLanguage = "typescript" | "rust";
export type HostBinding =
  | { readonly host: "typescript"; readonly module: string; readonly symbol: string }
  | { readonly host: "rust"; readonly module: string; readonly symbol: string; readonly feature?: string };

export interface HostProvider {
  readonly id: string;
  readonly name: string;
  /** A host binding still needs application code. Only local entries qualify for offline selection. */
  readonly access: "local" | "network" | "host";
  readonly kind: "adapter" | "interface";
  readonly setup: string;
  readonly bindings: readonly HostBinding[];
}

export interface HostFilter {
  readonly host?: HostLanguage;
  readonly local?: boolean;
}

const ts = (path: string, symbol: string): HostBinding =>
  Object.freeze({ host: "typescript", module: "@ever-zero/" + path, symbol });

const rust = (symbol: string, feature?: string, module = "ever-zero-agent"): HostBinding =>
  Object.freeze({ host: "rust", module, symbol, ...(feature ? { feature } : {}) });

const web = (symbol: string, feature?: string) => rust(symbol, feature, "ever-zero-web");

function entry(
  id: string, name: string, access: HostProvider["access"], setup: string, ...bindings: HostBinding[]
): HostProvider {
  return Object.freeze({ id: "host/" + id, name, access, setup, kind: "adapter", bindings: Object.freeze(bindings) });
}

function contract(id: string, name: string, setup: string, ...bindings: HostBinding[]): HostProvider {
  return Object.freeze({ ...entry(id, name, "host", setup, ...bindings), kind: "interface" });
}

function recall(id: string, name: string, credential: string) {
  return entry("recall/" + id, name + " read-only memory search", "network",
    "Select " + id + " with a verified scope and " + credential + " by name. Rust hosts supply the HTTPS transport.",
    ts("plugin-recall", "createRecall"), rust("recall::Search", "recall"));
}

const providers: readonly HostProvider[] = Object.freeze([
  entry("account/broker", "Host credential broker", "host", "Verify current access and bind one account generation and credential issuer.",
    ts("plugin-api-accounts", "bindAccount")),
  entry("account/connect", "Vercel Connect credential broker", "network", "Select the connector, installation, scopes and external identity for the authorized account.",
    ts("plugin-api-accounts/connect", "bindConnectAccount")),
  entry("events/watch", "Host event subscription", "host", "Choose the approved topic, receiver, account and provider. Keep a stable request key.",
    ts("plugin-api-accounts", "bindSubscription")),
  entry("events/connect-watch", "Vercel Connect event subscription", "network", "Pin the project, environment and approved event filter. Verify ownership before stopping a watch.",
    ts("plugin-api-accounts/connect", "bindConnectSubscription")),
  entry("events/registration", "Shared event registration", "host", "Bind an approved consumer, a current account and a private record namespace. Stop delivery locally before remote cleanup.",
    ts("plugin-api-accounts", "bindRegistration"), rust("subscriptions::Registration::apply", "subscriptions")),
  entry("events/receiver", "Verified event inbox", "host", "Bind a fixed receiver to the current registration, a verifier, a receipt store and a durable inbox.",
    ts("plugin-api-accounts", "createSubscriptionReceiver")),
  entry("events/signature", "Signed event verification", "host", "Resolve a dedicated key by name for each event source and supply an authoritative clock.",
    ts("plugin-api-accounts", "signedEvents")),
  entry("events/connect-verifier", "Vercel Connect event verification", "network", "Pin the deployment, owner and receiver URL. Confirm live delivery before activation.",
    ts("plugin-api-accounts/connect", "connectEvents")),
  entry("channel/notice", "Authorized follow-up delivery", "host", "Bind an installation, subscription lookup, job lease and receipt ledger. Choose the SQLite feature for shared receipts.",
    ts("plugin-conversation-channel", "createNoticeDelivery"), web("notices::deliver", "notices")),
  entry("channel/chat", "Chat SDK follow-up", "network", "Bind an initialized installation to the authorized follow-up delivery handler.",
    ts("plugin-conversation-channel/chat", "createChatNoticePoster")),
  entry("agent/native", "Native agent", "local", "Supply the model, identity and store. Choose a local model for offline work.",
    ts("runtime-native", "makeNativeRuntime"), rust("Runtime")),
  entry("model/chat-completions", "Compatible local or hosted chat completions", "host", "Select an explicit compatible endpoint and model. Rust requires a transport. Verify limits before enabling budget approvals.",
    ts("provider-ai-sdk", "resolveOpenAICompatibleGateway"), rust("chat::ChatCompletions", "chat")),
  entry("agent/eve", "Eve runtime", "host", "Select an attached or supervised service and configure the project separately.",
    ts("plugin-runtime-eve", "createEveRuntime")),
  entry("agent/flue", "Flue runtime", "host", "Configure the optional runtime and the resources available to its project.",
    ts("plugin-runtime-flue", "makeFlueRuntime")),
  entry("agent/tasks", "Private remote tasks", "network", "Pin a reviewed JSON-RPC endpoint and bind a current actor and credential. Grant context operations separately. Rust hosts supply the HTTP transport.",
    ts("plugin-agent-protocols", "connectTaskPeer"), rust("peer::Peer::new", "task-peer")),
  entry("agent/editor", "Private editor sessions", "local", "Bind an authenticated local editor, a fixed workspace and a private native store. Grant transcript replay separately from resumption.",
    ts("plugin-agent-protocols/acp", "connectNativeEditor"), rust("editor::Editor::serve", "editor")),
  entry("agent/embedded", "Embedded Eve runtime", "host", "Bring a browser-safe model or proxy, a storage namespace and a trusted tool list.",
    ts("plugin-runtime-eve/embedded", "embeddedAgent")),
  entry("tools/programs", "Program inventory and call budget", "local", "Check the complete static inventory, reserve child calls and validate outcomes. Bind current grants and the execution engine separately.",
    ts("runtime/programs", "compileProgram"), rust("programs::ProgramPolicy::compile", "catalog")),
  entry("tools/service-programs", "Eve isolated program settings", "host", "Build the optional project with a reviewed inventory. Verify engine registration and durable continuation support on the worker.",
    ts("plugin-runtime-eve/programs", "serviceProgramOptions")),
  entry("tools/mounts", "Reusable tool extensions", "local", "Choose distinct namespaces and versions. Bind current membership separately from the grant to call each tool.",
    ts("runtime-native", "mountToolExtensions"), rust("mounts::MountedPolicy::new", "catalog")),
  entry("tools/catalog", "Scoped tool catalog", "local", "Bind reviewed tools and fresh grants. TypeScript uses composition. Rust requires a catalog binding.",
    ts("runtime-native", "makeNativeRuntime"), rust("catalog::CatalogAgent", "catalog")),
  entry("tokenizer/text", "Local text tokenizers", "local", "Choose o200k_base or cl100k_base. Install gpt-tokenizer for TypeScript.",
    ts("runtime-native/tokenizer", "loadTextCounter"), rust("TextEncoding", "tokenizer")),

  entry("session/memory", "In-process conversations", "local", "Use one store per host lifetime and authorize every session.",
    ts("runtime-native", "memorySessionStore"), rust("MemoryStore")),
  entry("session/sqlite", "SQLite conversations", "local", "Use a private database per host format. Conversation tables are runtime-specific.",
    ts("runtime-native", "sqliteSessionStore"), rust("SqliteStore", "sqlite")),
  entry("session/shared-sqlite", "Cross-language SQLite conversations", "local", "Use one private local file, the same authorized scope and matching policy versions. The default TypeScript table stays separate.",
    ts("runtime-native", "sharedSqliteSessionStore"), rust("SqliteStore::open_shared", "sqlite")),
  entry("session/journal", "Committed conversation events", "local", "Choose shared SQLite at session creation. Use event-aware writers and verify metadata access.",
    ts("runtime-native", "journaledSqliteSessionStore"), rust("SqliteStore::open_journaled", "sqlite")),
  contract("session/event-source", "Host session event provider", "Bind an ordered, private event source to the same verified scope and enforce session expiry.",
    ts("runtime-native", "SessionEventSource"), rust("events::SessionEventSource")),
  entry("session/hooks", "Session event hooks", "host", "Bind a verified audience, a conditional record store and an idempotent handler.",
    ts("runtime-native", "bindSessionHook"), rust("events::SessionHook::poll")),
  entry("session/service-follow-up", "Eve completion hook", "host", "Select an authenticated channel in the service project, a fixed message, a turn limit and a live grant to start another turn.",
    ts("plugin-runtime-eve/hooks", "followUpHook")),
  entry("web/progress-card", "Private progress card", "local", "Choose one named report per turn. Check the original operation, a separate action grant and live data permission.",
    ts("runtime", "createConversationEndpoint"), web("conversation::ProgressCard::read", "progress-card")),
  entry("session/data", "Private application data", "local", "Bind a retained session, a private record store, a schema and separate read and write grants.",
    ts("runtime-native", "bindSessionData"), rust("data::SessionData::bind", "session-data")),
  entry("session/service-data", "Eve application data", "host", "Select an authenticated channel, approved schema and service timeline. Read through a caller-bound runtime.",
    ts("plugin-runtime-eve/hooks", "sessionDataHook")),
  entry("session/selection", "Private selection inputs", "local", "Bind private records and a deployment ID. Recheck tool access and load only read-only data.",
    ts("runtime-native", "createSelectionCache"), rust("selection::SelectionCache", "catalog")),
  contract("queue/custom", "Host job queue", "Authorize scoped publication and consumption independently. Persist receipts before acknowledging a delivery.",
    ts("queue", "JobQueue"), rust("queues::JobQueue", "queues")),
  entry("queue/sqlite", "SQLite job queue", "local", "Bind an authorized queue scope to a persistent local database.",
    ts("queue/sqlite", "sqliteQueue"), rust("queues::SqliteQueue::new", "sqlite-queues")),
  entry("queue/vercel", "Vercel Queues", "network", "Select a region and an authorized queue scope. Supply a durable delivery journal and a named credential.",
    ts("plugin-queue-vercel", "vercelQueue")),
  entry("schedule/route", "Scheduled job delivery", "host", "Verify the occurrence and resolve a current route to a queue with the same scope.",
    ts("queue/schedules", "bindScheduledRoute"), rust("queues::ScheduledRoute::admit", "queues")),
  entry("schedule/vercel", "Vercel Schedules", "network", "Install @vercel/schedules and bind a dedicated project, deployment and topic. Resolve the OIDC credential by name.",
    ts("plugin-queue-vercel/schedules", "vercelSchedules")),
  entry("schedule/vercel-route", "Vercel schedule delivery", "host", "Install @vercel/schedules and verify the queue callback on the dedicated topic before admitting a schedule message.",
    ts("plugin-queue-vercel/schedules", "vercelScheduledRoute")),
  contract("schedule/custom", "Host scheduling provider", "Bind an authenticated owner and provide atomic claim, renewal, completion and cancellation.",
    ts("runtime-native", "NativeScheduler"), rust("schedules::ScheduleProvider", "schedules")),
  entry("schedule/sqlite", "SQLite schedules", "local", "Supply a worker clock, authorized dispatch and a lock-capable store. Match worker time zone data before enabling local calendars.",
    ts("runtime-native", "sqliteScheduleProvider"), rust("schedules::SqliteScheduler::new", "sqlite-schedules")),
  entry("records/memory", "In-memory session records", "local", "Give each private namespace its own store. Set byte and record limits. State expires with the instance.",
    ts("runtime-native/records", "memoryRecords"), rust("records::MemoryRecords")),
  entry("records/sqlite", "Shared SQLite session records", "local", "Open a private connection and bind a compatible record namespace.",
    ts("runtime-native/records", "sqliteRecords"), rust("records::SqliteRecords", "sqlite")),
  entry("memory/sqlite", "SQLite private notes", "local", "Choose the sqlite driver and a private filename. Bind the verified owner.",
    ts("provider-ai-sdk", "openMemoryProvider")),
  entry("memory/redis", "Redis private notes", "network", "Choose the redis driver. Supply the connection URL through a secret handle.",
    ts("provider-ai-sdk", "openMemoryProvider")),
  entry("memory/blob", "Vercel Blob private notes", "network", "Choose the blob driver and a private store. Resolve the token by name.",
    ts("provider-ai-sdk", "openMemoryProvider")),
  contract("memory/custom", "Custom private notes", "Implement MemoryDriver and bind the owner before accessing notes.",
    ts("provider-ai-sdk", "scopedMemoryProvider")),
  entry("recall/lexical", "Local read-only memory search", "local", "Index permitted notes only. Recheck access for each query.",
    ts("plugin-recall", "createRecall"), rust("recall::LocalIndex", "recall")),
  recall("hindsight", "Hindsight", "HINDSIGHT_API_KEY"),
  recall("mem0", "Mem0", "MEM0_API_KEY"),
  recall("supermemory", "Supermemory", "SUPERMEMORY_API_KEY"),

  entry("sandbox/agentos", "AgentOS single-job sandbox", "local", "Grant only permitted resources to the in-process kernel. Enforce the execution policy.",
    ts("plugin-sandbox-agentos", "createAgentosSandboxProvider")),
  entry("sandbox/vercel", "Vercel single-job sandbox", "network", "Configure project credentials, artifact access and the run policy.",
    ts("plugin-sandbox-vercel", "createVercelSandboxProvider")),
  entry("sandbox/e2b", "E2B single-job sandbox", "network", "Bind E2B_API_KEY by name and supply the approved artifact accessor.",
    ts("plugin-sandbox-e2b", "createE2BSandboxProvider")),
  entry("sandbox/daytona", "Daytona single-job sandbox", "network", "Bind DAYTONA_API_KEY by name and supply the approved artifact accessor.",
    ts("plugin-sandbox-daytona", "createDaytonaSandboxProvider")),
  entry("sandbox-session/e2b", "E2B persistent sandbox", "network", "Supply a placement journal, account, credential resolver and retention period.",
    ts("plugin-sandbox-e2b/sessions", "createE2BSessions")),
  entry("sandbox-session/daytona", "Daytona persistent files", "network", "Bind an approved CPU-only Linux template and a dedicated organization. Verify strict networking and lifetime. File access only.",
    ts("plugin-sandbox-daytona/sessions", "createDaytonaSessions")),
  contract("sandbox-session/custom", "Persistent sandbox driver", "Implement the lifecycle driver and placement journal. Require idempotent provisioning and exact lookup.",
    ts("sandbox-hosted/sessions", "sandboxSessions"), rust("sandboxes::manage")),
  entry("service-sandbox/docker", "Docker service sandbox", "host", "Choose docker and a reviewed image in the Eve provider project. Supply the container host.",
    ts("plugin-runtime-eve/sandbox", "bindServiceSandbox")),
  entry("service-sandbox/vercel", "Vercel service sandbox", "network", "Choose vercel and an explicit timeout in the Eve provider project.",
    ts("plugin-runtime-eve/sandbox", "bindServiceSandbox")),
  contract("service-sandbox/custom", "Custom service sandbox", "Supply provision for the custom or microsandbox backend. Enforce denied networking in the driver.",
    ts("plugin-runtime-eve/sandbox", "bindServiceSandbox")),
  entry("service-sandbox/just-bash", "Development shell for the Eve service provider", "host", "Development only. Requires explicit unrestricted networking and cannot enforce offline execution.",
    ts("plugin-runtime-eve/sandbox", "bindServiceSandbox")),
  entry("client-sandbox/ses", "SES browser sandbox", "local", "Configure the client endowment allowlist and content policy before running approved work.",
    ts("plugin-client-sandbox-ses", "createSesClientSandbox")),
  entry("client-sandbox/quickjs", "QuickJS browser sandbox", "local", "Bind the client execution policy. Use only for approved client work.",
    ts("plugin-client-sandbox-quickjs", "createQuickJsClientSandbox")),

  entry("web/http1", "Streaming HTTP responses", "local", "Pass a Node response or an accepted Tokio socket. Set request deadlines and verify identity in the host.",
    ts("runtime/node", "writeNodeResponse"), web("http1::serve_http1", "http1")),
  entry("web/documents", "Document application", "local", "Provide a route table, content resolver and request identity.",
    ts("runtime", "createDocumentApplication"), web("application::DocumentApplication")),
  entry("web/discovery", "Sitemap, crawler rules and Markdown index", "local", "Choose a canonical HTTPS origin and a reviewed set of public documents. Check exported Markdown links against the approved paths.",
    ts("runtime", "planDiscovery"), web("application::DocumentApplication::with_discovery")),
  entry("web/grounded", "Grounded page compiler", "local", "Supply approved sections and a reviewed layout. Check permissions again on every rebuild.",
    ts("runtime", "planGroundedPage"), web("grounded::PageBrief::resolve")),
  entry("web/model-layout", "Structured page planner", "host", "Select one model and set a token limit. Authorize the purpose, hints and identifiers for its endpoint.",
    ts("provider-ai-sdk", "createPagePlanner"), web("grounded::PageBrief::plan_with_chat", "planning")),
  entry("web/service-layout", "Eve service page planner", "network", "Bind caller authentication and a dedicated planner agent. Pass the running provider's pagePlanner() to the compiler.",
    ts("plugin-runtime-eve", "createEveRuntime")),
  entry("page-cache/memory", "In-process public pages", "local", "Bind public content only. Bypass shared caches on private requests.",
    ts("runtime", "createMemoryPageStore"), web("page::MemoryPageStore", "page")),
  entry("page-cache/sqlite", "SQLite public pages", "local", "Select a compatible namespace and a lock-capable filesystem.",
    ts("runtime", "createSqlitePageStore"), web("page::SqlitePageStore", "sqlite")),
  entry("page-edge/cloudflare", "Cloudflare tagged pages", "network", "Configure bypass rules and grant only zone-scoped cache purge.",
    ts("deploy-cloudflare", "createCloudflarePageEdge")),
  entry("page-edge/vercel", "Vercel tagged pages", "network", "Bind the foreground purge bridge in the correct project.",
    ts("deploy-vercel", "createVercelPageEdge")),
  contract("page-edge/custom", "Public page edge driver", "Implement tag publication, private bypass and purge delivery.",
    web("page::PageEdge", "page")),
  entry("images/cloudflare", "Cloudflare Images", "network", "Configure the permitted source and transformation policy.",
    ts("deploy-cloudflare", "cloudflareImages")),
  entry("images/vercel", "Vercel image optimization", "network", "Configure allowed sources and reviewed image sizes.",
    ts("deploy-vercel", "vercelImages")),
  contract("images/custom", "Image transformation driver", "Supply the public asset transformation policy and implementation.",
    ts("runtime", "imageProvider"), web("assets::ImageProvider", "page")),
  entry("publish/directory", "Static directory staging", "local", "Stage a reviewed file table from either language in a separate build directory.",
    ts("deploy-node", "stageStaticDocuments")),
  entry("publish/vercel", "Vercel Build Output staging", "local", "Stage reviewed public files locally. Deployment is separate.",
    ts("deploy-vercel", "stageStaticDocuments")),
]);

/** Filters can narrow a binding. They never change the selected language or load an SDK. */
export function listHostProviders(query = "", filter: HostFilter = {}): readonly HostProvider[] {
  const words = query.toLowerCase().trim().split(/\s+/);
  return providers.flatMap(item => {
    if (filter.local && item.access !== "local") return [];
    const bindings = item.bindings.filter(b => filter.host === undefined || b.host === filter.host);
    if (!bindings.length) return [];
    const haystack = [item.id, item.name, ...bindings.flatMap(b => [b.module, b.symbol])].join(" ").toLowerCase();
    if (!words.every(word => haystack.includes(word))) return [];
    return [Object.freeze({ ...item, bindings: Object.freeze(bindings) })];
  });
}

export function resolveHostProvider(id: string, filter: HostFilter = {}): HostProvider {
  const item = listHostProviders("", filter).find(provider => provider.id === id);
  if (!item) throw new Error("No matching host binding. Check the ID and host with 0 integrations providers.");
  return item;
}
