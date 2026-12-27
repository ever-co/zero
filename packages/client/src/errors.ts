/**
 * @ever-zero/client · src/errors.ts — typed client errors + transport→typed mapping (P5).
 *
 * Feature: 040-client-sdk · Product: framework (native-generic). Role: the SDK never fabricates a
 * response on failure (P5) — every transport/validation failure surfaces as a typed
 * `EverClientError`, never as a silent empty/placeholder result and never as an opaque transport
 * error. This module owns the error TYPE, the constructor, and the stable status→code mapping.
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts). The contract
 *   `EverClientError.code` supersedes the older `EverErrorKind` vocabulary (FR-014). The barrel
 *   (`./index.ts`) re-exports the `EverClientError` type so the public surface stays byte-aligned.
 *
 * Constitution: P5 (never fabricate success; never swallow a failure).
 */

/**
 * A typed client error. The SDK never fabricates a response on failure (P5) — a transport/
 * validation failure surfaces here, never as a silent empty/placeholder result. `code` is one of
 * "transport" | "unauthorized" | "not-found" | "audience-unsupported" | "aborted" | "malformed".
 */
export interface EverClientError {
  readonly code: string;
  readonly message: string;
  readonly status?: number;
}

/** The stable set of error codes the contract recognises. */
export type EverClientErrorCode =
  | "transport"
  | "unauthorized"
  | "not-found"
  | "audience-unsupported"
  | "aborted"
  | "malformed";

/** A typed client error constructor (kept structural so it can be both thrown and inspected). */
export function clientError(
  code: EverClientErrorCode,
  message: string,
  status?: number,
): EverClientError {
  return status === undefined ? { code, message } : { code, message, status };
}

/**
 * Map a non-200 wire status to a stable `EverClientError` code, never an opaque transport error
 * (P5). Known statuses map directly; an unmapped status honours an explicit, UNDERSTOOD wire code
 * if the deployment supplied one, else falls back to the generic "transport" code.
 */
export function codeForStatus(
  status: number,
  wireCode: string | undefined,
): EverClientErrorCode {
  switch (status) {
    case 401:
    case 403:
      return "unauthorized";
    case 404:
      return "not-found";
    case 406:
      return "audience-unsupported";
    default:
      if (
        wireCode === "unauthorized" ||
        wireCode === "not-found" ||
        wireCode === "audience-unsupported" ||
        wireCode === "malformed"
      ) {
        return wireCode;
      }
      return "transport";
  }
}
