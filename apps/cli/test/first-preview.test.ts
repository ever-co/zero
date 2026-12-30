/** Spec 006 T050. Drive the real keyboard, permission gate, content writer and HTTP server. */
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { final, partial, type AgentProvider } from "@ever-zero/core";
import { expect, it, vi } from "vitest";
import { launchConsole } from "../src/console/launch.js";
import { resolveConsoleSurface } from "../src/console/console-surface.js";
import { cannedOutput, makeEverRepo, makeTmpDir } from "./fakes.js";
import { flush, makeFakeStdin, makeFakeStdout } from "./console/ink-tty.js";

const prompt = "Make Garden walks the home page and add Saturday walk with Bring a picnic.";
const home = { slug: "index", title: "Garden walks" };
const walk = { slug: "saturday", title: "Saturday walk", body: "Bring a picnic." };
const render = () => ({
  stdin: makeFakeStdin() as unknown as NodeJS.ReadStream,
  stdout: makeFakeStdout() as unknown as NodeJS.WriteStream,
  exitOnCtrlC: false, patchConsole: false, debug: true,
});

it("streams a turn, previews approved pages on one port and waits for an explicit full-site render", async () => {
  const root = await makeTmpDir();
  await makeEverRepo(root);
  await mkdir(join(root, "content"));
  await writeFile(join(root, "content/earlier.md"), "# Earlier\n");
  const generate = vi.fn(async () => cannedOutput("Full site"));
  const finish = Promise.withResolvers<void>();
  const opened = performance.now();
  let delta = 0;
  const agent: AgentProvider = {
    generate,
    async *stream(text, opts) {
      expect(text).toBe(prompt);
      delta = performance.now();
      yield partial({ partialPlan: { type: "Text", props: { text: "Garden walks" } } });
      const create = opts!.tools!["create-page"]!.execute!;
      await Promise.all([create(home), create(walk)]);
      await finish.promise;
      yield final(cannedOutput("Pages saved"));
    },
  };
  const stdin = makeFakeStdin();
  const stdout = makeFakeStdout();
  const handle = launchConsole({
    repoRoot: root, agent, tools: resolveConsoleSurface({ repoRoot: root }).tools,
    render: { ...render(), stdin: stdin as unknown as NodeJS.ReadStream, stdout: stdout as unknown as NodeJS.WriteStream },
  });
  const wait = (check: () => void) => vi.waitFor(check, { interval: 10, timeout: 5000 });
  const frame = () => stripVTControlCharacters(stdout.lastFrame());
  try {
    await flush();
    stdin.write(prompt);
    await wait(() => expect(frame()).toContain(prompt));
    await flush();
    const submitted = performance.now();
    stdin.write("\r");
    await wait(() => expect(frame()).toContain("Approve write? content/index.md"));
    expect(handle.footer().previewUrl).toBeNull();
    await flush();
    const approved = performance.now();
    stdin.write("y");
    await wait(() => expect(frame()).toContain("Approve write? content/saturday.md"));
    const origin = handle.footer().previewUrl!;
    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const first = await fetch(origin);
    expect(first.status).toBe(200);
    expect(await first.text()).toContain("<h1>Garden walks</h1>");
    const preview = performance.now();
    expect(delta).toBeGreaterThanOrEqual(submitted);
    expect(approved).toBeGreaterThanOrEqual(delta);
    expect(preview).toBeGreaterThanOrEqual(approved);
    expect((await fetch(origin + "/saturday")).status).toBe(404);
    expect((await fetch(origin + "/earlier")).status).toBe(404);
    stdin.write("y");
    await wait(() => expect(frame()).toContain(origin + "/saturday"));
    expect(handle.transcript().some((entry) => entry.role === "agent")).toBe(false);
    const html = await (await fetch(origin)).text();
    expect(html).toContain("<style>");
    expect(html).toContain('href="/saturday"');
    const detail = await (await fetch(handle.footer().previewUrl!)).text();
    expect(detail).toContain('href="/"');
    expect(detail).toContain("<p>Bring a picnic.</p>");
    expect(await (await fetch(origin + "/.md")).text()).toBe("# Garden walks\n");
    expect(generate).not.toHaveBeenCalled();
    // A caller can use the same host during a turn without participating in its history.
    const detached = handle.tools.guard(handle.tools.get("edit-guidance")!, {
      sessionId: handle.session.id, mode: "accept-edits", repoRoot: root,
    });
    expect((await detached({ text: "Prefer short titles" })).ok).toBe(true);
    finish.resolve();
    await wait(() => expect(frame()).toContain("Pages saved"));
    // Report test timings separately from the live provider and the operator's approval time.
    const ms = (event: number) => Math.round(event - opened);
    console.info("first-preview (test TTY, ms)", {
      submitted: ms(submitted), delta: ms(delta), approved: ms(approved), preview: ms(preview), final: ms(performance.now()),
    });
    expect(await readdir(join(root, "content")).then((names) => names.sort())).toEqual(["earlier.md", "index.md", "saturday.md"]);
    const diff = (await handle.submitLine("/diff")).text;
    expect(diff).toContain("content/index.md");
    expect(diff).toContain("content/saturday.md");
    expect(diff).not.toContain(".ever/instructions.md");
    await handle.submitLine("/preview");
    expect(handle.footer().previewUrl).toBe(origin);
    expect(await (await fetch(origin + "/earlier")).text()).toContain("Full site");
    expect(generate).toHaveBeenCalled();
  } finally {
    finish.resolve();
    handle.resolveConfirm(false);
    handle.unmount();
  }
}, 15000);

it("does not record a failed creation as an edit or start its preview", async () => {
  const root = await makeTmpDir();
  await makeEverRepo(root);
  await mkdir(join(root, "content"));
  await writeFile(join(root, "content/index.md"), "Existing");
  const preview = vi.fn(async () => ({ url: "http://localhost" }));
  const agent: AgentProvider = {
    generate: async () => cannedOutput(),
    async *stream(_text, opts) {
      await opts!.tools!["create-page"]!.execute!(home);
      yield final(cannedOutput());
    },
  };
  const handle = launchConsole({ repoRoot: root, agent, preview, tools: resolveConsoleSurface({ repoRoot: root }).tools, render: render() });
  try {
    const failed = expect(handle.submitLine(prompt)).rejects.toThrow(/exists/i);
    await vi.waitFor(() => expect(handle.pendingConfirm()).not.toBeNull());
    handle.resolveConfirm(true);
    await failed;
    expect(preview).not.toHaveBeenCalled();
    expect((await handle.submitLine("/diff")).text).not.toContain("content/index.md");
    expect(await readFile(join(root, "content/index.md"), "utf8")).toBe("Existing");
  } finally {
    handle.unmount();
  }
});

it.todo("enforce the first-preview latency target when NFR-008 specifies one");
