/** 059 FR-019–022. Content contract for private, application-defined projections. */
export type ApplicationValue = null | boolean | number | string | readonly ApplicationValue[] | {
  readonly [key: string]: ApplicationValue;
};

export interface ApplicationDataItem {
  readonly id?: string;
  readonly value: ApplicationValue;
}

/** The host chooses how to enforce retention and whether it can also publish. */
export interface ApplicationDataReader {
  items(): Promise<readonly ApplicationDataItem[]>;
  latest(id?: string): Promise<ApplicationDataItem | undefined>;
}

export interface ApplicationDataAccess {
  readonly scope: { readonly application: string; readonly tenant: string; readonly principal: string };
  readonly sessionId: string;
  readonly kind: string;
  readonly turnId?: string;
  readonly action: "read" | "write";
}

export interface ApplicationDataPolicy {
  readonly kind: string;
  /** Provider's retained turn ID, the opening receipt on a native host. */
  readonly turnId?: string;
  authorize(request: ApplicationDataAccess): boolean;
  validate(value: ApplicationValue): boolean;
}

export class ApplicationDataError extends Error {
  constructor(readonly code: "invalid" | "conflict" | "limit" | "unavailable") {
    super("Application data " + code);
  }
}
function fail(code: ApplicationDataError["code"] = "unavailable"): never { throw new ApplicationDataError(code); }
export function applicationDataName(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9_.-]{0,63}$/.test(value);
}
/** Do not run getters, toJSON, or prototype logic on host-supplied values. */
export function applicationValue(input: unknown): ApplicationValue {
  const encoder = new TextEncoder();
  let left = 8192;
  function cost(n: number) { if ((left -= n) < 0) fail("limit"); }
  function string(value: string) {
    if (value.length > left) fail("limit");
    if (/[\ud800-\udfff]/u.test(value)) fail("invalid");
    cost(2 + encoder.encode(value).length);
  }
  function visit(value: unknown, depth: number): ApplicationValue {
    if (depth > 12) fail("limit");
    if (value === null) { cost(4); return null; }
    if (typeof value === "boolean") { cost(5); return value; }
    if (typeof value === "string") { string(value); return value; }
    if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) {
      cost(24);
      return value || 0;
    }
    if (!value || typeof value !== "object") fail("invalid");
    cost(2);
    function child(container: object, key: string) {
      const field = Object.getOwnPropertyDescriptor(container, key);
      if (!field?.enumerable || !("value" in field)) fail("invalid");
      cost(1);
      return visit(field.value, depth + 1);
    }
    if (Array.isArray(value)) {
      if (value.length > left) fail("limit");
      if (Reflect.ownKeys(value).length !== value.length + 1) fail("invalid");
      return Array.from({ length: value.length }, (_, i) => child(value, String(i)));
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== null && proto !== Object.prototype) fail("invalid");
    return Object.fromEntries(Reflect.ownKeys(value).map(key => {
      if (typeof key !== "string") fail("invalid");
      string(key);
      cost(1);
      return [key, child(value, key)];
    }));
  }
  return visit(input, 0);
}
