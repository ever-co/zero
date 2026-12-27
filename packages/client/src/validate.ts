/**
 * @ever-zero/client · src/validate.ts — boundary validation + credential-name hygiene (P6/P9).
 *
 * Feature: 040-client-sdk · Product: framework (native-generic). Role: the trust boundary helpers
 * the client applies at the wire edge — (1) validate that `authTokenRef` is a credential NAME, never
 * a literal secret VALUE (P9, FR-005, NFR-005); (2) brand inbound wire bodies `Untrusted` so the SDK
 * never silently trusts/executes them (P6, NFR-004). The SDK marks; it never clears the gate.
 *
 * VENDORED CONTRACT: the authoritative public surface is docs/specs/040-client-sdk/contracts/
 *   client-sdk.ts — that docs/specs copy is AUTHORITATIVE; these helpers implement it. The older
 *   spec/plan/tasks vocabulary (AuthDescriptor.secretName) is superseded by `authTokenRef` (FR-014).
 *
 * Constitution: P6 (Untrusted until the policy gate clears), P9 (secrets by name only).
 */

import type { Untrusted } from "@ever-zero/core";
import { clientError } from "./errors.js";

// Re-export the typed-error constructor so existing callers importing it from here keep working
// (additive: the single definition now lives in ./errors.ts, this is a back-compat re-export).
export { clientError } from "./errors.js";

/**
 * A credential NAME pattern — an environment-variable-like identifier (the schema's
 * `^[A-Za-z_][A-Za-z0-9_]*$`). A value that does not match is presumed to be a literal secret and
 * is rejected (P9).
 */
const CREDENTIAL_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Heuristics that a string is a literal SECRET VALUE rather than a credential name (P9). */
function looksLikeSecretValue(ref: string): boolean {
  if (ref.includes("-") || ref.includes(".") || ref.includes("/") || ref.includes(" ")) return true;
  // Long opaque tokens (e.g. "sk-live-...") are values, not names.
  if (ref.length > 64) return true;
  return false;
}

/**
 * Validate that `authTokenRef` is a credential NAME, not a literal secret VALUE (P9, FR-005). Throws
 * a typed `EverClientError` (code "malformed") when the value looks like a secret. The raw value is
 * NOT echoed in the message (it would defeat the hygiene we are enforcing).
 */
export function assertCredentialName(ref: string): void {
  if (!CREDENTIAL_NAME.test(ref) || looksLikeSecretValue(ref)) {
    throw clientError(
      "malformed",
      "authTokenRef must be a credential NAME (e.g. \"EVER_API_TOKEN\"), not a literal secret " +
        "value (P9). A value matching ^[A-Za-z_][A-Za-z0-9_]*$ is required.",
    );
  }
}

/**
 * Brand a raw wire body `Untrusted` at the boundary (P6). The SDK NEVER unwraps it — the consumer
 * must clear the policy gate before trusting/executing it. Pure type-level marking; no copy, no
 * validation, no execution (the LOAD-BEARING INVARIANT).
 *
 * @ever-zero/core is imported TYPES ONLY (NFR-002, P12), so the brand is applied inline here rather than
 *   via core's `brandUntrusted` value export — `Untrusted<T>` is a compile-time brand whose runtime
 *   form is the identity, so this is byte-equivalent to `brandUntrusted` with no runtime edge.
 */
export function brandBody<T>(body: T): Untrusted<T> {
  return body as Untrusted<T>;
}
