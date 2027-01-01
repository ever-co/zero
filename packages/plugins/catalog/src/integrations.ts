/**
 * Optional integrations (057 FR-001). IDs and published service endpoints only.
 * No generated code, credentials, registry downloads or provider dependencies.
 */
export type IntegrationKind = "channel" | "connection" | "extension" | "instrumentation" | "memory" | "tool";

export interface Integration {
  readonly id: string;
  readonly kind: IntegrationKind;
  readonly name: string;
  readonly installation: "registry" | "web-template" | "source" | "configure";
  readonly mcp?: string;
  readonly source?: string;
}

const entries: readonly (readonly [string, string, string?])[] = [
  ["channel/assistant-ui", "assistant-ui", "https://github.com/assistant-ui/assistant-ui"],
  ["channel/blooio", "Blooio"],
  ["channel/chat-sdk-agentphone", "AgentPhone"],
  ["channel/chat-sdk-beeper", "Beeper"],
  ["channel/chat-sdk-dial", "Dial"],
  ["channel/chat-sdk-gchat", "Google Chat"],
  ["channel/chat-sdk-gmail", "Gmail"],
  ["channel/chat-sdk-inkbox", "Inkbox"],
  ["channel/chat-sdk-kapso", "Kapso"],
  ["channel/chat-sdk-lark", "Lark / Feishu"],
  ["channel/chat-sdk-liveblocks", "Liveblocks"],
  ["channel/chat-sdk-messenger", "Messenger"],
  ["channel/chat-sdk-novu", "Novu"],
  ["channel/chat-sdk-resend", "Resend"],
  ["channel/chat-sdk-sendblue", "Sendblue"],
  ["channel/chat-sdk-velt", "Velt"],
  ["channel/chat-sdk-whatsapp", "WhatsApp"],
  ["channel/chat-sdk-x", "X"],
  ["channel/chat-sdk-zernio", "Zernio"],
  ["channel/discord", "Discord"],
  ["channel/github", "GitHub"],
  ["channel/linear", "Linear Agent"],
  ["channel/linq", "Linq"],
  ["channel/photon-imessage", "Photon"],
  ["channel/slack", "Slack"],
  ["channel/teams", "Microsoft Teams"],
  ["channel/telegram", "Telegram"],
  ["channel/twilio", "Twilio"],
  ["channel/web", "Web Chat"],
  ["connection/agentcard", "Agentcard", "https://mcp.agentcard.sh/mcp"],
  ["connection/airtable", "Airtable", "https://mcp.airtable.com/mcp"],
  ["connection/attio", "Attio", "https://mcp.attio.com/mcp"],
  ["connection/bitly", "Bitly", "https://api-ssl.bitly.com/v4/mcp"],
  ["connection/brex", "Brex", "https://api.brex.com/mcp"],
  ["connection/brightdata", "Bright Data", "https://mcp.brightdata.com/mcp?tools=search_engine,web_fetch"],
  ["connection/browser-use", "Browser Use", "https://api.browser-use.com/v3/mcp"],
  ["connection/candid", "Candid", "https://mcp.candid.org/mcp"],
  ["connection/clickhouse", "ClickHouse", "https://mcp.clickhouse.cloud/mcp"],
  ["connection/cloudflare", "Cloudflare", "https://mcp.cloudflare.com/mcp"],
  ["connection/cloudinary", "Cloudinary", "https://asset-management.mcp.cloudinary.com/mcp"],
  ["connection/coda", "Coda", "https://coda.io/apis/mcp"],
  ["connection/context", "context.dev", "https://mcp.context.dev/mcp"],
  ["connection/context7", "Context7", "https://mcp.context7.com/mcp"],
  ["connection/datadog", "Datadog", "https://mcp.datadoghq.com/v1/mcp"],
  ["connection/dataforseo", "DataForSEO", "https://mcp.dataforseo.com/v3/mcp"],
  ["connection/egnyte", "Egnyte", "https://mcp-server.egnyte.com/mcp"],
  ["connection/embat", "Embat", "https://tellme.embat.io/mcp"],
  ["connection/exa", "Exa", "https://mcp.exa.ai/mcp?tools=web_search_exa,web_fetch_exa"],
  ["connection/firecrawl", "Firecrawl", "https://mcp.firecrawl.dev/v2/mcp"],
  ["connection/fireflies", "Fireflies", "https://api.fireflies.ai/mcp"],
  ["connection/flora", "FLORA", "https://agents.flora.ai/mcp"],
  ["connection/fly", "Fly.io", "https://mcp.fly.io"],
  ["connection/gitlab", "GitLab", "https://gitlab.com/api/v4/mcp"],
  ["connection/honeycomb", "Honeycomb", "https://mcp.honeycomb.io/mcp"],
  ["connection/hugging-face", "Hugging Face", "https://huggingface.co/mcp?login&gradio=none"],
  ["connection/incident-io", "incident.io", "https://mcp.incident.io/mcp"],
  ["connection/inkbox", "Inkbox", "https://inkbox.ai/mcp/vercel"],
  ["connection/jira", "Jira", "https://mcp.atlassian.com/v2/mcp"],
  ["connection/keenable", "Keenable", "https://api.keenable.ai/mcp"],
  ["connection/klaviyo", "Klaviyo", "https://mcp.klaviyo.com/mcp"],
  ["connection/linear", "Linear", "https://mcp.linear.app/mcp"],
  ["connection/local-falcon", "Local Falcon", "https://mcp.localfalcon.com"],
  ["connection/make", "Make", "https://mcp.make.com/v2"],
  ["connection/manufact", "Manufact", "https://mcp.manufact.com/mcp"],
  ["connection/mem0", "Mem0", "https://mcp.mem0.ai/mcp"],
  ["connection/miro", "Miro", "https://mcp.miro.com/"],
  ["connection/mixpanel", "Mixpanel", "https://mcp.mixpanel.com/mcp"],
  ["connection/natural", "Natural", "https://mcp.natural.com"],
  ["connection/neon", "Neon", "https://mcp.neon.tech/mcp"],
  ["connection/netlify", "Netlify", "https://mcp.netlify.com/mcp"],
  ["connection/notion", "Notion", "https://mcp.notion.com/mcp"],
  ["connection/oreilly", "O'Reilly", "https://api.oreilly.com/api/content-discovery/v1/mcp/"],
  ["connection/parallel", "Parallel", "https://mcp.parallel.ai/mcp?tools=web_search,web_fetch"],
  ["connection/planetscale", "PlanetScale", "https://mcp.pscale.dev/mcp/planetscale"],
  ["connection/posthog", "PostHog", "https://mcp.posthog.com/mcp"],
  ["connection/postman", "Postman", "https://mcp.postman.com/minimal"],
  ["connection/razorpay", "Razorpay", "https://mcp.razorpay.com/mcp"],
  ["connection/resend", "Resend", "https://mcp.resend.com/mcp"],
  ["connection/sanity", "Sanity", "https://mcp.sanity.io"],
  ["connection/search1api", "Search1API", "https://mcp.search1api.com/mcp"],
  ["connection/sent", "Sent", "https://mcp.sent.dm/mcp"],
  ["connection/sentry", "Sentry", "https://mcp.sentry.dev/mcp"],
  ["connection/shopify", "Shopify", "https://{shop}.myshopify.com/api/ucp/mcp"],
  ["connection/similarweb", "Similarweb", "https://mcp.similarweb.com"],
  ["connection/specstream", "SpecStream", "https://api.specstream.ai/mcp"],
  ["connection/stacktree", "Stacktree", "https://api.stacktr.ee/mcp"],
  ["connection/stripe", "Stripe", "https://mcp.stripe.com"],
  ["connection/supabase", "Supabase", "https://mcp.supabase.com/mcp"],
  ["connection/tavily", "Tavily", "https://mcp.tavily.com/mcp"],
  ["connection/ticket-tailor", "Ticket Tailor", "https://mcp.tickettailor.ai/mcp"],
  ["connection/ticktick", "TickTick", "https://mcp.ticktick.com"],
  ["connection/tinybird", "Tinybird", "https://mcp.tinybird.co"],
  ["connection/tinyfish", "TinyFish", "https://agent.tinyfish.ai/mcp"],
  ["connection/todoist", "Todoist", "https://ai.todoist.net/mcp"],
  ["connection/upstash", "Upstash", "https://mcp.upstash.com/mcp"],
  ["connection/vercel", "Vercel", "https://mcp.vercel.com"],
  ["connection/waydock", "Waydock", "https://mcp.waydock.ai/mcp"],
  ["connection/webflow", "Webflow", "https://mcp.webflow.com/mcp"],
  ["connection/wix", "Wix", "https://mcp.wix.com/mcp"],
  ["connection/zapier", "Zapier", "https://mcp.zapier.com/api/v1/connect"],
  ["connection/zomato", "Zomato", "https://mcp-server.zomato.com/mcp"],
  ["extension/agent-browser", "agent-browser"],
  ["extension/agent-desktop", "agent-desktop"],
  ["extension/blitzreels", "BlitzReels"],
  ["extension/board", "Vercel Board"],
  ["extension/browserbase", "Browserbase"],
  ["extension/code", "Code"],
  ["extension/github-tools", "GitHub Tools"],
  ["extension/jetty", "Jetty"],
  ["extension/kernel", "KERNEL"],
  ["extension/link", "Link"],
  ["extension/mux-video", "Mux Video", "https://github.com/muxinc/mux-video-agent"],
  ["extension/nimble", "Nimble"],
  ["extension/sanity-context", "Sanity Context"],
  ["extension/self-improvement", "Self-Improvement"],
  ["instrumentation/arize", "Arize"],
  ["instrumentation/braintrust", "Braintrust"],
  ["instrumentation/datadog", "Datadog"],
  ["instrumentation/honeycomb", "Honeycomb"],
  ["instrumentation/jaeger", "Jaeger"],
  ["instrumentation/laminar", "Laminar"],
  ["instrumentation/langfuse", "Langfuse"],
  ["instrumentation/langsmith", "LangSmith"],
  ["instrumentation/oodle", "Oodle"],
  ["instrumentation/posthog", "PostHog"],
  ["instrumentation/raindrop", "Raindrop"],
  ["instrumentation/sentry", "Sentry"],
  ["memory/arcana", "Kybernesis Arcana"],
  ["memory/claude-mem", "claude-mem"],
  ["memory/file", "File memory"],
  ["memory/hindsight", "Hindsight"],
  ["memory/memanto", "Memanto"],
  ["memory/memco", "memco"],
  ["memory/supermemory", "Supermemory"],
  ["memory/upstash-agentkit", "Upstash AgentKit"],
];

