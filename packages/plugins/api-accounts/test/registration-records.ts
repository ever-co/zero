import type { RegistrationRecords } from "../src/index.js";

export function registrationRecords() {
  const rows = new Map<string, { value: string; version: string }>();
  let seq = 0;
  const records: RegistrationRecords = {
    async get(key) { return rows.get(key); },
    async cas(key, expected, value) {
      if ((rows.get(key)?.version ?? null) !== expected) return { ok: false };
      const version = String(++seq);
      rows.set(key, { value, version });
      return { ok: true, version };
    },
  };
  return { rows, records };
}
