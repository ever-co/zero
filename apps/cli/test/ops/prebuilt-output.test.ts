/** Spec 034 FR-005. A successful build must reach the Node target without a second bake. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runBuild } from "../../src/ops/build-op.js";
import { latestRender, listRenders, resolveRender, RenderNotFoundError } from "../../src/ops/artifact.js";
import { DeployOps, resolveDeployRender, resolveNodeDeployOps } from "../../src/ops/deploy-ops.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

let cwd: string;
beforeEach(async () => {
  cwd = await makeTmpDir();
  await mkdir(join(cwd, "content", "hours"), { recursive: true });
  await writeFile(join(cwd, "content", "index.md"), "# Library");
  await writeFile(join(cwd, "content", "hours", "index.md"), "# Opens at noon");
});
afterEach(async () => rmTmpDir(cwd));

describe("local render handoff", () => {
  it.each([true, false])("serves the built files after a source edit (localBake=%s)", async (localBake) => {
    const build = await runBuild(cwd, "preview", { localBake });
    expect(build.baked).toBe(true);
    const { source, render } = await resolveDeployRender(cwd, "preview");
    expect(source).toBe("existing");
    expect(await latestRender(cwd, "production")).toBeNull();
    const page = join(build.outputDir, "public", "hours", "index.html");
    const expected = await readFile(page, "utf8");
    const home = await readFile(join(build.outputDir, "public", "index.html"), "utf8");
    await writeFile(join(cwd, "content", "hours", "index.md"), "# Now closed");
    const node = await resolveNodeDeployOps({
      cwd,
      tier0RoutesFor: () => { throw new Error("unexpected second bake"); },
    });
    if (!node || !("stopAll" in node) || typeof node.stopAll !== "function") throw new Error("missing Node ops");
    try {
      const ops = new DeployOps({ cwd, nodeFallback: node });
      const { url } = await ops.deploy(render, { prebuilt: true });
      expect(await (await fetch(url)).text()).toBe(home);
      expect(await (await fetch(url + "/hours")).text()).toBe(expected);
      expect((await fetch(url + "/missing")).status).toBe(404);
      // The running deployment must survive a later change to the working output.
      await writeFile(page, "replacement");
      expect(await (await fetch(url + "/hours")).text()).toBe(expected);
      await expect(ops.deploy(render, { prebuilt: true })).rejects.toThrow("built files changed");
    } finally {
      await node.stopAll();
    }
  });

  it("replaces only the working bundle, preserving other render records and metadata", async () => {
    const out = join(cwd, "ever.output");
    await mkdir(out);
    const retained = { id: "adapter", env: "preview", commit: "a1",
      pinnedBy: { intent: "home", dataVersion: "1", seed: 1 } };
    const file = join(out, "manifest.json");
    await writeFile(file, JSON.stringify({ custom: true, renders: [retained] }));
    await runBuild(cwd, "preview", { localBake: true });
    const first = await latestRender(cwd, "preview");
    expect(first?.id).not.toEqual("adapter");
    await runBuild(cwd, "preview", { localBake: true });
    expect(await latestRender(cwd, "preview")).toEqual(first);
    expect(await listRenders(cwd)).toHaveLength(2);
    await runBuild(cwd, "production", { localBake: true });
    expect(await latestRender(cwd, "preview")).toMatchObject(retained);
    expect(await latestRender(cwd, "production")).not.toBeNull();
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ custom: true });
    await expect(resolveRender(cwd, first!.id)).rejects.toBeInstanceOf(RenderNotFoundError);
  });

  it.each(["{", '{"unrelated":true}'])("preserves an unreadable index (%s)", async (text) => {
    const out = join(cwd, "ever.output");
    await mkdir(out);
    const file = join(out, "manifest.json");
    await writeFile(file, text);
    await expect(runBuild(cwd, "preview", { localBake: true })).rejects.toThrow();
    expect(await readFile(file, "utf8")).toBe(text);
  });

  it("does not register skipped builds or custom output directories", async () => {
    await runBuild(cwd, "preview", { bake: false });
    await runBuild(cwd, "preview", { localBake: true, outputDir: "custom" });
    expect(await latestRender(cwd, "preview")).toBeNull();
  });

  it("rejects a missing prebuilt id before a target call", async () => {
    const { render } = await resolveDeployRender(cwd, "preview");
    const node = await resolveNodeDeployOps({ cwd });
    if (!node) throw new Error("missing Node ops");
    const ops = new DeployOps({ cwd, nodeFallback: node });
    await expect(ops.deploy(render, { prebuilt: true })).rejects.toBeInstanceOf(RenderNotFoundError);
  });
});