const integrations = Object.freeze(entries.map(([id, name, url]): Integration => {
  const kind = id.split("/")[0] as IntegrationKind;
  if (kind === "connection") {
    return Object.freeze({ id, name, kind, installation: "registry", mcp: url });
  }
  if (url) {
    return Object.freeze({ id, name, kind, installation: kind === "channel" ? "web-template" : "source", source: url });
  }
  return Object.freeze({ id, name, kind, installation: "registry" });
}));

// Additional provider capabilities are separate from the public directory.
// Web variants and source-editing extensions need project-level setup and review.
const extras: readonly (readonly [string, string, "registry" | "configure"])[] = [
  ["channel/recall", "Recall.ai", "registry"],
  ["channel/web-sign-in-with-vercel", "Web Chat (Sign in with Vercel)", "configure"],
  ["channel/web-tanstack", "Web Chat (TanStack Start)", "configure"],
  ["eve/self-modification", "Self-modification", "configure"],
  ["experimental/self-modification", "Self-modification (Experimental)", "configure"],
  ["tool/agent", "Agent", "registry"],
  ["tool/ask_question", "Ask Question", "registry"],
  ["tool/bash", "Bash", "registry"],
  ["tool/edit_file", "Edit File", "registry"],
  ["tool/glob", "Glob", "registry"],
  ["tool/grep", "Grep", "registry"],
  ["tool/no_reply", "No Reply", "registry"],
  ["tool/read_file", "Read File", "registry"],
  ["tool/sleep", "Sleep", "registry"],
  ["tool/web_fetch", "Web Fetch", "registry"],
  ["tool/web_search", "Web Search", "registry"],
  ["tool/write_file", "Write File", "registry"],
];

