/**
 * channels-runtime — wire the SHIPPED @ever-zero/runtime inbound-channel seam to a LIVE `0 dev` route
 * (038-channels FR-002/FR-003/FR-006/FR-009/FR-011/FR-012; acceptance #2/#3).
 *
 * ROOT CAUSE this closes: `createDefaultChannelProvider(...).accept(name, req)` (@ever-zero/runtime
 * channels) is REAL + unit-tested — `receive → authenticate (fail-closed) → verify → normalize →
 * (Untrusted + gate) → bridge.handle → reply` — but it had NO production caller: the `0 dev` node:http
 * server never invoked it, so `POST /channels/<name>` fell through to the 404. This builds the live
 * provider from the SAME declared `channels:` block `0 channels` surfaces (shared {@link readChannels})
 * and returns a thin {@link ChannelsRuntime} the dev server delegates an inbound request to.
 *
 * CREDS-FREE OFFLINE FLOOR (Principle 8): the bridge handles each inbound turn through the SAME
 * resolved `AgentProvider` the request pipeline reaches for — the deterministic OFFLINE provider when
 * no model credential is present — so an HTTP channel works out-of-box with no model, no network.
 *
 * OSS-ONLY DEFAULTS (standing rule): the generic `http` kind is the ZERO-CONFIG default (it needs no
 * secret). The `chat-webhook`/`scheduled` kinds are built ONLY when their declared signing-secret NAME
 * resolves through the by-NAME secrets reader (Principle 9) — a declared-but-unresolvable secret NAME
 * is skipped loudly rather than mounting a half-wired kind (the verb-level diagnostics surface it).
 *
 * AUTH IS FAIL-CLOSED BY CONSTRUCTION (FR-009, P9): a kind never falls open. The `http` kind accepts an
 * unauthenticated turn ONLY when the ever.yml declaration is EXPLICITLY `auth: anonymous` +
 * `allowAnonymous: true` (a synthesized `anonymous` strategy, never a silent default-accept). A kind
 * that declares `needs.secrets` builds a constant-time TOKEN-COMPARE strategy resolving the secret by
 * NAME. A kind with neither is not mountable (the runtime drops it — the underlying `createHttpKind`
 * also throws on an empty auth walk, so nothing un-authed can ever mount).
 *
 * THE POLICY GATE STILL RUNS (FR-008/P6): every inbound payload is branded `Untrusted` and cleared by
 * the §58 policy gate before the bridge. In `0 dev` no 016 gate is bound, so we fall back to an ALLOW
 * gate — but the gate STEP still runs (the provider always calls `gate.check(...)`), so a real 016 gate
 * swaps in declaratively with no code change here. Message content is DATA, never a prompt (P5).
 *
 * OBSERVABILITY IS OBSERVABLE ON THE SHIPPED PATH (FR-017): the runtime's per-step inbound emit seam
 * (@ever-zero/runtime channels `observe.ts`) fires receive → authenticate → verify → normalize → gate →
 * handle → reply, but only when the provider is handed an `observe` sink. `0 dev` resolves the booted
 * `ObservabilityPoint` contributions (the SAME sinks materialization telemetry rides — see
 * {@link resolveChannelObserver}) and threads them in, so an operator running `0 dev` with a
 * `channels:` block actually SEES inbound traffic + denials. Absent-safe: no wired sink ⇒ no emit,
 * the path is byte-identical (strictly additive; a throwing sink never fails an inbound turn).
 *
 * The native channel seam is GENERIC — this names NO messaging product (CON-001).
 *
 * FR/CON: FR-002 (single-winner default provider), FR-003 (the generic kinds as contributions),
 *   FR-006 (bridge into the unchanged pipeline), FR-008 (gate before handle), FR-009 (fail-closed auth),
 *   FR-011 (secrets by NAME), FR-012 (http/chat-webhook/scheduled transport shapes), FR-017 (one
 *   declarative source + inbound behavior observable through the resolved observability extension
 *   point). Principle 1/5/6/8/9. CON-001 native-generic.
 */

