/** 065 FR-006. Optional managed token exchange and verified MCP event delivery. */
import { getTokenResponse, type GetAuthHeaders } from "@vercel/connect";
import {
  experimental_verifyMcpEvent, Experimental_McpEventVerificationError, experimental_subscribe,
  experimental_getSubscription, experimental_unsubscribe, type Experimental_McpSubscription,
} from "@vercel/connect/mcp";
import { bindSubscription, type WatchOptions } from "./watch.js";
import { bindAccount, identifier, type AccountOptions } from "./account.js";
import type { EventVerifier } from "./events.js";

export interface ConnectAccount extends Omit<AccountOptions, "issue"> {
  /** Connector UID and installation recorded by the trusted host after authorization. */
  readonly connector: string;
  readonly installation: string;
  readonly scopes: readonly string[];
  /** A deployment can use its own workload identity or an explicit server-owned adapter. */
  readonly getAuthHeaders?: GetAuthHeaders;
  /** A verified mapping from the application principal to the provider's user ID. */
  readonly userId?: string;
}

function settings(options: ConnectAccount) {
  const { connector, installation, userId, getAuthHeaders } = options;
  const scopes = [...new Set(options.scopes)];
  if (!identifier(connector) || !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(connector) ||
      !identifier(installation) || installation === "*" || !scopes.length ||
      !scopes.every(scope => identifier(scope) && !/\s/.test(scope) && !scope.includes("*")) ||
      (options.mode === "caller" ? !identifier(userId) : userId !== undefined)) {
    throw new TypeError("Invalid connector scope");
  }
  return { connector, installation, userId, getAuthHeaders, scopes };
}

/** Require installation-aware connectors with a verifiable external subject. */
export function bindConnectAccount(options: ConnectAccount) {
  const { connector, installation, userId, getAuthHeaders, scopes } = settings(options);
  // The SDK cache does not include our authorization generation. Bypass it for each new exchange.
  return bindAccount({
    ...options,
    async issue(binding, { signal }) {
      if (signal.aborted) return;
      const response = await getTokenResponse(connector, {
        subject: binding.mode === "caller" ? { type: "user", id: userId! } : { type: "app" },
        installationId: installation, scopes: [...scopes], validityBufferMs: 5000,
      }, { forceRefresh: true, ...(getAuthHeaders ? { getAuthHeaders } : {}) });
      if (signal.aborted || response.connector?.uid !== connector || response.installationId !== installation ||
          response.externalSubject !== binding.account) return;
      return {
        account: binding.account, generation: binding.generation,
        token: response.token, expiresAt: response.expiresAt,
      };
    },
  });
}

export interface ConnectReceiver {
  readonly url: string;
  readonly ownerId: string;
  readonly projectId: string;
  readonly environment: string;
  readonly customEnvironmentId?: string;
}

/** Bind the original public path and deployment. Discard saved context, metadata and diagnostics. */
export function connectEvents(options: ConnectReceiver): EventVerifier {
  const { url, ownerId, projectId, environment, customEnvironmentId } = options;
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" || url !== endpoint.origin + endpoint.pathname ||
      ![ownerId, projectId, environment].every(s => identifier(s) && !s.includes("*")) ||
      (customEnvironmentId !== undefined && !/^env_[a-zA-Z0-9_-]+$/.test(customEnvironmentId))) {
    throw new TypeError("Invalid connector receiver");
  }
  return async request => {
    if (request.url !== url) return;
    try {
      const delivery = await experimental_verifyMcpEvent(request, {
        path: endpoint.pathname, ownerId, projectId, environment,
        ...(customEnvironmentId ? { customEnvironmentId } : {}),
      });
      const address = {
        source: delivery.source.connectorId, subscription: delivery.subscriptionId, delivery: delivery.deliveryId,
      };
      if ("event" in delivery) {
        const { name, eventId, data } = delivery.event;
        return { ...address, kind: "event", topic: name, event: eventId, data };
      }
      return { ...address, kind: delivery.control.type };
    } catch (error) {
      if (error instanceof Experimental_McpEventVerificationError && error.code === "invalid_delivery") return;
      throw new Error("Event verification unavailable");
    }
  };
}

export interface ConnectWatch extends Omit<WatchOptions, "owner" | "provider"> {
  readonly account: ConnectAccount;
  readonly projectId: string;
  readonly environment: string;
  /** Reviewed, JSON-serializable filter arguments. Change requestKey when changing the filter. */
  readonly filter: Readonly<Record<string, unknown>>;
}

/** Optional experimental event API. Only the exact saved subject can inspect or stop a watch. */
export function bindConnectSubscription(config: ConnectWatch) {
  const { source, projectId, environment, topic, url, ttlMs } = config;
  const { connector, installation, scopes, userId, getAuthHeaders } = settings(config.account);
  const subject = userId ? { type: "user" as const, id: userId } : { type: "app" as const };
  const path = new URL(url).pathname;
  const filter = JSON.stringify(config.filter);
  if (!identifier(projectId) || !identifier(environment) || !filter?.startsWith("{") ||
      new TextEncoder().encode(filter).length > 16_384) throw new TypeError("Invalid subscription filter");

  function checked(result: Experimental_McpSubscription, id?: string) {
    if ((id !== undefined && result.id !== id) || result.connectorId !== source ||
        result.projectId !== projectId || result.environment !== environment || result.name !== topic ||
        result.destination.path !== path || result.subject.type !== subject.type ||
        (result.subject.type === "user" && (result.subject.id !== userId || result.subject.issuer !== undefined ||
          result.subject.experimental_idp !== undefined))) throw new Error("Subscription scope changed");
    return result;
  }

  return bindSubscription({
    ...config, owner: config.account,
    authorize: async request => await config.account.current(request.owner) === true && await config.authorize(request),
    provider: {
      async run(request, key, signal) {
        const options = { signal, timeout: 10_000, ...(getAuthHeaders ? { getAuthHeaders } : {}) };
        let result: Experimental_McpSubscription;
        if (request.action === "start") {
          result = checked(await experimental_subscribe(connector, {
            tokenParams: { subject, installationId: installation, scopes }, destination: { path },
            name: topic, arguments: JSON.parse(filter), ttlMs, idempotencyKey: key,
          }, options));
        } else {
          const lookup = { id: request.subscription, expectedSubject: subject };
          result = checked(await experimental_getSubscription(connector, lookup, options), request.subscription);
          if (request.action === "stop") {
            if (await config.account.current(request.owner) !== true || await config.authorize(request) !== true) {
              throw new Error("Account changed");
            }
            result = checked(await experimental_unsubscribe(connector, lookup, options), request.subscription);
          }
        }
        return {
          subscription: result.id, state: result.status,
          ...(result.cleanupStatus ? { cleanup: result.cleanupStatus } : {}),
        };
      },
    },
  });
}
