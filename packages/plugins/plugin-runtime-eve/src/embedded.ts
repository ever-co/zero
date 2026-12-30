/** 073 FR-004–005. Optional embedded service runtime. Keep host credentials off browser bundles. */
import { createAgent, type Agent, type AgentConfig } from "eve/experimental/agent/browser";
import { indexedDb, kv, memory, type KvOptions, type SessionStorage } from "eve/experimental/agent/storage";
import {
  defineDynamic, type DynamicContext, type DynamicToolSet, type Occurrence,
} from "eve/tools";

export interface EmbeddedOptions {
  readonly records: SessionStorage;
  readonly storage?: KvOptions;
  /** Use individual writes when the configured adapter lacks safe batching. */
  readonly singleWrites?: boolean;
}

export type LocalOptions = { readonly local: "memory" } | { readonly local: "indexeddb"; readonly name: string };

export function embeddedAgent(config: AgentConfig, options: EmbeddedOptions | LocalOptions): Agent {
  const agent = { ...config, defaultTools: config.defaultTools ?? false };
  if ("local" in options) {
    if (options.local === "memory") return createAgent(agent, { storage: memory() });
    if (options.local !== "indexeddb" || typeof options.name !== "string" ||
        !/^[a-zA-Z0-9._-]{1,128}$/.test(options.name)) throw new TypeError("Invalid local session namespace");
    return createAgent(agent, { storage: indexedDb("ever-zero-" + options.name) });
  }
  const { records } = options;
  const store: SessionStorage = options.singleWrites ? {
    get: key => records.get(key),
    cas: (key, version, value) => records.cas(key, version, value),
    list: prefix => records.list(prefix),
    delete: key => records.delete(key),
    close: () => records.close?.(),
  } : records;
  return createAgent(agent, {
    storage: kv(store, options.storage),
  });
}

export interface SessionGrant {
  /** Opaque caller scope, distinct for every tenant and principal. */
  readonly scope: string;
  readonly revision: string;
  readonly names: readonly string[];
}
export interface SessionOffer {
  readonly tools: DynamicToolSet;
  readonly authorize: (context: DynamicContext) => Promise<SessionGrant | null> | SessionGrant | null;
  readonly discover: (scope: string, operation: Occurrence) => Promise<readonly string[]>;
}

function names(values: readonly string[]) {
  if (!Array.isArray(values) || values.length > 64 || values.some(v =>
    typeof v !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(v) || Object.hasOwn(Object.prototype, v)))
    throw new TypeError("Invalid tool set");
  return new Set(values);
}

/** Cache discovery metadata only. Tool executors still enforce their own effect grants. */
export function sessionOffer({ tools, authorize, discover }: SessionOffer): ReturnType<typeof defineDynamic> {
  const entries = new Map(Object.entries(tools));
  names([...entries.keys()]);
  return defineDynamic(async context => {
    const grant = await authorize(context);
    if (!grant) return null;
    const { scope, revision } = grant;
    if ([scope, revision].some(v => typeof v !== "string" || !v.trim() || v.length > 256))
      throw new TypeError("Invalid tool scope");
    const allowed = names(grant.names);
    if (!allowed.size) return null;
    const found = names(await context.memo(["tools", scope, revision], async operation =>
      [...names(await discover(scope, operation))]));
    const active = [...entries].filter(([key]) => allowed.has(key) && found.has(key));
    return active.length ? Object.fromEntries(active) : null;
  });
}
