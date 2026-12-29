/**
 * Server action admission (§7, §10, spec 058 FR-004).
 * The host must authenticate identity and verify CSRF against that same session.
 * The portable decision takes their results, never a request-supplied identity.
 */
export interface ActionIdentity {
  readonly tenantId: string;
  readonly principalId: string;
  readonly grants: readonly string[];
}

export interface ActionAuthorization {
  readonly method: string;
  readonly expectedOrigin: string;
  readonly origin: string | null;
  readonly action: string;
  readonly identity: ActionIdentity | null;
  readonly csrfVerified: boolean;
  readonly idempotencyKey: string | null;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !/[\x00-\x20\x7f]/.test(value);
}

/** Input origins must be serialized by the host. A 200 permits validation, never unconditional execution. */
export function authorizeAction(input: ActionAuthorization): 200 | 400 | 401 | 403 | 405 {
  if (input.method !== "POST") return 405;
  if (!input.expectedOrigin || input.expectedOrigin === "null" || input.origin !== input.expectedOrigin) return 403;
  const identity = input.identity;
  if (!identity || !identifier(identity.tenantId) || !identifier(identity.principalId)) return 401;
  if (!identifier(input.action) || !Array.isArray(identity.grants) ||
      !identity.grants.includes(input.action) || input.csrfVerified !== true) return 403;
  if (typeof input.idempotencyKey !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(input.idempotencyKey)) return 400;
  return 200;
}
