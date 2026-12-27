/**
 * 038 channels — the GENERIC `chat-webhook` channel kind (verify-before-normalize).
 * @ever-zero/runtime · packages/runtime/src/channels/kinds/webhook.ts
 *
 * The framework-AGNOSTIC `chat-webhook` `ChannelKind` — a TRANSPORT SHAPE only (NOT a messaging
 * product). Its `verify(raw)` (HMAC signature check + timestamp-skew / replay defense) runs BEFORE
 * `normalize`: a missing/malformed signature or a replayed timestamp outside the tolerance window is
 * rejected and NEVER reaches the bridge (FR-004). A transport with no signature scheme MUST instead
 * require an explicit auth strategy (no default-accept). Secrets are NAMES only (`/^[A-Z][A-Z0-9_]*$/`),
 * resolved via an injected `(name) => value` resolver (the secrets-provider boundary, P9) — the kind
 * never holds a literal secret value. The reply is acknowledged immediately and projected OUT-OF-BAND.
 * Structural over `req: unknown`; no vendor.
 *
 * FR/CON: FR-004 (verify-before-normalize: signature + replay), FR-011 (secrets by name);
 *   Constitution P5/P6 (untrusted, gate before execute), P9 (secrets by name). CON-001 native-generic.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  AuthStrategy,
  ChannelKind,
  ChannelReply,
  InboundMessage,
  MessagePart,
  Output,
  SecretName,
} from "@ever-zero/core";
import { assertAuthDeclared } from "../auth-walk.js";

/** A secret resolver — secrets are consulted by NAME only (P9); returns the value or undefined. */
export type SecretResolver = (name: SecretName) => string | undefined;

/** The header names the verifier reads the timestamp + signature from (defaults below). */
export interface WebhookHeaderNames {
  readonly timestamp?: string;
  readonly signature?: string;
}

const DEFAULT_TIMESTAMP_HEADER = "x-timestamp";
const DEFAULT_SIGNATURE_HEADER = "x-signature";
const DEFAULT_TOLERANCE_SECONDS = 300;

/** Options for `verifyWebhookSignature` (the standalone verify helper). */
export interface VerifyWebhookOptions {
  /** The signing secret NAME (P9); resolved through `secrets`. */
  readonly secretName: SecretName;
  /** The secrets resolver (by name). */
  readonly secrets: SecretResolver;
  /** Allowed skew window in seconds; default 300. */
  readonly toleranceSeconds?: number;
  /** Clock (epoch seconds), injectable for determinism; default wall-clock. */
  readonly now?: () => number;
  /** Header names (defaults: x-timestamp / x-signature). */
  readonly headerNames?: WebhookHeaderNames;
}

/** Read a header (case-insensitive) off a structural `{ headers }` request. */
function headerOf(req: unknown, name: string): string | undefined {
  const headers = (req as { headers?: Record<string, unknown> } | null | undefined)?.headers;
  if (!headers || typeof headers !== "object") return undefined;
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && typeof v === "string") return v;
  }
  return undefined;
}

function bodyStringOf(req: unknown): string {
  const body = (req as { body?: unknown } | null | undefined)?.body;
  return typeof body === "string" ? body : "";
}

/** Constant-time hex-string compare; false on any length/format mismatch. */
function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

/**
 * Verify a webhook delivery BEFORE normalization (FR-004): the HMAC-SHA256 signature over
 * `${timestamp}.${body}` keyed by the (NAME-only) secret MUST match the signature header, AND the
 * timestamp MUST be within the tolerance window relative to `now` (replay defense). Returns false on a
 * missing/malformed signature, a missing timestamp, an unresolved secret, or a stale timestamp. Never
 * default-accepts.
 */
