/**
 * 038 channel seam — the per-kind least-privilege `ChannelManifest` + `SecretName` SHAPE.
 * @ever-zero/core · packages/core/src/channels/manifest.ts
 *
 * Owns the channel kind's least-privilege declaration the kernel reads at resolve — `routes`
 * (stable inbound prefixes), `network` (reply-leg hosts), `secrets` (NAMES only), `allowAnonymous`
 * (explicit public opt-in, never silent). The channel operates ONLY within this set; an undeclared
 * capability is unavailable, and an unresolvable secret NAME fails loudly at boot, never on the
 * first payload (FR-011). Vendored from the authoritative spec contract
 * `docs/specs/038-channels/contracts/channels.ts` (that copy is authoritative).
 *
 * FR/CON: FR-010 (least-privilege manifest), FR-011 (secrets by NAME); Constitution P9 (runtime
 *   install, least privilege, secrets by name), P11 (stable routes).
 *   Interface-only — NO messaging-product / guest-runtime name (CON-001, native-generic band).
 */

/**
 * A secret reference — NAME only, resolved through the secrets provider (P9, FR-011).
 * MUST match /^[A-Z][A-Z0-9_]*$/ (see channels.schema.json `$defs.secretName`); literal secret
 * values are forbidden by the schema and never appear in `ever.yml`.
 */
export type SecretName = string;

/**
 * A channel kind's least-privilege declaration, read by the kernel at resolve (FR-010). The channel
 * operates ONLY within this set; an undeclared capability is unavailable. Secrets are NAMES.
 */
export interface ChannelManifest {
  /** Inbound routes/prefixes this kind mounts (P11: stable, crawlable). */
  readonly routes?: readonly string[];
  /** Hosts the out-of-band reply leg may reach. */
  readonly network?: readonly string[];
  /** Secret NAMES this kind may consult (e.g. ["INGEST_SIGNING_SECRET"]). */
  readonly secrets?: readonly SecretName[];
  /** Explicit opt-in for a public endpoint (never silent). */
  readonly allowAnonymous?: boolean;
}
