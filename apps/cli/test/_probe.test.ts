import { describe, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { makeContext } from "../src/kernel-bridge.js";

describe("probe", () => {
  it("boots a bare repo", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-probe-"));
    await fs.mkdir(path.join(dir, ".ever", "journal"), { recursive: true });
    await fs.writeFile(path.join(dir, "ever.yml"), "plugins: []\n", "utf8");
    const ctx = await makeContext({ cwd: dir });
    // eslint-disable-next-line no-console
    console.log("PROBE", JSON.stringify({ isEverRepo: ctx.isEverRepo, booted: ctx.resolved !== null, agentOffline: ctx.agentOffline, agentNull: ctx.agent === null }));
    await fs.rm(dir, { recursive: true, force: true });
  });
});
