/**
 * Contract: shared audience + visitor primitives used across the runtime contracts.
 *
 * Grounding: §10 Listing 3 (audience as a cache-key field), §56 (visitor classes as coarse,
 * privacy-preserving buckets — never individual identities). Nothing invented.
 */

/** The surface a response is projected for — the ONE cache-key field that differs between
 *  an otherwise-identical human and agent request (§10 Listing 3, §55). */
export type Audience =
  | "human-html"
  | "agent-md"
  | "agent-json"
  | "mcp"
  | "crawler";

/** A coarse, privacy-preserving bucket — NEVER an individual identity (§10, §56, NFR-009). */
export interface VisitorClass {
  locale: string;
  role?: string;
  device?: "mobile" | "desktop" | "tablet";
  referrerCohort?: string;
}
