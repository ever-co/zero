/**
 * Shared LOCAL structural mirror of the 038 channel contract shapes, for the offline channel
 * fixtures (T006). @ever-zero/runtime · packages/runtime/test/fixtures/channels/_types.ts
 *
 * Role: the concrete `InboundMessage` / `AuthStrategy` / `AuthOutcome` SHAPES are minted into
 * @ever-zero/core in a LATER unit (U4) and are not yet exported, so these fixtures carry a minimal LOCAL
 * structural mirror of the authoritative contract (`docs/specs/038-channels/contracts/channels.ts`
 * is authoritative) so they compile and are import-resolvable NOW. When U4 lands the real exports,
 * the U6-U8 tests that consume these fixtures may re-type against `@ever-zero/core` directly — the data
 * here is already shaped to match (this is a structural superset/subset, never a fork).
 *
 * Creds-free / offline-deterministic; native-generic — NO messaging-product / guest-runtime name.
 * FR/CON: FR-005 (transport-neutral InboundMessage), FR-009 (AuthStrategy/AuthOutcome). CON-001.
 */

/** A transport-neutral content part of an inbound message (mirror of the contract `MessagePart`). */
export type MessagePart =
  | { type: "text"; text: string }
  | { type: "data"; data: unknown }
  | { type: "ref"; mime: string; uri: string };

/** The transport-neutral normalized message (mirror of the contract `InboundMessage`). */
export interface InboundMessage {
  readonly channel: string;
  readonly sender: { id?: string; verified: boolean; kind?: "human" | "scheduled" | "service" };
  readonly conversation: string;
  readonly parts: readonly MessagePart[];
  readonly raw: unknown;
  readonly receivedAt: string;
  readonly deliveryId?: string;
}

/** The authenticated principal a strategy yields (mirror of `ChannelPrincipal`). */
export interface ChannelPrincipal {
  readonly id?: string;
  readonly claims?: Record<string, unknown>;
}

/** Outcome of evaluating ONE strategy in the ordered walk (mirror of `AuthOutcome`). */
export type AuthOutcome =
  | { result: "authenticated"; principal: ChannelPrincipal }
  | { result: "skip" }
  | { result: "reject"; reason?: string };

/** One step in the ordered, fail-closed auth walk (mirror of `AuthStrategy`). */
export interface AuthStrategy {
  readonly kind: string;
  authenticate(req: unknown): Promise<AuthOutcome> | AuthOutcome;
}

/** A minimal raw HTTP-ish request the generic kinds normalize over (`req: unknown` in the contract). */
export interface RawRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}
