/**
 * @ever-zero/client · src/audience.ts — the bi-modal audience union + resource addressing (P7/P11).
 *
 * Feature: 040-client-sdk · Product: framework (native-generic; NO external product names).
 * Role: the four-audience contract made explicit — every audience is a PROJECTION of the SAME
 * underlying plan at the SAME stable URL (NFR-001); the deployment, not the SDK, renders the chosen
 * projection (the LOAD-BEARING INVARIANT). There is no fifth representation.
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts) — that
 *   docs/specs copy is AUTHORITATIVE; this module re-states its `Audience`/`ResourceRef` surface.
 *   The barrel (`./index.ts`) re-exports these types so the public surface stays byte-aligned (FR-014).
 *
 * Constitution: P7 (one source, every audience — bi-modal), P11 (stable, crawlable URLs).
 */

/**
 * The audience a request asks the deployment to project for — the bi-modal contract made explicit
 * (P7). Every audience addresses the SAME stable URL (P11); the deployment, not the SDK, renders
 * the chosen projection (NFR-001: all four are projections of the SAME underlying plan).
 */
export type Audience = "html" | "markdown" | "json" | "mcp";

/** The full set of audiences the contract recognises (no fifth representation). */
export const AUDIENCES: readonly Audience[] = ["html", "markdown", "json", "mcp"] as const;

/** True iff `value` is one of the four recognised audiences. */
export function isAudience(value: unknown): value is Audience {
  return typeof value === "string" && (AUDIENCES as readonly string[]).includes(value);
}

/** How the SDK addresses one stable URL of the deployment (P11). */
export interface ResourceRef {
  /** A stable, crawlable path on the deployment, e.g. "/careers" or "/api/jobs" (P11). */
  readonly path: string;
  /** Optional query the deployment's surface validates; non-conforming requests are REJECTED. */
  readonly query?: Readonly<Record<string, string | number | boolean>>;
}
