import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NativeSessionScope } from "@ever-zero/runtime-native";
import { openSite } from "./site.js";

const owner = { application: "demo", tenant: "north", principal: "publisher" };
const filename = join(mkdtempSync(join(tmpdir(), "zero-scheduled-")), "site.db");
const options = {
  filename, application: owner.application, now: Date.now,
  authorize: (scope: NativeSessionScope) => scope.application === owner.application &&
    scope.tenant === owner.tenant && scope.principal === owner.principal,
};

const producer = await openSite(options);
try {
  producer.forOwner(owner).schedule({ kind: "once", at: Date.now() });
  const results = await producer.tick();
  if (results[0]?.status !== "delivered") throw new Error("Schedule was not delivered");
  console.log("Enqueued one page refresh. Closing the producer.");
} finally {
  producer.close();
}

const first = await openSite(options);
const second = await openSite(options);
try {
  const page = first.forOwner(owner);
  const render = async (due: number) => `<h1>Home</h1><p>Updated for ${new Date(due).toISOString()}</p>`;
  const outcomes = await Promise.all([page.poll(render), second.forOwner(owner).poll(render)]);
  const published = page.page();
  if (outcomes.sort().join(",") !== "ack,idle" || !published || page.effects().length !== 1) {
    throw new Error("Expected one durable page update");
  }
  console.log("Two workers returned", outcomes);
  console.log("Published", published.body);
  console.log("SQLite file", filename);
} finally {
  first.close();
  second.close();
}