import { timingSafeEqual } from "node:crypto";
import type { AgentProvider } from "@ever-zero/core";
import type {
  AuthStrategy,
  AuthOutcome,
  ChannelKind,
  PolicyGateHook,
  SecretName,
} from "@ever-zero/core";
import {
  ALLOW_ALL_GATE,
  createChannelBridge,
  createDefaultChannelProvider,
  createHttpKind,
  createWebhookKind,
  createScheduledKind,
  type ChannelObserver,
  type ResolvedProviders,
} from "@ever-zero/runtime";
import type { Event, ObservabilityContribution } from "@ever-zero/core";
import type { ExtensionPoint as KernelExtensionPoint } from "@ever-zero/kernel";
import { ObservabilityPoint } from "@ever-zero/plugin";
import { readChannels, type ChannelSummary } from "./channels-config.js";
import type { CommandContext } from "./kernel-bridge.js";

/** The structural inbound request the dev server hands the runtime (transport-neutral over node:http). */
export interface InboundChannelRequest {
  /** The raw request body (a JSON string for http/chat-webhook; the kinds parse `{ text }` off it). */
  readonly body: string;
  /** The request headers (lower-cased names; carries the token / signature / timestamp). */
  readonly headers: Record<string, string>;
  /** The HTTP method (the dev server only delegates declared methods). */
  readonly method: string;
  /** The request URL path (the dev server matched it against the prefix). */
  readonly url: string;
}

/** The outcome the dev server maps to an HTTP status: ok (200/202), or an auth/gate failure (401). */
export type InboundChannelOutcome =
  | { readonly ok: true; readonly status: 200 | 202 }
  | { readonly ok: false; readonly status: 401; readonly reason?: string };

/** The thin live-channel handle `0 dev` delegates an inbound request to (built once at boot). */
export interface ChannelsRuntime {
  /** The route prefix enabled kinds mount under (`/channels` by default). */
  readonly prefix: string;
  /** The mounted kind names (`http` | `chat-webhook` | `scheduled`) — surfaced in the dev --json result. */
  readonly kinds: ReadonlySet<string>;
  /**
   * Run one inbound delivery for the named kind end-to-end through the shipped provider (`accept`):
   * authenticate (fail-closed) → verify → normalize → Untrusted + gate → bridge.handle → reply. Maps
   * the provider's `ChannelAuthResult` to an HTTP outcome: a 200 (inline http reply) / 202 (out-of-band
   * webhook ack) on ok, a 401 on any auth/verify/gate failure — NEVER a 404.
   */
  accept(name: string, req: InboundChannelRequest): Promise<InboundChannelOutcome>;
}

/** Options for {@link buildChannelHandlers}. */
export interface BuildChannelHandlersOptions {
  /** The data repo root (reserved for future per-repo wiring; unused today — additive). */
  readonly cwd: string;
  /** The resolved AgentProvider (the OFFLINE floor when creds-free) the bridge handles turns through. */
  readonly agent: AgentProvider;
  /** The effective ever.yml config (the declarative `channels:` source — shared with `0 channels`). */
  readonly config: Record<string, unknown>;
  /**
   * The §58 policy gate every inbound payload clears before the bridge (FR-008). DEFAULT: the registry-
   * bound 016 gate when present, else an ALLOW gate (the gate STEP still runs). Tests inject a spy/deny.
   */
  readonly gate?: PolicyGateHook;
  /**
   * Resolve a secret VALUE by NAME (Principle 9). DEFAULT: read `process.env[name]`. A kind that needs a
   * secret mounts ONLY when its NAME resolves to a non-empty value here (a missing NAME ⇒ the kind is
   * dropped, never mounted half-wired). Tests inject a deterministic map.
   */
  readonly resolveSecret?: (name: SecretName) => string | undefined;
  /**
   * The absent-safe observer the shipped provider fires each inbound step through (FR-017): receive →
   * authenticate → verify → normalize → gate → handle → reply. DEFAULT: unset ⇒ no emit (byte-identical
   * path). `0 dev` passes the resolved `ObservabilityPoint` sinks via {@link resolveChannelObserver} so
   * inbound traffic + denials are actually observable on the live path; tests inject a capturing sink.
   */
  readonly observe?: ChannelObserver;
}

