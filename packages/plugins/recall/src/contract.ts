/** 064 · Only the host chooses a source, scope, credentials and policy. */
import { createHash } from "node:crypto";
import type { Untrusted } from "@ever-zero/core";

export interface RecallScope {
  readonly application: string;
  readonly tenant: string;
  readonly principal: string;
}

export interface ScopedNote {
  readonly scope: RecallScope;
  readonly id: string;
  readonly text: string;
}

export interface RecallRequest {
  readonly query: string;
  readonly limit?: number;
}

export type RemoteSource = {
  readonly kind: "supermemory" | "mem0";
  readonly secret: (
    name: "SUPERMEMORY_API_KEY" | "MEM0_API_KEY", signal: AbortSignal,
  ) => string | undefined | Promise<string | undefined>;
};
export interface HindsightSource {
  readonly kind: "hindsight";
  readonly secret: (
    name: "HINDSIGHT_API_KEY", signal: AbortSignal,
  ) => string | undefined | Promise<string | undefined>;
}
export type RecallSource = RemoteSource | HindsightSource | { readonly kind: "lexical"; readonly notes: readonly ScopedNote[] };
export type Provider = RecallSource["kind"];

export interface RecallOptions {
  readonly scope: RecallScope;
  readonly source: RecallSource;
  readonly timeoutMs?: number;
  /** Check live access to this source for this particular query. */
  readonly allow: (
    scope: RecallScope, source: Provider, request: Required<RecallRequest>, signal: AbortSignal,
  ) => boolean | Promise<boolean>;
}

export type Evidence = Untrusted<{
  readonly source: Provider;
  readonly id: string;
  readonly text: string;
  readonly score: number;
}>;

export interface Recall {
  readonly source: Provider;
  search(request: RecallRequest, signal?: AbortSignal): Promise<readonly Evidence[]>;
}

export class RecallError extends Error {
  constructor(readonly code:
    "configuration" | "request" | "denied" | "cancelled" | "timeout" | "transport" | "response" | "scope",
  ) {
    super(`Recall failed (${code}).`);
    this.name = "RecallError";
  }
}

export function stringField(value: unknown, bytes: number): value is string {
  return typeof value === "string" && value.length <= bytes && !!value.trim() &&
    !/[\x00\ud800-\udfff]/u.test(value) && Buffer.byteLength(value) <= bytes;
}

/** Same ordered tuple and namespace format as the scoped note store (057 FR-004). */
export function recallNamespace(scope: RecallScope): string {
  const values = [scope?.application, scope?.tenant, scope?.principal];
  if (values.some(value => !stringField(value, 256))) throw new RecallError("configuration");
  return "ever-zero-memory-v1-" + createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

export function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function requestOf(input: unknown): Required<RecallRequest> {
  if (!object(input) || !Object.hasOwn(input, "query") ||
      Object.keys(input).some(key => key !== "query" && key !== "limit")) throw new RecallError("request");
  const { query, limit = 5 } = input;
  if (!stringField(query, 2048) || typeof limit !== "number" ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw new RecallError("request");
  return Object.freeze({ query, limit });
}

export function evidence(source: Provider, id: unknown, text: unknown, score: unknown): Evidence {
  if (!stringField(id, 256) || !stringField(text, 4096) ||
      typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1) {
    throw new RecallError("response");
  }
  // Apply the core's phantom untrusted brand to a fresh record containing only primitives.
  return Object.freeze({ source, id, text, score }) as Evidence;
}
