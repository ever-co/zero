import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { final, type AgentProvider } from "@ever-zero/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveConsoleSurface } from "../../src/console/console-surface.js";
import { launchConsole } from "../../src/console/launch.js";
import type { ToolContext } from "../../src/console/contracts.js";
import { ToolHost } from "../../src/console/tool-host.js";
import { gatedToolSet } from "../../src/console/turn-loop.js";
import { cannedOutput, makeEverRepo, makeTmpDir } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout } from "./ink-tty.js";

const prompt = "Add a page called Nearby walks with the text Meet at the lake.";
const args = { slug: "walks", title: "Nearby walks", body: "Meet at the lake." };
const file = "content/walks.md";
const markdown = "# Nearby walks\n\nMeet at the lake.\n";
let root: string;

beforeEach(async () => {
  root = await makeTmpDir();
  await makeEverRepo(root);
});

function surface() {
  return resolveConsoleSurface({ repoRoot: root }).tools;
}

function guard(mode: ToolContext["mode"]) {
  const tool = surface().find((item) => item.name === "create-page");
  if (!tool) throw new Error("Missing create-page on the bare console");
  const ctx: ToolContext = {
    sessionId: "first", repoRoot: root, mode, isPromptExcerpt: (copy) => prompt.includes(copy),
  };
  const host = new ToolHost();
  host.mount(tool);
  return host.guard(tool, ctx);
}

describe("create-page through the built-in console surface", () => {
  it("explains the home route to the provider before a tool call", () => {
    const host = new ToolHost();
    const page = surface().find((item) => item.name === "create-page")!;
    host.mount(page);
    const tools = gatedToolSet(host, { sessionId: "home", repoRoot: root, mode: "prompt" });
    expect(tools["create-page"]?.description).toMatch(/home page.*\bindex\b/i);
    expect(tools["create-page"]?.inputSchema).toBe(page.inputSchema);
  });

  it.each(["read-only", "plan", "prompt"] as const)("leaves the repo alone under %s", async (mode) => {
    const result = await guard(mode)(args);
    expect(result).toEqual({ ok: false, reason: mode === "prompt" ? "ask" : "denied" });
    expect(await readdir(root)).not.toContain("content");
  });

  it("creates a reviewable Markdown page without replacing it on a retry", async () => {
    const create = guard("accept-edits");
    const result = await create(args);
    expect(result).toMatchObject({ ok: true, edit: { path: file, target: "content" } });
    if (!result.ok) throw new Error("Expected an applied edit");
    expect(result.edit?.diff).toContain("+# Nearby walks");
    await expect(create(args)).rejects.toThrow(/exists/i);
    expect(await readFile(join(root, file), "utf8")).toBe(markdown);
  });

  it("preserves a route already authored in another content root", async () => {
    await mkdir(join(root, "pages"));
    await writeFile(join(root, "pages/walks.md"), "Original");
    await expect(guard("accept-edits")(args)).rejects.toThrow(/exists/i);
    expect(await readFile(join(root, "pages/walks.md"), "utf8")).toBe("Original");
    expect(await readdir(root)).not.toContain("content");
  });

  it.each([{ slug: "a/b" }, { slug: "con" }, { slug: "home.ts" }, { title: " " },
    { body: "Unverified fact" }, { title: "Not in the prompt" }])("rejects invalid page data %j", async (change) => {
    await expect(guard("bypass")({ ...args, ...change })).rejects.toThrow(/create-page/);
    expect(await readdir(root)).not.toContain("content");
  });

  it("keeps a hook from transferring an allowed write to another page", async () => {
    const tool = surface().find((item) => item.name === "create-page")!;
    const host = new ToolHost();
    host.setAllowRules([{ repoRoot: root, pattern: file, grantedAt: new Date().toISOString() }]);
    host.addHook({ event: "PreToolUse", run: () => ({ modifiedInput: { ...args, slug: "other" } }) });
    const create = host.guard(tool, {
      sessionId: "first", repoRoot: root, mode: "prompt", isPromptExcerpt: (copy) => prompt.includes(copy),
    });
    expect(await create(args)).toEqual({ ok: false, reason: "denied" });
    expect(await readdir(root)).not.toContain("content");
  });
});

it("shows a real preview after approval and before the provider finishes", async () => {
  const resume = Promise.withResolvers<void>();
  const agent: AgentProvider = {
    generate: async () => { throw new Error("Auto preview must use the saved text locally"); },
    async *stream(_input, opts) {
      const create = opts?.tools?.["create-page"];
      if (!create?.execute) throw new Error("Missing create-page");
      await create.execute(args);
      await resume.promise;
      yield final(cannedOutput("Page ready"));
    },
  };
  const handle = launchConsole({
    repoRoot: root, agent, tools: surface(),
    render: {
      stdin: makeFakeStdin() as unknown as NodeJS.ReadStream,
      stdout: makeFakeStdout() as unknown as NodeJS.WriteStream,
      exitOnCtrlC: false, patchConsole: false, debug: true,
    },
  });
  const turn = handle.submitLine(prompt);
  try {
    await vi.waitFor(() => expect(handle.pendingConfirm()?.description).toContain(file));
    expect(handle.footer().previewUrl).toBeNull();
    expect(await readdir(root)).not.toContain("content");
    handle.resolveConfirm(true);
    await vi.waitFor(() => expect(handle.footer().previewUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/walks$/));
    expect(handle.transcript().some((entry) => entry.role === "agent")).toBe(false);
    const page = await fetch(handle.footer().previewUrl!);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("<h1>Nearby walks</h1>");
    expect(html).toContain("<p>Meet at the lake.</p>");
    expect(html).toContain('<a href="/walks.md">');
    const response = await fetch(handle.footer().previewUrl! + ".md");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(markdown);
    resume.resolve();
    expect((await turn).text).toBe("Page ready");
    expect((await handle.submitLine("/diff")).text).toContain(file);
    await writeFile(join(root, file), "Changed outside the console");
    const undo = await handle.submitLine("/undo");
    expect(undo.text).toContain("changed after creation");
    expect(await readFile(join(root, file), "utf8")).toBe("Changed outside the console");
  } finally {
    resume.resolve();
    handle.resolveConfirm(false);
    handle.unmount();
  }
});
