/**
 * The OFFLINE floor must be HONEST in the console (user-reported confusion: footer said
 * "model resolving…" forever with no key set, while the deterministic provider just echoed input).
 * With no model key, bare `0` passes `offline: true`; the footer should say `offline` (not the
 * `resolving…` placeholder that never updates), and the seed line should tell the user how to connect
 * a real model.
 */

import { afterEach, describe, expect, it } from "vitest";
import { launchConsole, type ConsoleHandle } from "../../src/console/launch.js";
import { makeFakeAgent } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout, flush } from "./ink-tty.js";
import type { RenderOptions } from "ink";

const handles: ConsoleHandle[] = [];

function mount(offline: boolean): ConsoleHandle {
  const stdin = makeFakeStdin();
  const stdout = makeFakeStdout();
  const render: RenderOptions = {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true,
  };
  const handle = launchConsole({ repoRoot: "/repo", agent: makeFakeAgent("hi"), offline, render });
  handles.push(handle);
  return handle;
}

afterEach(() => {
  while (handles.length > 0) {
    try {
      handles.pop()!.unmount();
    } catch {
      /* already unmounted */
    }
  }
});

describe("offline floor — honest footer + go-live hint", () => {
  it("footer shows `offline`, NOT the `resolving…` placeholder, when no model is configured", async () => {
    const h = mount(true);
    await flush();
    expect(h.footer().model).toContain("offline");
    expect(h.footer().model).not.toContain("resolving");
  });

  it("the seed line tells the user how to connect a real model (a provider key)", async () => {
    const h = mount(true);
    await flush();
    const seed = h.transcript().map((l) => l.content).join("\n");
    expect(seed).toMatch(/OFFLINE/i);
    expect(seed).toContain("EVER_AGENT_OFFLINE");
    expect(seed).toMatch(/before restarting/i);
    expect(seed).toMatch(/OPENROUTER_API_KEY|AI_GATEWAY_API_KEY/);
  });

  it("an online mount keeps the standard Ready line (no offline label/hint)", async () => {
    const h = mount(false);
    await flush();
    const seed = h.transcript().map((l) => l.content).join("\n");
    expect(seed).not.toMatch(/OFFLINE/);
    expect(h.footer().model).not.toContain("offline (no model)");
  });
});