const complete = Object.freeze([...integrations, ...extras.map(([id, name, installation]): Integration => {
  const kind = id.startsWith("channel/") ? "channel" : id.startsWith("tool/") ? "tool" : "extension";
  return Object.freeze({ id, name, kind, installation });
})]);

/** Exact, case-sensitive identifiers. Never forward a user-supplied URL to an installer. */
export function resolveIntegration(id: string): Integration {
  const item = complete.find((entry) => entry.id === id);
  if (!item) throw new Error("Unknown integration. Use the full category/name from 0 integrations list.");
  return item;
}

export function listIntegrations(query = "", options: { readonly all?: boolean } = {}): readonly Integration[] {
  const needle = query.trim().toLowerCase();
  return (options.all ? complete : integrations).filter(({ id, name }) => (id + " " + name).toLowerCase().includes(needle));
}

/** Resolve a trusted endpoint. A store name can supply one DNS label, never a URL or path. */
export function integrationEndpoint(id: string, shop?: string): URL {
  const { mcp } = resolveIntegration(id);
  if (!mcp) throw new Error("A connection ID is required.");
  if (!mcp.includes("{shop}")) return new URL(mcp);
  if (!shop || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(shop)) {
    throw new Error("This connection requires a shop slug.");
  }
  return new URL(mcp.replace("{shop}", shop));
}
