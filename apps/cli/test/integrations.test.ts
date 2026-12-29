/** 057 FR-001/002. Test installer boundaries without a registry, credentials or shell. */
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { listIntegrations } from "@ever-zero/catalog";
import { checkRegistry, inspectRegistryFile, planIntegration, installIntegration } from "../src/integrations.js";

it("dispatches every optional entry to a supported setup path", () => {
  for (const { id, installation } of listIntegrations("", { all: true })) {
    const plan = planIntegration(id);
    if (installation === "registry") {
      expect(plan.action).toBe("install");
      if (plan.action === "install") {
        expect(plan.args).toEqual(["add", id, "--non-interactive", "--skip-setup"]);
      }
    } else if (installation === "configure") {
      expect(plan.action).toBe("configure");
    } else {
      expect(plan.action).toBe(installation === "source" ? "link-source" : "scaffold");
    }
  }
  expect(() => planIntegration("--overwrite")).toThrow();
});

it("requires a separate compatible project, preserves pending setup and never runs unknown inputs", async () => {
  const parent = await mkdtemp(join(tmpdir(), "zero-integration-"));
  const facts = join(parent, "facts");
  const project = join(parent, "build");
  const peer = join(project, "node_modules", "eve");
  await mkdir(facts);
  await mkdir(peer, { recursive: true });
  await writeFile(join(project, "package.json"), JSON.stringify({ dependencies: { eve: "^1.30.0" } }));
  await writeFile(join(peer, "package.json"), JSON.stringify({ name: "eve", version: "1.30.0" }));
  const run = vi.fn(async () => 2);
  const id = "channel/slack";
  await expect(installIntegration(id, facts, facts, run)).rejects.toThrow("separate");
  await expect(installIntegration("channel/../slack", facts, project, run)).rejects.toThrow("Unknown");
  for (const id of ["experimental/self-modification", "eve/self-modification", "channel/web-tanstack", "channel/web-sign-in-with-vercel"]) {
    expect((await installIntegration(id, facts, project, run)).status).toBe("operator-setup");
  }
  expect(run).not.toHaveBeenCalled();
  expect((await installIntegration(id, facts, project, run)).status).toBe("needs-input");
  expect(run).toHaveBeenCalledWith(expect.stringMatching(/eve[\\/]bin[\\/]eve.js$/),
    ["add", id, "--non-interactive", "--skip-setup"], expect.any(String));
  run.mockResolvedValue(0);
  expect((await installIntegration(id, facts, project, run)).status).toBe("installed");
  run.mockResolvedValue(1);
  await expect(installIntegration(id, facts, project, run)).rejects.toThrow("failed");
  await writeFile(join(project, "ever.yml"), "name: example");
  await expect(installIntegration(id, facts, project, run)).rejects.toThrow("facts");
});

it("checks provider inventory without activating unreviewed content or exposing its metadata", async () => {
  const items = listIntegrations("", { all: true })
    .filter(item => item.installation === "registry" || item.installation === "configure")
    .map(item => ({ name: item.id }));
  const index = { name: "eve", items };
  expect(checkRegistry(index)).toEqual({
    provider: "eve", status: "current", supplied: 150, expected: 150,
    installable: 146, configuration: 4, external: 2, added: [], missing: [],
  });
  const changed = checkRegistry({ ...index, items: [
    ...items.slice(1), { name: "tool/latest", files: ["do not run"] }, { name: "channel/new" },
  ] });
  expect(changed).toMatchObject({
    status: "changed", added: ["channel/new", "tool/latest"], missing: [items[0]!.name],
  });
  expect(JSON.stringify(changed)).not.toContain("do not run");
  expect(() => planIntegration("tool/latest")).toThrow("Unknown");
  for (const bad of [null, {}, { name: "other", items }, { name: "eve", items: [] },
    { ...index, items: items.concat(items) }, { ...index, items: [{ name: "tool/../x" }] }]) {
    expect(() => checkRegistry(bad)).toThrow("Invalid");
  }
  const dir = await mkdtemp(join(tmpdir(), "zero-registry-"));
  const file = join(dir, "index.json");
  await writeFile(file, JSON.stringify(index));
  expect(await inspectRegistryFile(file)).toEqual(checkRegistry(index));
  await writeFile(file, "private diagnostic");
  await expect(inspectRegistryFile(file)).rejects.toThrow(/^Expected a local/);
  await writeFile(file, Buffer.alloc(2 * 1024 * 1024 + 1));
  await expect(inspectRegistryFile(file)).rejects.toThrow("2 MiB");
  await expect(inspectRegistryFile(dir)).rejects.toThrow("local");
  await expect(inspectRegistryFile("//host/share/index.json")).rejects.toThrow("local");
});
