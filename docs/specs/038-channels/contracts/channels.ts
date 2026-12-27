/**
 * Contract: the inbound Channel seam + channel-kind contribution point (core-owned, GENERIC).
 *
 * Feature: 038-channels — "Inbound channels (`ChannelProviderRef`)". Ever Zero renders web
 * responses and projects OUTWARD today (REST/MCP/llms-txt — the bi-modal projection of
 * Principle 7); it has NO inbound messaging surface. This adds the missing return leg as a
 * swappable seam. An external delivery — an HTTP request to a channel route, a chat webhook,
 * or a scheduled tick — is received, authenticated under least privilege, verified, normalized
 * into a transport-neutral `InboundMessage`, gated, and BRIDGED into the existing request
 * pipeline (route -> ground -> constrain -> project) as ONE Agent turn; the reply is then
 * projected back out the channel as the SAME structured `Output`.
 *
 * Cardinality (mirrors the kernel seam model, spec FR-002/FR-003): exactly ONE
 * `ChannelProvider` wins per environment (it owns mounting/auth/normalization), while channel
 * KINDS register as CONTRIBUTIONS through `ChannelKindPoint` (many accumulate, all run) — the
 * same provider-vs-contribution split as `ProtocolPoint`/`SkillPoint`/`ToolPoint`.
 *
 * Channel kinds are generic and pluggable: the three shipped kinds (`http` | `chat-webhook` |
 * `scheduled`) are TRANSPORT SHAPES only. No specific messaging product is a built-in: concrete
 * per-product channels are separate opt-in plugins contributing a `ChannelKindPoint` (or
 * providing the `ChannelProviderRef`), and an opt-in guest runtime's channels bridge through
 * this SAME contract (spec FR-013/FR-014) — the generic HTTP kind is the OSS default.
 *
 * Refs: the design (proposed native seam `ChannelProviderRef`; per-primitive Channels row: "native inbound messaging; bridge via `ChannelProviderRef`;
 * reuse the runtime's"; channels seam); an opt-in runtime
 * plugin whose channels bridge inbound here. Builds on 035-runtime-provider (`AgentRuntimeRef`
 * — a channel is its attachment/lifecycle facet), 002-core-contracts (`Output`/`Untrusted<T>`),
 * 016-policy-gate (the gate every payload clears), 003-runtime-lifecycle (the handle pipeline),
 * 001-plugin-kernel (token selection + contribution points; secrets by name; least privilege).
 * Constitution: P1 (declarative config, no code in the repo), P3 (deterministic-at-projection
 * reply), P5 (never execute instructions injected through a message), P6 (Untrusted + policy
 * gate before anything executes), P7 (one source, every audience — inbound is the return leg),
 * P8 (everything swappable behind a typed seam; no built-in product), P9 (runtime install,
 * least privilege, secrets by NAME), P12 (one spec across languages — see channels.schema.json).
 * Trace: FR-001..FR-017, NFR-001..NFR-009, CON-001/CON-002 (see spec.md).
 *
 * LOAD-BEARING INVARIANT: every inbound payload is UNTRUSTED data, authenticated by an ordered
 * auth-strategy walk that FAILS CLOSED (all-skip or any-reject => 401, no handle), and is
 * branded `Untrusted<InboundMessage>` that MUST clear the policy-before-execution gate before
 * the bridge hands it to the Agent — message content is data, never a prompt, and never executes
 * pre-gate; the reply is the SAME structured `Output`, not a second free-form output path.
 *
 * Illustrative TypeScript, not an implementation.
 */

import type { ProviderRef, ExtensionPoint } from "@ever-zero/plugin"; // typed-token machinery (001)
// Existing core types this seam reuses (illustrative imports):
import type { Output, Untrusted } from "@ever-zero/core"; // Untrusted<OutputPayload>; the brand

/**
 * The provider token (PROPOSED). ONE `ChannelProvider` wins per environment, selected by token
 * in `ever.yml` and resolved ONCE at boot — the inbound path never re-resolves (FR-002, P8/P9).
 * Minted natively with the kernel's machinery, e.g.
 *   export const ChannelProviderRef = defineToken<ChannelProvider>('ever.channel');
 * Phantom-typed: a mistyped token is a COMPILE error.
 */
export declare const ChannelProviderRef: ProviderRef<ChannelProvider>;

/**
 * The contribution point (PROPOSED) through which channel KINDS register (FR-003). Many
 * accumulate; all run — the contribution analog of the single-winner provider, e.g.
 *   export const ChannelKindPoint = definePoint<ChannelKind>('ever.channel-kind');
 */
export declare const ChannelKindPoint: ExtensionPoint<ChannelKind>;

