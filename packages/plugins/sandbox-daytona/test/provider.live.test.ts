/** Real ephemeral instance and credential boundary (057 FR-005). */
import { expect, it } from "vitest";
import type { GatePass } from "@ever-zero/core";
import { hasCred } from "../../../../apps/cli/test/live/creds.ts";
import { createDaytonaSandboxProvider } from "../src/index.js";

const enabled = hasCred("DAYTONA_API_KEY", "DAYTONA_STRICT_NETWORK") && process.env.DAYTONA_STRICT_NETWORK === "true";

it.skipIf(!enabled)("runs a cleared JavaScript file with no outbound grant", async () => {
  const pass: GatePass = { ok: true, manifest: { generatedAt: new Date().toISOString(), deps: [] } };
  const host = createDaytonaSandboxProvider().withClearedJs(() => "process.exit(0)").create();
  expect(await host.run(pass, { hardTimeoutMs: 60_000, egressAllow: [] }))
    .toEqual({ ok: true, terminated: false });
}, 90_000);