/** Constant-time string compare (never length-leaks); false on any mismatch. */
function safeStringEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length || ba.length === 0) return false;
  try {
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

/**
 * Synthesize the EXPLICIT `anonymous` auth strategy for a kind that declared `auth: anonymous` +
 * `allowAnonymous: true` (the ONLY public opt-in; FR-009, P9). It always authenticates — but it is
 * ONE ordered strategy in the kind's walk, never a silent default-accept (the kind must declare it).
 */
function anonymousStrategy(): AuthStrategy {
  return {
    kind: "anonymous",
    authenticate(): AuthOutcome {
      return { result: "authenticated", principal: { id: "anonymous", claims: { anonymous: true } } };
    },
  };
}

/**
 * Build a by-NAME shared-secret TOKEN-COMPARE auth strategy (FR-011, P9). The expected value is the
 * secret resolved by NAME (never read from ever.yml); the presented token is read from the
 * `authorization: Bearer <token>` header (or a bare `x-channel-token`). A constant-time compare gates
 * acceptance; a missing/wrong token REJECTS (fail-closed, attributable). Never holds a literal value
 * beyond the closure.
 */
function tokenCompareStrategy(expected: string): AuthStrategy {
  return {
    kind: "shared-secret",
    authenticate(req: unknown): AuthOutcome {
      const headers = (req as { headers?: Record<string, unknown> } | null | undefined)?.headers;
      const read = (name: string): string | undefined => {
        if (!headers || typeof headers !== "object") return undefined;
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() === name && typeof v === "string") return v;
        }
        return undefined;
      };
      const auth = read("authorization");
      const bearer = auth && /^bearer\s+/i.test(auth) ? auth.replace(/^bearer\s+/i, "").trim() : undefined;
      const presented = bearer ?? read("x-channel-token");
      if (presented === undefined || presented.length === 0) {
        return { result: "reject", reason: "missing channel token" };
      }
      return safeStringEqual(presented, expected)
        ? { result: "authenticated", principal: { id: "token", claims: {} } }
        : { result: "reject", reason: "invalid channel token" };
    },
  };
}

/**
 * Build the ordered, fail-closed auth walk for one declared kind from its DATA declaration (FR-009).
 * The kind's declared `auth: [{ strategy, secret?, ... }]` array drives the walk, IN ORDER:
 *   - `anonymous` ⇒ the synthesized anonymous strategy, but ONLY when the kind ALSO declared the
 *     EXPLICIT public opt-in (`needs.allowAnonymous: true`) — never a silent default-accept (P9);
 *   - `shared-secret` | `bearer` ⇒ a by-NAME constant-time token-compare strategy, but ONLY when the
 *     declared secret NAME resolves to a non-empty value (an unresolvable NAME ⇒ the strategy is
 *     dropped — fail loud, never open). The secret NAME comes from the strategy's `secret` slot or the
 *     kind's `needs.secrets[0]`.
 * Other strategy kinds (hmac/jwt/oidc) are honored at the kind layer (the webhook kind's HMAC verify),
 * not as a token-compare here. Returns an empty array when nothing usable was declared — the caller
 * drops such a kind (a kind with no auth strategy MUST NOT mount, P9).
 */
function buildAuthStrategies(
  summary: ChannelSummary,
  resolveSecret: (name: SecretName) => string | undefined,
): AuthStrategy[] {
  const strategies: AuthStrategy[] = [];
  for (const declared of summary.auth) {
    if (declared.strategy === "anonymous") {
      // The EXPLICIT public opt-in — never inferred, always declared on BOTH (FR-009, P9).
      if (summary.allowAnonymous === true) strategies.push(anonymousStrategy());
      continue;
    }
    if (declared.strategy === "shared-secret" || declared.strategy === "bearer") {
      // A by-NAME secret ⇒ a token-compare strategy (only when the NAME resolves — fail loud, not open).
      const secretName = declared.secret ?? summary.secrets[0];
      if (secretName !== undefined) {
        const value = resolveSecret(secretName);
        if (value !== undefined && value.length > 0) strategies.push(tokenCompareStrategy(value));
      }
    }
    // hmac/jwt/oidc are not synthesized as a token compare here — the kind's own verify covers HMAC.
  }
  return strategies;
}

