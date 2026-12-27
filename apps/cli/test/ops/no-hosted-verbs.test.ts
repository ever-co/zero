/**
 * `0` exposes NONE of the hosted-platform/billing verbs, keeping the Vercel-parity claim honest
 * (T054, spec "Out of Scope", §62). There is also intentionally NO `0 content update`.
 */

import { describe, expect, it } from "vitest";
import { COMMAND_SURFACE } from "../../src/command-surface.js";

const OUT_OF_SCOPE = [
  "buy",
  "blob",
  "certs",
  "dns",
  "firewall",
  "cache",
  "metrics",
  "traces",
  "usage", // as a top-level VERB (it's a console /usage inspection, not a verb)
  "rolling-release",
  "microfrontends",
  "webhooks",
  "teams",
  "team",
  "project",
  "git",
];

describe("hosted-platform/billing verbs are out of scope (spec Out of Scope)", () => {
  const names = new Set(COMMAND_SURFACE.map((v) => v.name));

  it("none of the out-of-scope hosted verbs are exposed", () => {
    for (const name of OUT_OF_SCOPE) {
      expect(names.has(name), `unexpected hosted verb 0 ${name}`).toBe(false);
    }
  });

  it("there is NO `0 content update` action (the escape hatch is `0 memory`)", async () => {
    const { promises: fs } = await import("node:fs");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const here = path.dirname(fileURLToPath(import.meta.url));
    const content = await fs.readFile(path.resolve(here, "..", "..", "src", "commands", "content.ts"), "utf8");
    // The actions list must not include "update".
    expect(content).toMatch(/ACTIONS\s*=\s*\["import",\s*"validate"\]/);
    expect(content).not.toMatch(/"update"/);
  });

  it("the Vercel-parity ops verbs ARE present", () => {
    for (const name of ["deploy", "promote", "rollback", "env", "link", "pull", "logs", "inspect", "domains", "alias"]) {
      expect(names.has(name), `missing ops verb 0 ${name}`).toBe(true);
    }
  });
});
