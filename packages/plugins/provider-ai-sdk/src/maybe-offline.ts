/**
 * @ever-zero/provider-ai-sdk · maybe-offline.ts — the credential-aware AgentProvider selector.
 *
 * Wraps BOTH the real {@link AiSdkAgent} and the deterministic {@link OfflineAgent} behind ONE
 * `AgentProvider` (generate/stream). At first use it probes the gateway credential ONCE (the same
 * by-name {@link SecretHandle} resolution the real path uses, plus the ambient `AI_GATEWAY_API_KEY`
 * env when no handle grants a value); the decision is memoized so the request path never re-decides
 * (§75.3):
 *
 *   - credential PRESENT  → delegate to {@link AiSdkAgent} (the real AI SDK path, UNCHANGED);
 *   - credential ABSENT   → delegate to {@link OfflineAgent} (deterministic, schema-valid dev output).
 *
 * This is what makes the framework demoable CREDS-FREE: a checkout with no secret still renders `0`,
 * the examples, and the console end-to-end; a deployment WITH a secret behaves exactly as before.
 *
 * It is strictly ADDITIVE: the real Agent + every existing export is intact. The offline path is
 * reached ONLY when no credential resolves, so adding it cannot change any credentialed deployment.
 *
 * ENV GATE / override: the selection auto-detects from the credential. Two explicit overrides exist
 * for operators + tests (both default to AUTO, i.e. current behavior):
 *   - `mode: "auto" | "online" | "offline"` on {@link MaybeOfflineDeps} (programmatic), and
 *   - the `EVER_AGENT_OFFLINE` env var (`1`/`true` ⇒ force offline; `0`/`false` ⇒ force online),
 * read only when `mode` is unset/"auto". Forcing ONLINE with no credential preserves the prior
 * fail-loud behavior (a real call then surfaces the typical gateway/secret error).
 */

import type { AgentProvider, GenOpts, Prompt, Output, Delta } from "./tokens.js";
import { AiSdkAgent, type AgentDeps } from "./agent.js";
import { OfflineAgent, type OfflineAgentDeps } from "./offline.js";
import { resolveGatewayKey, type SecretHandle } from "./secrets.js";

/** Explicit selection override. `"auto"` (default) decides from the resolved credential. */
export type AgentMode = "auto" | "online" | "offline";

/** Boot deps for {@link MaybeOfflineAgent}: the real Agent's deps plus an optional mode override. */
export interface MaybeOfflineDeps extends AgentDeps {
  /**
   * Explicit selection override (defaults to `"auto"`): force `"online"` (always the real path) or
   * `"offline"` (always deterministic), or `"auto"` to decide from the resolved credential. When
   * unset, the `EVER_AGENT_OFFLINE` env var is consulted as a secondary override (see file docs).
   */
  mode?: AgentMode;
  /**
   * OPTIONAL deps forwarded to the {@link OfflineAgent} when the offline path is taken (e.g. a host
   * fixture `synthesize`). The shared `config` + `startSpan` are inherited from {@link AgentDeps};
   * anything here overrides/augments them for the offline Agent only.
   */
  offline?: Partial<OfflineAgentDeps>;
  /**
   * Seam for the ambient-credential probe (defaults to reading `process.env.AI_GATEWAY_API_KEY`).
   * Injected only by tests so they need not mutate the real environment.
   */
  readEnv?: (name: string) => string | undefined;
  /**
   * OPTIONAL name of the ambient ENV VAR consulted (after the by-name handle) when deciding the
   * online/offline path. Defaults to `AI_GATEWAY_API_KEY` (the Vercel-gateway default, UNCHANGED
   * behavior). A SIBLING provider names its own var here (e.g. `OPENROUTER_API_KEY`,
   * `ANTHROPIC_API_KEY`) so the credential-aware selector probes the RIGHT ambient credential
   * without cross-reading the gateway's. Additive — absent ⇒ the prior default.
   */
  ambientCredentialEnv?: string;
}

/** Read an env var via the injected reader or `process.env` (no throw if `process` is absent). */
function envRead(deps: MaybeOfflineDeps, name: string): string | undefined {
  if (deps.readEnv) return deps.readEnv(name);
  try {
    return typeof process !== "undefined" ? process.env?.[name] : undefined;
  } catch {
    return undefined;
  }
}

/** Parse the `EVER_AGENT_OFFLINE` override env into a forced mode, or `undefined` (no override). */
function envForcedMode(deps: MaybeOfflineDeps): AgentMode | undefined {
  const raw = envRead(deps, "EVER_AGENT_OFFLINE");
  if (raw === undefined) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "1" || v === "true" || v === "yes" || v === "on") return "offline";
  if (v === "0" || v === "false" || v === "no" || v === "off") return "online";
  return undefined;
}

/**
 * The credential-aware AgentProvider. Decides ONCE (memoized) whether to run the real
 * {@link AiSdkAgent} or the deterministic {@link OfflineAgent}, then delegates every call. Satisfies
 * the SAME vendor-free contract, so a host/kernel binds it exactly like the plain Agent.
 */
export class MaybeOfflineAgent implements AgentProvider {
  #delegate: AgentProvider | undefined;
  #deciding: Promise<AgentProvider> | undefined;

  constructor(private readonly deps: MaybeOfflineDeps) {}

  /** Resolve (and memoize) the delegate Agent based on mode + credential presence. */
  async #resolve(): Promise<AgentProvider> {
    if (this.#delegate) return this.#delegate;
    if (!this.#deciding) this.#deciding = this.#decide();
    this.#delegate = await this.#deciding;
    return this.#delegate;
  }

  async #decide(): Promise<AgentProvider> {
    const mode = this.deps.mode ?? envForcedMode(this.deps) ?? "auto";
    if (mode === "online") return new AiSdkAgent(this.deps);
    if (mode === "offline") return this.#makeOffline();

    // AUTO: probe the credential exactly once (by-name handle, then ambient env). A resolvable key
    // ⇒ the real path; nothing resolvable ⇒ the deterministic offline path (creds-free demo).
    const present = await this.#hasCredential();
    return present ? new AiSdkAgent(this.deps) : this.#makeOffline();
  }

  /** True when a non-empty gateway credential resolves from the handle OR the ambient env. */
  async #hasCredential(): Promise<boolean> {
    const fromHandle = await resolveGatewayKey(this.deps.secret as SecretHandle);
    if (fromHandle) return true;
    // The ambient env var is the gateway default unless a sibling provider named its own (additive).
    const ambientName = this.deps.ambientCredentialEnv ?? "AI_GATEWAY_API_KEY";
    const fromEnv = envRead(this.deps, ambientName);
    return typeof fromEnv === "string" && fromEnv.trim().length > 0;
  }

  /** Build the deterministic offline Agent from the shared deps + any offline-only overrides. */
  #makeOffline(): OfflineAgent {
    const base: OfflineAgentDeps = {
      config: this.deps.config,
      ...(this.deps.startSpan ? { startSpan: this.deps.startSpan } : {}),
    };
    return new OfflineAgent({ ...base, ...this.deps.offline });
  }

  async generate(p: Prompt, o?: GenOpts): Promise<Output> {
    return (await this.#resolve()).generate(p, o);
  }

  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
    const self = this;
    return {
      async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
        const delegate = await self.#resolve();
        yield* delegate.stream(p, o);
      },
    };
  }
}