export async function verifyWebhookSignature(req: unknown, options: VerifyWebhookOptions): Promise<boolean> {
  const tsHeader = options.headerNames?.timestamp ?? DEFAULT_TIMESTAMP_HEADER;
  const sigHeader = options.headerNames?.signature ?? DEFAULT_SIGNATURE_HEADER;
  const tolerance = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  const nowSeconds = options.now ? options.now() : Math.floor(Date.now() / 1000);

  const timestamp = headerOf(req, tsHeader);
  const signature = headerOf(req, sigHeader);
  if (!timestamp || !signature) return false; // missing/malformed ⇒ reject (no default-accept).

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(nowSeconds - ts) > tolerance) return false; // replay / skew ⇒ reject.

  const secret = options.secrets(options.secretName);
  if (!secret) return false; // an unresolvable secret NAME fails closed.

  const expected = createHmac("sha256", secret).update(`${timestamp}.${bodyStringOf(req)}`).digest("hex");
  return safeEqualHex(expected, signature);
}

/** Options for the generic chat-webhook kind. */
export interface WebhookKindOptions {
  /** The ordered, fail-closed auth walk (FR-009). MUST be non-empty. */
  readonly authStrategies: readonly AuthStrategy[];
  /** The signing secret NAME (P9); when present the kind gains an HMAC `verify`. */
  readonly secretName?: SecretName;
  /** The secrets resolver (by name); required when `secretName` is set. */
  readonly secrets?: SecretResolver;
  /** Allowed skew window in seconds; default 300. */
  readonly toleranceSeconds?: number;
  /** Clock (epoch seconds), injectable for determinism. */
  readonly now?: () => number;
  /** Header names (defaults: x-timestamp / x-signature). */
  readonly headerNames?: WebhookHeaderNames;
  /** Clock for `receivedAt` (ISO); default a fresh ISO timestamp. */
  readonly receivedAt?: () => string;
  /** Test/observability hook fired on each `normalize` (additive; absent-safe). */
  readonly onNormalize?: (req: unknown) => void;
  /** Test/observability hook fired on each (out-of-band) `reply` (additive; absent-safe). */
  readonly onReply?: (output: Output) => void;
}

let webhookSeq = 0;

/**
 * Construct the GENERIC `chat-webhook` channel kind. A scheme-LESS configuration (no `secretName`) MUST
 * carry an explicit auth strategy (no default-accept) — both an empty auth list AND no secret is
 * invalid and throws. When `secretName` is set, the kind exposes an HMAC `verify` that runs BEFORE
 * `normalize`.
 */
export function createWebhookKind(options: WebhookKindOptions): ChannelKind {
  const receivedAt = options.receivedAt ?? (() => new Date().toISOString());

  const kind: ChannelKind = {
    name: "chat-webhook",
    methods: ["POST"],
    manifest: { secrets: options.secretName ? [options.secretName] : [] },
    authStrategies: options.authStrategies,
    ...(options.secretName
      ? {
          verify(req: unknown): Promise<boolean> {
            if (!options.secrets) {
              return Promise.resolve(false); // a declared secret with no resolver fails closed.
            }
            return verifyWebhookSignature(req, {
              secretName: options.secretName as SecretName,
              secrets: options.secrets,
              toleranceSeconds: options.toleranceSeconds,
              now: options.now,
              headerNames: options.headerNames,
            });
          },
        }
      : {}),
    normalize(req: unknown): InboundMessage {
      options.onNormalize?.(req);
      const body = bodyStringOf(req);
      let raw: unknown = body;
      let text = body;
      try {
        const parsed = JSON.parse(body) as unknown;
        raw = parsed;
        if (typeof (parsed as { text?: unknown })?.text === "string") text = (parsed as { text: string }).text;
      } catch {
        /* keep the raw body string when it is not JSON. */
      }
      const parts: MessagePart[] = [{ type: "text", text }];
      webhookSeq += 1;
      return {
        channel: "chat-webhook",
        sender: { verified: true, kind: "service" },
        conversation: `chat-webhook:turn:${String(webhookSeq).padStart(4, "0")}`,
        parts,
        raw,
        receivedAt: receivedAt(),
      };
    },
    replier(_req: unknown): ChannelReply {
      return {
        // Acknowledge the inbound request immediately; the reply is projected OUT-OF-BAND (FR-007).
        reply(output: Output): void {
          options.onReply?.(output);
        },
      };
    },
  };

  // A scheme-less transport MUST require an explicit auth strategy (no default-accept). With no secret
  // AND no auth strategy, nothing may mount.
  assertAuthDeclared(kind);
  return kind;
}
