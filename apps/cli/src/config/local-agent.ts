/** Project the local agent selected by the effective ever.yml into its own factory. */
import { AgentProviderRef } from "@ever-zero/core";
import type { DiscoveredPlugin, PluginContext } from "@ever-zero/kernel";
import type { EverYml } from "../ever-yml.js";
import { SERVER_BASE_URL_ENV, SERVER_PROVIDER_ALIAS, SERVER_PROVIDER_PACKAGE } from "../local-ai-offer.js";
import { makeOfflineAgent } from "../offline-agent.js";

const LOCAL_KEY = "LOCAL_AI_API_KEY";

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function endpoint(value: unknown): URL | undefined {
  if (typeof value !== "string" || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return undefined;
  if (url.username || url.password || url.search || url.hash) return undefined;
  return url;
}

/** Missing selection leaves normal discovery alone. An inactive selection stays offline. */
export function localAgentForBoot(config: EverYml) {
  const agent = record(config.agent);
  const provider = agent.provider ?? record(config.model).provider ?? config.model;
  if (provider !== SERVER_PROVIDER_ALIAS && provider !== SERVER_PROVIDER_PACKAGE) return undefined;

  const local = record(agent.local);
  const pin = process.env[SERVER_BASE_URL_ENV]?.trim() || undefined;
  const url = endpoint(local.baseURL ?? pin ?? (local.enabled === true ? "http://127.0.0.1:11434/v1" : undefined));
  const offline = /^(1|true|yes|on)$/i.test(process.env.EVER_AGENT_OFFLINE?.trim() ?? "");
  const keyed = agent.secretRef !== undefined;
  // A project may choose a keyless loopback server. Only the operator can choose where a key goes.
  const allowed = !keyed || (agent.secretRef === LOCAL_KEY && url !== undefined && url.href === endpoint(pin)?.href);
  const active = !offline && local.enabled !== false && allowed && url !== undefined;
  const options = {
    provider: SERVER_PROVIDER_ALIAS,
    ...(agent.model !== undefined ? { model: agent.model } : {}),
    ...(agent.routing !== undefined ? { routing: agent.routing } : {}),
    ...(agent.repair !== undefined ? { repair: agent.repair } : {}),
    ...(keyed ? { secretRef: LOCAL_KEY } : {}),
    local: {
      baseURL: url?.href,
      ...(local.enabled !== undefined ? { enabled: local.enabled } : {}),
      ...(local.modelIdFormat !== undefined ? { modelIdFormat: local.modelIdFormat } : {}),
    },
  };

  function bind(candidate: DiscoveredPlugin): DiscoveredPlugin {
    if (candidate.name !== SERVER_PROVIDER_PACKAGE || candidate.manifest.name !== candidate.name) return candidate;
    return {
      ...candidate,
      async load() {
        // Keep manifest validation, lazy loading, singleton lifetime and the kernel's own grants.
        const plugin = await candidate.load();
        if (plugin.name !== candidate.name) throw new Error("Unexpected local provider");
        const provides = (plugin.provides ?? []).map((reg) => {
          if (reg.ref.id !== AgentProviderRef.id) return reg;
          const factory = reg.impl;
          return {
            ...reg,
            impl(ctx: PluginContext) {
              if (!active || !ctx.grant.net.includes(url.hostname)) return makeOfflineAgent();
              if (keyed && !candidate.manifest.needs?.secrets?.includes(LOCAL_KEY)) return makeOfflineAgent();
              if (typeof factory !== "function") throw new Error("Local agent factory missing");
              return factory({
                ...ctx,
                agent: options,
                mode: "online",
                ...(keyed ? { secret: requiredKey(ctx) } : {}),
              });
            },
          };
        });
        return { ...plugin, provides };
      },
    };
  }
  return { provider: SERVER_PROVIDER_ALIAS, bind };
}

/** A denied or missing credential must not turn a protected call into an anonymous one. */
function requiredKey(ctx: PluginContext) {
  const handle = ctx.grant.secret(LOCAL_KEY);
  return {
    name: handle.name,
    async resolve() {
      const value = await handle.resolve();
      if (!value?.trim()) throw new Error("The requested local model credential is unavailable.");
      return value;
    },
  };
}
