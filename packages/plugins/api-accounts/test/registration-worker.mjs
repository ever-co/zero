/** 065 T011. Start or resume from another process sharing a private record namespace. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { sqliteRecords } from "../../runtime-native/dist/records.js";
import { bindRegistration } from "../dist/registrations.js";

const { saved } = JSON.parse(readFileSync(
  new URL("../../../../docs/specs/065-api-connections/registrations-v1.json", import.meta.url), "utf8",
));
const { application, tenant, principal, account, generation, name, ...route } = saved;
const owner = { mode: "caller", subject: { application, tenant, principal }, account, generation, name };
const [, , file, operation, version] = process.argv;
const db = new DatabaseSync(file);
try {
  const local = bindRegistration({ ...route, owner, records: sqliteRecords(db, "desk"), now: () => 1,
    authorize: async () => true });
  const active = { subscription: saved.subscription, state: "active" };
  if (operation === "activate") {
    assert.equal((await local.activate(active)).state, "active");
  } else if (operation === "resume") {
    assert.deepEqual(await local.inspect(), { state: "paused", version });
    assert.equal((await local.resume(version)).state, "active");
  } else {
    assert.equal((await local.activate(active)).state, "stopped");
    assert.equal(await local.active({ ...route, owner }), false);
  }
} finally { db.close(); }
