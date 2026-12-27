/**
 * @ever-zero/plugin-runtime-eve · test/clarifications.test.ts — T045 (CL-1…CL-6 tracked-TODO guard).
 *
 * Role under test: the six resolved-but-revisitable clarifications carry a tracked `TODO(CL-N, …)`
 *   at their EXACT decision site in source, each linked to `research.md`, so the rationale never
 *   drifts away from the code that embodies it:
 *     - CL-1 run-mode default & dev variant ........ src/config.ts
 *     - CL-2 sandbox default ....................... src/connections.ts
 *     - CL-3 channel bridge vs Eve-native serving .. src/channels-bridge.ts
 *     - CL-4 schedules under attach/remote ......... src/schedules.ts
 *     - CL-5 materialized-artifact location ........ src/materialize-handoff.ts
 *     - CL-6 reload strategy ....................... src/service/supervise.ts
 *
 * FR/CON: house TDD + spec hygiene (every open clarification is tracked at its decision site, linked
 *   to research.md). Creds-free + offline — it reads source text only.
 *
 * TDD: RED until each TODO marker lands at its site (a site that drops its marker fails here).
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, "..", "src");

interface ClSite {
  readonly cl: string;
  readonly file: string;
}

const SITES: readonly ClSite[] = [
  { cl: "CL-1", file: "config.ts" },
  { cl: "CL-2", file: "connections.ts" },
  { cl: "CL-3", file: "channels-bridge.ts" },
  { cl: "CL-4", file: "schedules.ts" },
  { cl: "CL-5", file: "materialize-handoff.ts" },
  { cl: "CL-6", file: "service/supervise.ts" },
];

describe("clarifications — every CL-1…CL-6 is a tracked TODO at its decision site (T045)", () => {
  for (const { cl, file } of SITES) {
    it(`${cl} carries a TODO(${cl}, …research.md…) in src/${file}`, () => {
      const code = readFileSync(resolve(SRC, file), "utf8");
      const marker = new RegExp(`TODO\\(${cl},[^)]*research\\.md`);
      expect(marker.test(code)).toBe(true);
    });
  }

  it("all six clarifications are tracked (no decision site silently drops its rationale)", () => {
    const tracked = SITES.filter(({ cl, file }) => {
      const code = readFileSync(resolve(SRC, file), "utf8");
      return new RegExp(`TODO\\(${cl},`).test(code);
    });
    expect(tracked).toHaveLength(SITES.length);
  });
});
