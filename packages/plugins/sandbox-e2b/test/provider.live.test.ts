/** Real ephemeral instance and credential boundary (057 FR-005). */
import { expect, it } from "vitest";
import type { GatePass } from "@ever-zero/core";
import { hasCred } from "../../../../apps/cli/test/live/creds.ts";
import { createE2BSandboxProvider } from "../src/index.js";

const enabled = hasCred("E2B_API_KEY");

it.skipIf(!enabled)("runs a cleared JavaScript file with no outbound grant", async () => {
  const pass: GatePass = { ok: true, manifest: { generatedAt: new Date().toISOString(), deps: [] } };
  const host = createE2BSandboxProvider().withClearedJs(() => "process.exit(0)").create();
  expect(await host.run(pass, { hardTimeoutMs: 60_000, egressAllow: [] }))
    .toEqual({ ok: true, terminated: false });
}, 90_000);