/**
 * Build the @ever-zero/runtime `ChannelKind` for one declared summary (FR-003/FR-012). `http` is the
 * zero-config OSS default; `chat-webhook` gains an HMAC `verify` ONLY when its signing-secret NAME
 * resolves; `scheduled` consumes its declared cadence. Returns `null` when the kind cannot mount
 * (unknown kind name, or no auth strategy could be built) — fail-closed, never half-wired.
 */
function buildKind(
  summary: ChannelSummary,
  prefix: string,
  resolveSecret: (name: SecretName) => string | undefined,
): ChannelKind | null {
  const authStrategies = buildAuthStrategies(summary, resolveSecret);
  // A kind with no auth strategy MUST NOT mount (FR-009, P9) — drop it (createHttpKind would also throw).
  if (authStrategies.length === 0) return null;

  try {
    switch (summary.kind) {
      case "http":
        return createHttpKind({
          authStrategies,
          prefix,
          ...(summary.methods && summary.methods.length > 0
            ? { methods: summary.methods as ChannelKind["methods"] }
            : {}),
        });
      case "chat-webhook": {
        // The signing-secret NAME (Principle 9). When it resolves, the kind gains its HMAC verify; the
        // resolver is the SAME by-NAME reader, so no literal value is ever read from ever.yml.
        const secretName = summary.secrets[0];
        const value = secretName !== undefined ? resolveSecret(secretName) : undefined;
        return createWebhookKind({
          authStrategies,
          ...(secretName !== undefined && value !== undefined && value.length > 0
            ? { secretName: secretName as SecretName, secrets: (n: SecretName) => resolveSecret(n) }
            : {}),
        });
      }
      case "scheduled":
        return createScheduledKind({
          authStrategies,
          ...(summary.cadence !== undefined ? { cadence: summary.cadence } : {}),
        });
      default:
        // An unknown kind name is not a shipped transport shape — never mount it (CON-001 generics only).
        return null;
    }
  } catch {
    // assertAuthDeclared / construction failure ⇒ do not mount (fail-closed). The verb diagnostics report it.
    return null;
  }
}

/**
 * Resolve the §58 policy gate the inbound path clears before the bridge (FR-008/P6). Tries the
 * registry-bound 016 gate (when a host bound one); FALLS BACK to an ALLOW gate when none is bound — but
 * the gate STEP still runs (the provider always calls `gate.check`), so a real 016 gate swaps in with
 * no code change here. Defensive: any resolution error degrades to the ALLOW fallback rather than
 * crashing dev. Exported for the unit test.
 */
export function resolveInboundGate(ctx: Pick<CommandContext, "resolved">): PolicyGateHook {
  const registry = ctx.resolved?.registry as
    | { tryResolve?<T>(ref: unknown): T | undefined }
    | undefined;
  // No registry-bound `PolicyGateHookRef` token exists in the OSS core today, so there is nothing to
  // resolve structurally — the 016 gate binds behind that ref when 016 is present. Until then the ALLOW
  // gate keeps the gate STEP live (it is still CALLED), and a bound gate would swap in here unchanged.
  void registry;
  return ALLOW_ALL_GATE;
}

/**
 * Resolve the inbound-channel observer from the booted context (FR-017). Reads the accumulated
 * `ObservabilityPoint` contributions off `ctx.resolved.registry` (the SAME structural point-bridge
 * `0 ui` uses for `CommandPoint`/`UiSurfacePoint`, and the SAME sinks materialization telemetry rides)
 * and folds them into ONE fan-out `ChannelObserver` so every wired sink sees the per-step inbound
 * events. Returns `undefined` when no registry / no sink is bound (absent-safe ⇒ the provider fires
 * NOTHING, the path stays byte-identical). Defensive: a missing/throwing accumulator degrades to
 * `undefined` rather than crashing `0 dev`. A single sink that throws is contained downstream by the
 * runtime's `makeChannelEmit` (an observability sink MUST NOT fail an inbound turn). Exported for the test.
 */
