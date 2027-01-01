/** 068 FR-001, FR-002, FR-008. Common checks for both task transports. */
export class ProtocolError extends Error {
  constructor(readonly code: "configuration" | "denied" | "unavailable" | "invalid" | "aborted") {
    super(`Agent protocol failed (${code}).`);
    this.name = "ProtocolError";
  }
}

export function check(condition: unknown, code: ProtocolError["code"] = "invalid"): asserts condition {
  if (!condition) throw new ProtocolError(code);
}
export function object(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}
export function identifier(value: unknown): string {
  check(typeof value === "string" && value.trim() && Buffer.byteLength(value) <= 1024 &&
    !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(value));
  return value;
}
export function text(value: unknown, limit: number) {
  check(typeof value === "string" && value.trim() && Buffer.byteLength(value) <= limit &&
    !/[\u0000\ud800-\udfff]/u.test(value));
  return value;
}
export function message(parts: unknown, fragment = false) {
  check(Array.isArray(parts) && parts.length && parts.length <= 64);
  const value = parts.map(part => {
    const item = object(part);
    check(typeof item.text === "string" && !("data" in item || "raw" in item || "url" in item));
    return item.text;
  }).join("");
  if (!fragment) return text(value, 16_384);
  check(Buffer.byteLength(value) <= 16_384 && !/[\u0000\ud800-\udfff]/u.test(value));
  return value;
}

export function rpcResult(frame: unknown, id: string) {
  const rpc = object(frame);
  check(rpc.jsonrpc === "2.0" && rpc.id === id);
  check(!("error" in rpc), "unavailable");
  return object(rpc.result);
}
