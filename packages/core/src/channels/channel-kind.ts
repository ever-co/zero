/**
 * 038 channel seam — the pluggable channel KIND contribution SHAPE + reply projection.
 * @ever-zero/core · packages/core/src/channels/channel-kind.ts
 *
 * Owns the generic transport-shape types a channel kind registers (via the plugin-owned
 * `ChannelKindPoint`): `ChannelKindName` ("http" | "chat-webhook" | "scheduled", TRANSPORT SHAPES
 * only), `HttpMethod`, the `ChannelReply` projection, and the `ChannelKind` interface (manifest +
 * non-empty authStrategies + optional mount/verify + normalize + replier). Many kinds accumulate;
 * all run. `verify` runs BEFORE `normalize` and rejects bad/missing signatures or replayed
 * timestamps (FR-004). Vendored from the authoritative spec contract
 * `docs/specs/038-channels/contracts/channels.ts` (that copy is authoritative).
 *
 * FR/CON: FR-003 (kinds register as contributions), FR-004 (verify before normalize),
 *   FR-012 (the three generic kinds are transport shapes only); Constitution P8 (everything
 *   swappable behind a typed seam; no built-in product), P5 (content is data), P7 (reply is the
 *   same structured Output), P3 (deterministic-at-projection reply).
 *   Interface-only — NO messaging-product / guest-runtime name (CON-001, native-generic band).
 */

import type { Output } from "../agent/output.js";
import type { InboundMessage } from "./inbound-message.js";
import type { ChannelManifest } from "./manifest.js";
import type { AuthStrategy } from "./auth.js";

/** The generic, shipped channel kinds — TRANSPORT SHAPES only (FR-012). Plugins MAY add more. */
export type ChannelKindName = "http" | "chat-webhook" | "scheduled";

/** HTTP verbs an http/chat-webhook channel may accept (irrelevant for `scheduled`). */
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * How a kind projects a reply back out: inline (http) or out-of-band (chat-webhook) (FR-007).
 *
 * TODO(038 reply-modality, T048): the SIGNAL a kind uses to choose its reply MODALITY — a human
 *   rendering vs. an agent Markdown/JSON payload — is an open [NEEDS CLARIFICATION] (spec Clarifications
 *   / plan "Complexity & Risks"). The reply is ALWAYS the SAME structured `Output` (P7), projected
 *   bi-modally; only the audience-selection signal (the kind's caller, an `Accept`-style hint, or the
 *   sender's `kind`) is unresolved. Today a kind projects whatever `Output` it is handed; the modality
 *   selection is deferred (no field is added speculatively).
 */
export interface ChannelReply {
  /** Send the handled, gated `Output` back. For http: the response body; else out-of-band. */
  reply(output: Output): Promise<void> | void;
  /** Optional streaming projection for kinds whose transport supports it. */
  stream?(output: Output): AsyncIterable<unknown>;
}

/**
 * One pluggable transport shape, registered via `ChannelKindPoint`. The three generic kinds
 * (http, chat-webhook, scheduled) are `ChannelKind`s; per-product channels are additional
 * contributions from opt-in plugins. Many accumulate; all run.
 */
export interface ChannelKind {
  /** A `ChannelKindName` for the generics; NEVER a product name in the core. */
  readonly name: string;
  /** Accepted verbs (http/chat-webhook); default ["POST"]. */
  readonly methods?: readonly HttpMethod[];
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