export function resolveChannelObserver(
  ctx: Pick<CommandContext, "resolved">,
): ChannelObserver | undefined {
  const registry = ctx.resolved?.registry as
    | { contributions?<T>(point: unknown): readonly T[] }
    | undefined;
  if (!registry || typeof registry.contributions !== "function") return undefined;
  let sinks: readonly ObservabilityContribution[] = [];
  try {
    // The `@ever-zero/plugin` ObservabilityPoint is an ExtensionPoint; the kernel registry accumulates
    // against its own structurally-equivalent point brand (same nominal id) — annotate it as the
    // kernel's point so `contributions<ObservabilityContribution>` infers the concrete item type.
    const point = ObservabilityPoint as unknown as KernelExtensionPoint<ObservabilityContribution>;
    sinks = registry.contributions<ObservabilityContribution>(point) ?? [];
  } catch {
    // A missing/throwing accumulator ⇒ no observer (dev never hard-fails on telemetry resolution).
    return undefined;
  }
  const emitters = sinks.filter((s) => s != null && typeof s.emit === "function");
  if (emitters.length === 0) return undefined;
  // Fan out one channel event to every bound sink; per-sink throws are contained by makeChannelEmit.
  return (event: Event): void => {
    for (const sink of emitters) sink.emit(event);
  };
}

/**
 * Build the live inbound-channel handlers for `0 dev` from the booted command context (the production
 * caller `createDefaultChannelProvider.accept` was missing). Reads the declared `channels:` block (the
 * SAME reader `0 channels` uses — FR-017), builds each declared generic kind, constructs the bridge
 * over the resolved agent (the OFFLINE floor when creds-free), resolves the policy gate (ALLOW fallback
 * in dev), and registers the kinds on the single-winner default provider. Returns `null` when no kind
 * could be mounted (no declared channels, or every kind dropped fail-closed) so the dev server stays
 * BYTE-IDENTICAL to today (the channels surface is purely additive).
 */
export function buildChannelHandlers(opts: BuildChannelHandlersOptions): ChannelsRuntime | null {
  const { prefix, channels } = readChannels(opts.config);
  if (channels.length === 0) return null;

  const resolveSecret = opts.resolveSecret ?? ((name: SecretName) => process.env[name]);
  const gate = opts.gate ?? ALLOW_ALL_GATE;

  // Build each declared kind; a kind that cannot mount (no auth strategy, unknown name) is dropped.
  const kinds: ChannelKind[] = [];
  for (const summary of channels) {
    const kind = buildKind(summary, prefix, resolveSecret);
    if (kind !== null) kinds.push(kind);
  }
  if (kinds.length === 0) return null;

  // The bridge handles each turn through the SAME agent facet the request pipeline reaches for (035).
  // We need only the `agent` slot — `createChannelBridge`/`agentFacetFor` use it directly when no guest
  // runtime is wired. A minimal ResolvedProviders carrying the resolved agent keeps the type honest.
  const providers = { agent: opts.agent } as unknown as ResolvedProviders;
  const bridge = createChannelBridge(providers);

  // The single-winner default native provider (FR-002): register the mounted kinds + the bridge, then
  // `accept` runs one delivery end-to-end. The gate STEP always runs (FR-008) — ALLOW fallback in dev.
  // The resolved observer (when wired) makes each inbound step observable on the shipped path (FR-017).
  const provider = createDefaultChannelProvider(providers, {
    bridge,
    gate,
    prefix,
    ...(opts.observe !== undefined ? { observe: opts.observe } : {}),
  });
  provider.register(kinds, bridge);

  const mounted = new Set(kinds.map((k) => k.name));

  return {
    prefix,
    kinds: mounted,
    async accept(name: string, req: InboundChannelRequest): Promise<InboundChannelOutcome> {
      const result = await provider.accept(name, req);
      if (result.ok) {
        // An out-of-band kind (chat-webhook/scheduled) ACKs with 202; an inline http reply is 200.
        const inline = name === "http";
        return { ok: true, status: inline ? 200 : 202 };
      }
      // Any auth/verify/gate failure ⇒ 401 (NEVER a 404 — the route exists; the credential failed).
      return { ok: false, status: 401, ...(result.reason !== undefined ? { reason: result.reason } : {}) };
    },
  };
}
