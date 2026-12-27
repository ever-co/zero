/**
 * @ever-zero/compliance-sec · needs.ts — the frozen, least-privilege `needs` manifest the plugin declares
 * (047-compliance-sec; U3/T022). Principle 9 (least privilege; secrets by NAME), FR-010 (secrets by
 * name), NFR-002 (fail loud, never inline), NFR-008 (the creds-free path needs nothing).
 *
 * `SEC_NEEDS` is EMPTY by default — the creds-free path (an in-memory 17a-4-conforming sink + a declared
 * disclosure set) reaches no network, reads no secret, and touches no filesystem. It mirrors the
 * deploy-vercel `VERCEL_NEEDS` frozen-manifest precedent BUT defaults to nothing: a network host /
 * by-name secret is granted ONLY for an opt-in external WORM/archive transport, derived from the
 * declarative `compliance_sec.audit` block via {@link secNeedsFor}. Secrets are NAMES only (the value is
 * resolved through the secrets provider, never stored in ever.yml — a blank/whitespace name is already
 * rejected upstream by {@link parseSecConfig}). The audit log is never the data repo (P1).
 *
 * SEC double-quote house style; pure (no IO).
 */

import type { SecComplianceConfig, SecFrameworkNeeds } from "./contract.js";

/**
 * The DEFAULT least-privilege manifest: EMPTY (NFR-008). Selecting the SEC framework with no external
 * transport grants nothing — the in-memory 17a-4-conforming sink + the declared disclosure set need no
 * network, secret, or filesystem. Frozen so the manifest can never drift at runtime (deploy-vercel
 * precedent). The plugin declares this; an external transport widens it via {@link secNeedsFor}.
 */
export const SEC_NEEDS: SecFrameworkNeeds = Object.freeze({
  network: Object.freeze([]) as readonly string[],
  secrets: Object.freeze([]) as readonly string[],
  filesystem: Object.freeze([]) as readonly string[],
}) as SecFrameworkNeeds;

/** The opt-in external recordkeeping/archive (WORM) transport descriptor (host known only at boot). */
export interface SecTransport {
  /** The network host the external WORM/archive transport reaches (least-privilege; one host only). */
  readonly host?: string;
}

/**
 * Derive the least-privilege `needs` for a declared SEC config (P9, FR-010). EMPTY by default
 * (`SEC_NEEDS`); a by-name secret is granted ONLY when `audit.transportSecret` is declared (a NAME — the
 * upstream parser already rejected a blank/inlined value), and a network host ONLY when an external
 * transport host is supplied. NO filesystem is ever granted (records ride the AuditSink, never the data
 * repo — P1). Returns a frozen manifest; with no external transport it returns `SEC_NEEDS` unchanged.
 */
export function secNeedsFor(
  config: SecComplianceConfig | undefined,
  transport?: SecTransport,
): SecFrameworkNeeds {
  const secretName = config?.audit?.transportSecret;
  const host = transport?.host;
  // No external transport configured => the empty default (the creds-free in-memory path, NFR-008).
  if (secretName === undefined && (host === undefined || host.length === 0)) {
    return SEC_NEEDS;
  }
  const network: string[] = host !== undefined && host.length > 0 ? [host] : [];
  const secrets: string[] = secretName !== undefined ? [secretName] : []; // NAME only (P9)
  return Object.freeze({
    network: Object.freeze(network) as readonly string[],
    secrets: Object.freeze(secrets) as readonly string[],
    filesystem: Object.freeze([]) as readonly string[], // never the data repo (P1)
  }) as SecFrameworkNeeds;
}
