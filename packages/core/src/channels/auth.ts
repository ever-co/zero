/**
 * 038 channel seam — the ordered, fail-closed inbound auth-walk SHAPES.
 * @ever-zero/core · packages/core/src/channels/auth.ts
 *
 * Owns the security-boundary types of the ordered auth walk — `ChannelPrincipal`, `AuthOutcome`
 * (authenticate / skip / reject), the per-step `AuthStrategy`, and the whole-walk
 * `ChannelAuthResult` that FAILS CLOSED: if every strategy skips or any rejects, `ok` is false
 * with status 401 and NO handle is created. Secrets are consulted by NAME only. Vendored from the
 * authoritative spec contract `docs/specs/038-channels/contracts/channels.ts` (authoritative).
 *
 * FR/CON: FR-009 (ordered fail-closed auth walk), FR-011 (secrets by NAME); Constitution P9
 *   (least privilege; secrets by name), P6 (nothing executes pre-gate).
 *   Interface-only — NO messaging-product / guest-runtime name (CON-001, native-generic band).
 */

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
  /** e.g. "shared-secret" | "hmac" | "bearer" | "jwt" | "oidc" | "anonymous". */
  readonly kind: string;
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