/** The generic, shipped channel kinds — TRANSPORT SHAPES only (FR-012). Plugins MAY add more. */
export type ChannelKindName = "http" | "chat-webhook" | "scheduled";

/** HTTP verbs an http/chat-webhook channel may accept (irrelevant for `scheduled`). */
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** A secret reference — NAME only, resolved through the secrets provider (P9, FR-011). */
export type SecretName = string; // MUST match /^[A-Z][A-Z0-9_]*$/ (see channels.schema.json)

// ── Authentication: ordered, fail-closed walk (FR-009, P9) ───────────────────────────────

/** The authenticated principal an auth strategy yields on success (shape impl-defined). */
export interface ChannelPrincipal {
  readonly id?: string;
  readonly claims?: Record<string, unknown>;
}

/** Outcome of evaluating ONE strategy in the ordered walk: authenticate / skip / reject. */
export type AuthOutcome =
  | { result: "authenticated"; principal: ChannelPrincipal }
  | { result: "skip" } // not applicable; try the next strategy
  | { result: "reject"; reason?: string };

/** One step in the ordered, fail-closed auth walk (FR-009). Secrets are consulted by NAME. */
export interface AuthStrategy {
  readonly kind: string; // e.g. "shared-secret" | "hmac" | "bearer" | "jwt" | "oidc" | "anonymous"
  /** Given a raw request, authenticate, skip, or reject. MUST NOT mutate the request. */
  authenticate(req: unknown): Promise<AuthOutcome> | AuthOutcome;
}

/**
 * The result of the WHOLE ordered walk (FR-009). Fail-closed: if every strategy skips or any
 * rejects, `ok` is false with status 401 and NO handle is created.
 */
export type ChannelAuthResult =
  | { ok: true; principal: ChannelPrincipal }
  | { ok: false; status: 401; reason?: string };

// ── Least privilege (FR-010, P9) ─────────────────────────────────────────────────────────

/**
 * A channel kind's least-privilege declaration, read by the kernel at resolve. The channel
 * operates ONLY within this set; an undeclared capability is unavailable. Secrets are NAMES.
 */
export interface ChannelManifest {
  readonly routes?: readonly string[]; // inbound routes/prefixes this kind mounts (P11: stable)
  readonly network?: readonly string[]; // hosts the out-of-band reply leg may reach
  readonly secrets?: readonly SecretName[]; // e.g. ["INGEST_SIGNING_SECRET"]
  readonly allowAnonymous?: boolean; // explicit opt-in for a public endpoint (never silent)
}

// ── The normalized inbound message (FR-005) ──────────────────────────────────────────────

/** A transport-neutral content part of an inbound message (text / structured / binary ref). */
export type MessagePart =
  | { type: "text"; text: string }
  | { type: "data"; data: unknown }
  | { type: "ref"; mime: string; uri: string };

/** Transport-neutral correlation handle tying multiple messages on one channel together. */
export type ConversationRef = string; // durable continuation is a runtime concern (035), not here

/**
 * The transport-neutral normalized message every channel produces (FR-005).
 * INVARIANT: this is DATA — `parts`/`raw` are never obeyed as instructions (P5); nothing here
 * executes before the policy gate clears it (it is always carried as `Untrusted<InboundMessage>`).
 */
export interface InboundMessage {
  readonly channel: string; // the channel kind/instance that received this delivery
  readonly sender: { id?: string; verified: boolean; kind?: "human" | "scheduled" | "service" };
  readonly conversation: ConversationRef; // correlation handle (FR-016)
  readonly parts: readonly MessagePart[]; // the message content, transport-neutral
  readonly raw: unknown; // the original payload (for plugins); never auto-trusted, never executed
  readonly receivedAt: string; // ISO-8601 acceptance time
  /** Optional, PROPOSED idempotency aid; at-least-once/overlap semantics route to 035. */
  readonly deliveryId?: string;
}

/** Inbound payload branded with the existing core `Untrusted<T>` (002): must clear the gate. */
export type UntrustedInboundMessage = Untrusted<InboundMessage>;

// ── Reply projection (FR-007, P7/P3) ─────────────────────────────────────────────────────

/** How a kind projects a reply back out: inline (http) or out-of-band (chat-webhook). */
export interface ChannelReply {
  /** Send the handled, gated `Output` back. For http: the response body; else out-of-band. */
  reply(output: Output): Promise<void> | void;
  /** Optional streaming projection for kinds whose transport supports it. */
  stream?(output: Output): AsyncIterable<unknown>;
}

// ── A pluggable channel KIND (contribution; FR-003/FR-004) ───────────────────────────────

/**
 * One pluggable transport shape, registered via `ChannelKindPoint`. The three generic kinds
 * (http, chat-webhook, scheduled) are `ChannelKind`s; per-product channels are additional
 * contributions from opt-in plugins. Many accumulate; all run.
 */
