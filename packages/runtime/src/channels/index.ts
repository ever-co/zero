/**
 * 038 channels — the @ever-zero/runtime inbound-bridge subsystem barrel + the default `ChannelProvider`.
 * @ever-zero/runtime · packages/runtime/src/channels/index.ts
 *
 * Re-exports the concrete inbound surface @ever-zero/runtime contributes for the native channel seam — the
 * `ChannelBridge` that threads a gate-cleared `InboundMessage` through the UNCHANGED 003 pipeline
 * (route -> ground -> constrain -> project) via the active runtime's agent facet, the gate-before-
 * handle wrapper (`gate-inbound.ts`), the ordered, FAIL-CLOSED auth walk (`auth-walk.ts`), the
 * absent-safe observability seam (`observe.ts`), and the three GENERIC transport kinds
 * (`kinds/{http,webhook,scheduled}.ts`). It also exposes the DEFAULT `ChannelProvider` bound (by the
 * kernel) to `ChannelProviderRef`: ONE provider wins per environment; it MOUNTS the enabled kinds and
 * `accept`s one delivery end-to-end:
 *   receive -> authenticate (ordered, FAIL-CLOSED) -> verify -> normalize ->
 *   (brand Untrusted + clear the policy GATE) -> bridge.handle -> reply.
 *
 * Imports ONLY the @ever-zero/core channel seam + the existing pipeline — NO messaging product, NO guest
 * runtime, NO inbound web framework (the kinds are structural over `req: unknown`).
 *
 * SEAM NOTE (009; T039): channels are the INBOUND return leg — they RECEIVE a delivery, normalize it,
 *   gate it, and bridge it into the pipeline. They are DISTINCT from the OUTWARD interface protocols
 *   (009: the REST / MCP / llms-txt projections) which EMIT the one source to every audience (P7).
 *   An MCP server exposed as OUTPUT is an outward protocol, NOT a channel; do not conflate the two.
 *   The boundary stays native-generic (no product/framework named — CON-001).
 *
 * FR/CON: FR-002 (single-winner default provider), FR-003 (the three generic kinds as contributions),
 *   FR-006 / FR-015 (bridge into the existing pipeline), FR-013 (product-free surface);
 *   CON-001 (native-generic — no product name), NFR-002 (no new transport dependency).
 */

import { brandUntrusted } from "@ever-zero/core";
import type {
  ChannelBridge,
  ChannelKind,
  ChannelProvider,
  ChannelAuthResult,
  ChannelReply,
  PolicyGateHook,
  UntrustedInboundMessage,
} from "@ever-zero/core";
import type { ResolvedProviders } from "../providers.js";
import { runAuthWalk } from "./auth-walk.js";
import { gateInbound } from "./gate-inbound.js";
import { makeChannelEmit, emitChannelStep, type ChannelObserver } from "./observe.js";

export { createChannelBridge } from "./bridge.js";
export type { ChannelBridgeOptions } from "./bridge.js";
export { runAuthWalk, assertAuthDeclared } from "./auth-walk.js";
export {
  gateInbound,
  makeChannelGuards,
  type GateInboundResult,
  type BoundChannelGuards,
} from "./gate-inbound.js";
export { makeChannelEmit, emitChannelStep, type ChannelObserver } from "./observe.js";
export { createHttpKind, type HttpKindOptions } from "./kinds/http.js";
export {
  createWebhookKind,
  verifyWebhookSignature,
  type WebhookKindOptions,
  type VerifyWebhookOptions,
  type SecretResolver,
  type WebhookHeaderNames,
} from "./kinds/webhook.js";
export {
  createScheduledKind,
  synthesizeScheduledMessage,
  type ScheduledKindOptions,
} from "./kinds/scheduled.js";

/** Options for the default `ChannelProvider` (the single-winner native provider). */
export interface DefaultChannelProviderOptions {
  /** The bridge into the UNCHANGED pipeline (`createChannelBridge(providers)`). */
  readonly bridge: ChannelBridge;
  /** The policy-before-execution gate (016 at boot; `ALLOW_ALL_GATE` in tests). */
  readonly gate: PolicyGateHook;
  /** The route prefix enabled kinds mount under; default "/channels". */
  readonly prefix?: string;
  /** Optional absent-safe observer fired at each inbound step. */
  readonly observe?: ChannelObserver;
}

