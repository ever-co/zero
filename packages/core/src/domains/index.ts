/**
 * @ever-zero/core — the Domains capability surface (052-domains).
 *
 * Add an EXISTING domain, prove ownership via a DNS challenge behind the injectable `DnsResolver`
 * seam, attach the verified name to projects (metadata only). Add-existing-only by construction —
 * no register/purchase/transfer exists on the interface (FR-017). See ./domains-provider.ts for the
 * capability contract and ./local-provider.ts for the creds-free OSS default (FR-018).
 */

export type {
  Domain,
  DomainAddOptions,
  DomainVerificationChallenge,
  DomainVerificationMethod,
  DomainVerificationStatus,
} from "./domain.js";
export type {
  DomainAttachmentMirror,
  DomainsProvider,
  DomainsProviderOptions,
} from "./domains-provider.js";
export { DOMAINS_PROVIDER_TOKEN_ID } from "./domains-provider.js";
export type { DnsResolver } from "./dns-resolver.js";
export { nodeDnsResolver } from "./dns-resolver.js";
export {
  DomainOperationError,
  DnsResolutionFault,
  isDnsResolutionFault,
} from "./errors.js";
export type { DomainOperationReason } from "./errors.js";
export { normalizeDomainName, isValidDomainName } from "./normalize.js";
export { checkChallenge } from "./verify.js";
export type { ChallengeCheckResult } from "./verify.js";
export {
  createLocalDomainsProvider,
  hasDomainsSnapshot,
} from "./local-provider.js";
export type {
  LocalDomainsProvider,
  LocalDomainsProviderOptions,
} from "./local-provider.js";