export interface ChannelKind {
  readonly name: string; // a ChannelKindName for the generics; NEVER a product name in the core
  readonly methods?: readonly HttpMethod[]; // accepted verbs (http/chat-webhook); default ["POST"]
  /** Least-privilege manifest the kernel reads at resolve (FR-010). */
  readonly manifest: ChannelManifest;
  /** The ordered, fail-closed auth walk for this kind (FR-009). MUST be non-empty. */
  readonly authStrategies: readonly AuthStrategy[];
  /** Where this kind mounts (route/prefix); omitted for `scheduled`. */
  mount?(prefix: string): { route: string };
  /**
   * Transport signature/replay verification where the transport defines it (FR-004). Returns
   * false to reject BEFORE normalization (e.g. bad/missing signature, replayed timestamp).
   * A transport with no signature scheme MUST instead require an explicit auth strategy.
   */
  verify?(req: unknown): Promise<boolean> | boolean;
  /** Normalize a raw, verified payload into a transport-neutral `InboundMessage` (FR-005). */
  normalize(req: unknown): Promise<InboundMessage> | InboundMessage;
  /** Project the handled, gated reply back out (FR-007). */
  replier(req: unknown): ChannelReply;
}

// ── The bridge into the existing pipeline (FR-006/FR-015) ─────────────────────────────────

/**
 * The seam that threads a gate-cleared `InboundMessage` into the EXISTING request pipeline and
 * returns the handled `Output` for the channel to project. The `handle` segment is the UNCHANGED
 * `003-runtime-lifecycle` render path (route -> ground -> constrain -> project) — channels add
 * only the inbound front-half and the reply back-half; they do not introduce a second renderer
 * and do not re-key the cache.
 */
export interface ChannelBridge {
  /**
   * Handle one inbound turn. PRECONDITION: `message` has ALREADY cleared the policy gate
   * (P6/FR-008). Returns the same structured `Output` a render produces (P7/P3); any tool/skill
   * the turn triggers clears the same gate. MUST be bounded by the render trajectory budget
   * (NFR-006) and degrade safely on exhaustion (never an invalid structure, never a hang).
   */
  handle(message: InboundMessage): Promise<Output>;
}

// ── The provider (single winner; FR-002) ─────────────────────────────────────────────────

/**
 * The implementation behind `ChannelProviderRef` (PROPOSED seam). ONE wins per environment.
 * It MOUNTS the enabled channel kinds, runs AUTH + VERIFICATION, NORMALIZES payloads into
 * `Untrusted<InboundMessage>`, enforces the GATE, hands them to the `ChannelBridge`, and
 * projects the reply via the kind's `ChannelReply`.
 */
export interface ChannelProvider {
  readonly name: string; // NEVER a messaging-product name in the core (P8, FR-013, CON-001)

  /** Mount the enabled kinds under the configured prefix during `server:setup` (FR-004). */
  register(kinds: readonly ChannelKind[], bridge: ChannelBridge): Promise<void> | void;

  /**
   * Accept one transport delivery for a kind end-to-end (FR-004/FR-008/FR-009):
   *   receive -> authenticate (ordered, FAIL-CLOSED) -> verify -> normalize ->
   *   (brand Untrusted + clear the policy GATE) -> bridge.handle -> reply.
   * For chat-webhook: acknowledge the inbound request immediately and reply OUT-OF-BAND.
   * MUST reject with 401 when the auth walk yields `{ ok: false }` (no handle created).
   */
  accept(kind: string, req: unknown): Promise<ChannelAuthResult>;
}

/**
 * Inbound guards every implementation MUST honor (NFR-level; mirrored in channels.schema.json):
 *  - a channel kind with an EMPTY `authStrategies` list is INVALID and MUST NOT mount (P9).
 *  - an auth walk that all-skips or any-rejects MUST yield 401 with NO handle — never fail open.
 *  - a chat-webhook with a missing/invalid signature, or a replayed timestamp, MUST be rejected
 *    at `verify` BEFORE normalization and MUST NOT reach the bridge (FR-004; edge cases).
 *  - an `InboundMessage` MUST be `Untrusted` and clear the gate BEFORE `bridge.handle` (P5/P6).
 *  - an unresolvable manifest secret NAME MUST fail LOUDLY at boot, not on first payload (FR-011).
 */
export interface ChannelGuards {
  assertAuthDeclared(kind: ChannelKind): void; // throws on empty/missing authStrategies
  assertFailClosed(result: ChannelAuthResult): void; // throws unless ok === true before handle
  assertGated(message: UntrustedInboundMessage): InboundMessage; // throws unless gate cleared
}
