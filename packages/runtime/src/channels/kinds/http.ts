/**
 * 038 channels — the GENERIC `http` channel kind (zero-config OSS default).
 * @ever-zero/runtime · packages/runtime/src/channels/kinds/http.ts
 *
 * The framework-AGNOSTIC `http` `ChannelKind` — a TRANSPORT SHAPE only. It normalizes a raw request
 * (`req: unknown`) into a transport-neutral `InboundMessage` and replies INLINE on the same request
 * (request/response or streaming). It is the ZERO-CONFIG OSS default: it exists with NO per-product
 * plugin and NO third-party credentials, so a project with a `channel:` selection works out of the
 * box. Structural over `req: unknown` — the actual route mounting onto a server is the host's job;
 * this kind adds NO HTTP framework dependency. It MUST declare a non-empty auth walk (a kind with no
 * auth strategy MUST NOT mount).
 *
 * FR/CON: FR-012 (http is a generic transport shape), FR-012a / FR-013 (zero-config OSS default,
 *   no product built in), NFR-007 (no vendor); Constitution P8 (no built-in product), P7 (the
 *   reply is the SAME structured Output). CON-001 native-generic.
 */

import type {
  AuthStrategy,
  ChannelKind,
  ChannelReply,
  HttpMethod,
  InboundMessage,
  MessagePart,
  Output,
} from "@ever-zero/core";
import { assertAuthDeclared } from "../auth-walk.js";

/** Options for the generic http kind (all additive; zero-config when only `authStrategies` is given). */
export interface HttpKindOptions {
  /** The ordered, fail-closed auth walk (FR-009). MUST be non-empty. */
  readonly authStrategies: readonly AuthStrategy[];
  /** Accepted verbs; default ["POST"]. */
  readonly methods?: readonly HttpMethod[];
  /** Route prefix this kind mounts under; default "/channels". */
  readonly prefix?: string;
  /** Clock for `receivedAt` (injectable for determinism); default a fresh ISO timestamp. */
  readonly now?: () => string;
  /** Test/observability hook fired on each `normalize` (additive; absent-safe). */
  readonly onNormalize?: (req: unknown) => void;
  /** Test/observability hook fired on each `reply` (additive; absent-safe). */
  readonly onReply?: (output: Output) => void;
}

/** Read a structural `{ body }` (JSON string) off an unknown request without trusting it. */
function bodyOf(req: unknown): { text: string; raw: unknown } {
  const body = (req as { body?: unknown } | null | undefined)?.body;
  if (typeof body === "string") {
    try {
      const parsed = JSON.parse(body) as unknown;
      const text =
        typeof (parsed as { text?: unknown })?.text === "string" ? (parsed as { text: string }).text : body;
      return { text, raw: parsed };
    } catch {
      return { text: body, raw: body };
    }
  }
  return { text: "", raw: body };
}

let httpSeq = 0;

/** Construct the GENERIC `http` channel kind (zero-config OSS default). Throws on an empty auth walk. */
export function createHttpKind(options: HttpKindOptions): ChannelKind {
  const prefix = options.prefix ?? "/channels";
  const now = options.now ?? (() => new Date().toISOString());

  const kind: ChannelKind = {
    name: "http",
    methods: options.methods ?? ["POST"],
    // Zero-config OSS default: no secrets, no third-party credential (NFR-007).
    manifest: { routes: [prefix], secrets: [] },
    authStrategies: options.authStrategies,
    mount(p: string): { route: string } {
      return { route: `${p}` };
    },
    normalize(req: unknown): InboundMessage {
      options.onNormalize?.(req);
      const { text, raw } = bodyOf(req);
      const parts: MessagePart[] = [{ type: "text", text }];
      httpSeq += 1;
      return {
        channel: "http",
        sender: { verified: true, kind: "human" },
        conversation: `http:turn:${String(httpSeq).padStart(4, "0")}`,
        parts,
        raw,
        receivedAt: now(),
      };
    },
    replier(_req: unknown): ChannelReply {
      return {
        // Reply INLINE on the same request — the SAME structured Output (P7), never free-form.
        reply(output: Output): void {
          options.onReply?.(output);
        },
        // Streaming projection of the SAME Output (kinds whose transport supports it).
        async *stream(output: Output): AsyncIterable<unknown> {
          options.onReply?.(output);
          yield output;
        },
      };
    },
  };

  // A kind with no auth strategy MUST NOT mount (FR-009, P9) — fail at construction.
  assertAuthDeclared(kind);
  return kind;
}