/**
 * Construct the DEFAULT native `ChannelProvider`. ONE wins per environment (bound to
 * `ChannelProviderRef` by the kernel). `register` mounts the enabled kinds; `accept` runs one delivery
 * end-to-end in the load-bearing order:
 *   authenticate (ordered, FAIL-CLOSED) -> verify -> normalize -> (brand Untrusted + clear the GATE)
 *   -> bridge.handle -> reply.
 * A 401 from the auth walk, OR a false verify, OR a gate deny ⇒ NO handle is created (the bridge is
 * never reached). The surface is product-free (no messaging product / guest runtime named).
 */
export function createDefaultChannelProvider(
  _providers: ResolvedProviders,
  options: DefaultChannelProviderOptions,
): ChannelProvider {
  const prefix = options.prefix ?? "/channels";
  const emit = makeChannelEmit(options.observe);
  const registered = new Map<string, ChannelKind>();

  return {
    name: "native-channels",

    register(kinds: readonly ChannelKind[], _bridge: ChannelBridge): void {
      for (const kind of kinds) {
        registered.set(kind.name, kind);
        emit && emitChannelStep(emit, "register", kind.name, { mounted: typeof kind.mount === "function", prefix });
      }
    },

    async accept(kindName: string, req: unknown): Promise<ChannelAuthResult> {
      const kind = registered.get(kindName);
      if (!kind) {
        return { ok: false, status: 401, reason: `unknown channel kind: ${kindName}` };
      }
      emitChannelStep(emit, "receive", kindName);

      // 1. authenticate — the ordered, FAIL-CLOSED auth walk (no handle on 401).
      const auth = await runAuthWalk(kind.authStrategies, req);
      emitChannelStep(emit, "authenticate", kindName, { ok: auth.ok });
      if (!auth.ok) return auth;

      // 2. verify (where the transport defines it) — runs BEFORE normalize; false ⇒ reject pre-bridge.
      if (kind.verify) {
        const verified = await kind.verify(req);
        emitChannelStep(emit, "verify", kindName, { verified });
        if (!verified) {
          return { ok: false, status: 401, reason: "verification failed" };
        }
      }

      // 3. normalize a raw, verified payload into a transport-neutral InboundMessage.
      const message = await kind.normalize(req);
      emitChannelStep(emit, "normalize", kindName, { conversation: message.conversation });

      // 4. brand Untrusted + clear the policy GATE before anything executes (P5/P6/FR-008).
      const untrusted: UntrustedInboundMessage = brandUntrusted(message);
      const gated = await gateInbound(untrusted, options.gate);
      emitChannelStep(emit, "gate", kindName, { allow: gated.ok });
      if (!gated.ok) {
        // A gate deny is NOT an auth failure; surface as 401 (no handle created) and stay attributable.
        return { ok: false, status: 401, reason: gated.reason ?? "denied by policy gate" };
      }

      // 5. handle — the UNCHANGED 003 pipeline via the bridge ⇒ the SAME structured Output.
      const output = await options.bridge.handle(gated.message);
      emitChannelStep(emit, "handle", kindName);

      // 6. reply — project the SAME Output back via the kind's ChannelReply (inline or out-of-band).
      const reply: ChannelReply = kind.replier(req);
      await reply.reply(output);
      emitChannelStep(emit, "reply", kindName);

      return { ok: true, principal: auth.principal };
    },
  };
}

/**
 * The three GENERIC transport-shape kinds the default provider mounts (FR-012). Returned as
 * contributions for `ChannelKindPoint`; per-product channels are ADDITIONAL contributions from opt-in
 * plugin packages (never named here). Each kind requires an explicit, non-empty auth walk.
 */
export const GENERIC_CHANNEL_KIND_NAMES = ["http", "chat-webhook", "scheduled"] as const;
