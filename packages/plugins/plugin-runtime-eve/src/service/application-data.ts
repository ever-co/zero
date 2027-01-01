/** 059 FR-022. A read-only view over an authenticated service snapshot. */
import {
  applicationDataName, applicationValue, ApplicationDataError, SessionRecoveryRequiredError,
  type ApplicationDataPolicy, type ApplicationDataReader,
} from "@ever-zero/core";
import type { EveSession } from "./eve-client.js";

function unavailable(): never { throw new ApplicationDataError("unavailable"); }

export function serviceDataReader(
  session: EveSession, policy: ApplicationDataPolicy, current: () => boolean, signal?: AbortSignal,
): ApplicationDataReader {
  const { kind, turnId } = policy;
  if (!applicationDataName(kind) || (turnId !== undefined &&
      (typeof turnId !== "string" || !turnId.trim() || /[\ud800-\udfff]/u.test(turnId) ||
       Buffer.byteLength(turnId) > 512))) throw new ApplicationDataError("invalid");
  const authorize = policy.authorize.bind(policy), validate = policy.validate.bind(policy);
  function check() {
    try {
      if (!current() || !session.owner || signal?.aborted) unavailable();
      const scope = session.owner();
      if (authorize({ scope, sessionId: session.id, kind, turnId, action: "read" }) !== true) unavailable();
      session.owner();
      if (!current() || signal?.aborted) unavailable();
    } catch { unavailable(); }
  }
  async function items() {
    check();
    if (!session.dataItems) unavailable();
    const rows = await session.dataItems(kind, turnId, signal).catch(error => {
      if (error instanceof SessionRecoveryRequiredError) throw error;
      return unavailable();
    });
    check();
    try {
      if (rows.length > 128) unavailable();
      const ids = new Set<string>();
      const result = rows.map(row => {
        if (row.id !== undefined) {
          if (!applicationDataName(row.id) || ids.has(row.id)) unavailable();
          ids.add(row.id);
        }
        const value = applicationValue(row.value);
        if (validate(structuredClone(value)) !== true) unavailable();
        return { ...(row.id !== undefined && { id: row.id }), value };
      });
      check();
      return result;
    } catch { return unavailable(); }
  }
  return {
    items,
    async latest(id) {
      if (id !== undefined && !applicationDataName(id)) throw new ApplicationDataError("invalid");
      const rows = await items();
      check();
      return id === undefined ? rows.at(-1) : rows.find(item => item.id === id);
    },
  };
}
