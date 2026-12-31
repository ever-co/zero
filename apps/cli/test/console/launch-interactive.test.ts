/**
 * Interactive console (M2 — audit gap #2): the bare-`0` Ink app now READS KEYSTROKES, keeps a
 * useState render-state container, and re-renders on each turn — the input line, the prompt-mode
 * confirm, and the live footer were all stubbed/test-only before.
 *
 * These tests assert REAL behavior by mounting the REAL Ink app (`launchConsole`) against a fake TTY
 * (`makeFakeStdin`/`makeFakeStdout`, creds-free — no terminal, no `ink-testing-library`):
 *   - a TYPED line + Enter (real `useInput` keystrokes through the real reconciler) routes to
 *     `submit`, drives the resolved agent, and APPENDS the produced user+agent entries to the live
 *     transcript (FR-002/-003);
 *   - Backspace edits the controlled buffer so a corrected line routes correctly;
 *   - the re-rendered terminal FRAME (what Ink wrote to stdout) actually contains the typed buffer
 *     and the transcript — proving a real re-render, not a canned shape;
 *   - the prompt-mode `<Confirm/>` line reads `y`/`n` and resolves a gated write, granting a REAL
 *     standing allow-rule on the `ToolHost` (FR-008);
 *   - live footer updates (model · mode · cost · preview URL) re-render the real footer line (FR-013);
 *   - the non-interactive programmatic `submit` path is preserved (tests/embedders).
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { AllowRuleStore } from "../../src/console/allow-rule-store.js";
import { launchConsole, type ConsoleHandle } from "../../src/console/launch.js";
import { final, partial, toolCall } from "@ever-zero/core";
import { cannedOutput, makeFakeAgent } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout, flush, type FakeStdin, type FakeStdout } from "./ink-tty.js";
import type { RenderOptions } from "ink";

/** Strip ANSI escapes so a frame can be asserted on its plain text (Ink writes colored frames). */
// eslint-disable-next-line no-control-regex
const ANSI = /\[[0-9;]*[A-Za-z]|\][^]*/g;
function plain(frame: string): string {
  return frame.replace(ANSI, "");
}
/** The concatenated plain text of every frame Ink rendered (the cumulative terminal output). */
function allText(stdout: FakeStdout): string {
  return stdout.frames.map(plain).join("\n");
}

/**
 * Flush render ticks until the cumulative frame text contains `substr` (bounded). Ink's reconciler
 * commits frames asynchronously, so a FIXED tick count (`flush(4)`) is racy under load (it passed in
 * isolation but failed inside the full test sweep). Polling makes the frame assertions deterministic.
 */
async function waitForText(stdout: FakeStdout, substr: string, tries = 80): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (allText(stdout).includes(substr)) return;
    await flush(1);
  }
}

/**
 * Poll render ticks until `pred(transcript)` holds (bounded). A typed line drives an ASYNC agent turn
 * through the Ink reconciler — there is no promise to await — so a fixed `flush(6)` is racy under
 * load. Polling for the actual transcript state makes these assertions deterministic.
 */
async function waitForTranscript(
  handle: ConsoleHandle,
  pred: (t: ReturnType<ConsoleHandle["transcript"]>) => boolean,
  tries = 80,
): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (pred(handle.transcript())) return;
    await flush(1);
  }
}

/** Poll render ticks until `pred()` holds (bounded) — for any async console state (e.g. a confirm resolving). */
async function waitFor(pred: () => boolean, tries = 80): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (pred()) return;
    await flush(1);
  }
}

interface Harness {
  handle: ConsoleHandle;
  stdin: FakeStdin;
  stdout: FakeStdout;
}

const handles: ConsoleHandle[] = [];

function mount(over: Partial<Parameters<typeof launchConsole>[0]> = {}): Harness {
  const stdin = makeFakeStdin();
  const stdout = makeFakeStdout();
  const renderOpts: RenderOptions = {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    // debug: write the FULL frame on every render. Without it, Ink under CI
    // (`isInCi`, set by GitHub Actions) writes only `<Static>` output and drops
    // the dynamic frame, so the fake stdout captures nothing and the
    // frame-text assertions see '' (this is exactly what ink-testing-library does).
    debug: true,
  };
  const handle = launchConsole({
    repoRoot: "/repo",
    agent: makeFakeAgent("hello"),
    render: renderOpts,
    ...over,
  });
  handles.push(handle);
  return { handle, stdin, stdout };
}

/** Type a string then press Enter, draining Ink between keystrokes. */
async function typeLine(stdin: FakeStdin, line: string): Promise<void> {
  for (const ch of line) {
    stdin.write(ch);
  }
  await flush();
  stdin.write("\r"); // Enter
  await flush(6);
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

describe("interactive console — keystrokes route to submit (real Ink mount, creds-free)", () => {
  it("acknowledges Enter before the first chunk and replaces live copy without committing it", async () => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const { handle, stdin, stdout } = mount({
      agent: {
        ...makeFakeAgent(),
        async *stream() {
          await first.promise;
          yield partial({ partialPlan: { type: "Text", props: { text: "River path" } } });
          await second.promise;
          yield partial({ partialPlan: { type: "Text", props: { text: "Forest trail" } } });
          yield partial({ toolCall: { tool: "lookup", args: "private input" } });
          yield partial({ toolResult: { tool: "lookup", result: "private result" } });
          await finish.promise;
          yield final(cannedOutput("Nearby walks"));
        },
      },
    });
    const frame = () => plain(stdout.lastFrame());
    const ready = async (text: string) => {
      await waitForText(stdout, text);
      expect(frame()).toContain(text);
    };
    const start = handle.transcript().length;
    const user = { role: "user", content: "Show trails" };
    try {
      await flush();
      stdin.write(user.content);
      await ready(user.content);
      await flush();
      stdin.write("\r");
      await ready("thinking");
      expect(frame()).toContain("user: Show trails");
      expect(handle.transcript().slice(start)).toEqual([user]);
      first.resolve();
      await ready("River path");
      second.resolve();
      await ready("Forest trail");
      expect(frame()).not.toContain("River path");
      expect(allText(stdout)).not.toContain("private");
      expect(handle.transcript().slice(start)).toEqual([user]);
      expect(handle.footer().previewUrl).toBeNull();
      finish.resolve();
      await ready("Nearby walks");
      expect(frame()).not.toContain("Forest trail");
      expect(handle.transcript().slice(start)).toEqual([user, { role: "agent", content: "Nearby walks" }]);
    } finally {
      first.resolve();
      second.resolve();
      finish.resolve();
    }
  });

  it("shows a tool name and a bounded plain-text draft, then clears both on failure", async () => {
    const resume = Promise.withResolvers<void>();
    const fail = Promise.withResolvers<void>();
    const draft = "discard this " + "x".repeat(155) + "\n\u001b[31m🗺 end\u001b[0m";
    const { handle, stdout } = mount({
      agent: {
        ...makeFakeAgent(),
        async *stream() {
          yield toolCall("readContent");
          await resume.promise;
          yield partial({ partialPlan: { type: "Text", props: { text: draft } } });
          await fail.promise;
          throw new Error("provider interrupted");
        },
      },
    });
    const start = handle.transcript().length;
    const turn = handle.submitLine("Find walks");
    const rejected = expect(turn).rejects.toThrow("provider interrupted");
    try {
      await waitForText(stdout, "Running readContent");
      expect(plain(stdout.lastFrame())).toContain("Running readContent");
      stdout.columns = 200;
      resume.resolve();
      await waitForText(stdout, "🗺 end");
      expect(plain(stdout.lastFrame())).toContain("🗺 end");
      expect(plain(stdout.lastFrame())).not.toMatch(/discard this|Running readContent|\uFFFD/);
      expect(stdout.lastFrame()).not.toContain("\u001b[31m🗺");
    } finally {
      resume.resolve();
      fail.resolve();
      await rejected;
    }
    await waitFor(() => !plain(stdout.lastFrame()).includes("🗺 end"));
    expect(plain(stdout.lastFrame())).not.toContain("🗺 end");
    expect(handle.transcript().slice(start)).toEqual([{ role: "user", content: "Find walks" }]);
  });

  it("a TYPED line + Enter routes through useInput to submit and appends user+agent to the transcript", async () => {
    const { handle, stdin } = mount();
    await flush();

    await typeLine(stdin, "freshen the homepage");
    await waitForTranscript(handle, (t) => t.some((l) => l.role === "agent"));

    const transcript = handle.transcript();
    // REAL behavior: the typed line became a user entry AND the resolved agent produced an agent
    // entry — not a canned shape, not a stub throw.
    const roles = transcript.map((l) => l.role);
    expect(roles).toContain("user");
    expect(roles).toContain("agent");
    const userLine = transcript.find((l) => l.role === "user");
    expect(userLine?.content).toBe("freshen the homepage");
    // REAL behavior: the fake agent's `final` Output carries the plan `{type:"Text",props:{text:"hello"}}`
    // (mount() uses makeFakeAgent("hello")); the Output→text projector surfaces the plan's readable copy
    // as the agent line — NOT the opaque `{step:1}`/`{step:2}` partial patches (the prior char-dump lie).
    const agentLine = transcript.find((l) => l.role === "agent");
    expect(agentLine?.content).toBe("hello");
    expect(agentLine?.content).not.toContain("step");
  });

  it("keeps raw mode until exit and ignores typeahead during an in-flight reply", async () => {
    let release!: () => void;
    const replying = new Promise<void>((done) => {
      release = done;
    });
    const agent = makeFakeAgent("reply");
    const { handle, stdin } = mount({
      agent: {
        ...agent,
        async *stream(...args: Parameters<typeof agent.stream>) {
          await replying;
          yield* agent.stream(...args);
        },
      },
    });
    await flush();
    const raw = vi.spyOn(stdin, "setRawMode");
    const turn = handle.submitLine("first");
    await flush();
    stdin.write("ignored");
    await flush();
    release();
    await turn;
    await flush();
    await typeLine(stdin, "next");
    await waitForTranscript(handle, (lines) => lines.some((l) => l.content === "next"));
    expect(handle.transcript().filter((l) => l.role === "user").map((l) => l.content)).toEqual(["first", "next"]);
    expect(raw).not.toHaveBeenCalled();
    const exit = handle.waitUntilExit();
    await typeLine(stdin, "/quit");
    await exit;
    expect(raw.mock.calls).toEqual([[false]]);
  });

  it("keeps an unknown slash local and accepts the next line normally", async () => {
    const agent = makeFakeAgent("ok");
    const { handle, stdin } = mount({ agent });
    await flush();
    await typeLine(stdin, "/whyy example argument");
    await waitForTranscript(handle, (t) => t.some((l) => l.content.includes("/whyy")));
    expect(handle.transcript().at(-1)).toMatchObject({
      role: "system",
      content: expect.stringMatching(/unknown command \/whyy.*\/help/),
    });
    expect(handle.transcript().some((l) => l.content.includes("example argument"))).toBe(false);
    expect(agent.streamCalls).toHaveLength(0);
    expect(agent.generateCalls).toHaveLength(0);
    await typeLine(stdin, "continue");
    await waitForTranscript(handle, (t) => t.some((l) => l.role === "agent"));
    expect(agent.streamCalls).toHaveLength(1);
  });

  it("Backspace edits the controlled buffer so a corrected line routes correctly", async () => {
    const { handle, stdin } = mount();
    await flush();

    // Type "gox", backspace the stray "x", then "al" → "goal", press Enter.
    for (const ch of "gox") stdin.write(ch);
    await flush();
    stdin.write(""); // DEL (Ink parses this as the delete/backspace key)
    await flush();
    for (const ch of "al") stdin.write(ch);
    await flush();
    stdin.write("\r");
    await waitForTranscript(handle, (t) => t.some((l) => l.role === "user" && l.content === "goal"));

    const userLine = handle.transcript().find((l) => l.role === "user");
    expect(userLine?.content).toBe("goal");
  });

  it("re-renders: the terminal FRAME Ink wrote contains the typed buffer and the appended transcript", async () => {
    const { handle, stdin, stdout } = mount();
    await flush();

    // While typing (before Enter), the buffer is echoed into the prompt line frame.
    for (const ch of "warmer copy") stdin.write(ch);
    await waitForText(stdout, "warmer copy");
    expect(allText(stdout)).toContain("warmer copy");

    // Let React settle the final render's effects before Enter: `useInput`
    // re-registers its handler on every render (cleanup-then-add), and a `\r`
    // delivered inside that window is dropped (no handler mounted), leaving the
    // buffer unsubmitted. `flush` runs the pending effects so the handler closing
    // over the committed buffer is live when Enter arrives (same as `typeLine`).
    await flush(4);
    stdin.write("\r");
    await flush(6);
    await waitForText(stdout, "user: warmer copy");

    // After the turn, the transcript user line is rendered into a frame (a real re-render).
    const text = allText(stdout);
    expect(text).toContain("user: warmer copy");
    expect(handle.transcript().some((l) => l.role === "agent")).toBe(true);
  });

  it("ignores an empty Enter (no transcript growth)", async () => {
    const { handle, stdin } = mount();
    await flush();
    const before = handle.transcript().length;
    stdin.write("\r");
    await flush(4);
    expect(handle.transcript().length).toBe(before);
  });
});

describe("interactive console — slash line routing through the registry", () => {
  it("a typed /help line DISPATCHES to its run handler (read-only inspect — real listing, no agent turn)", async () => {
    const { handle, stdin } = mount();
    await flush();
    await typeLine(stdin, "/help");
    // /help is an INSPECT command: dispatching it runs its `run` handler, which surfaces the grouped
    // command listing as a SYSTEM entry — it does NOT drive the agent (read-only, NFR-006). Poll for
    // the real listing rather than an agent line (the prior test asserted the wrong, agent-driving shape).
    await waitForTranscript(handle, (t) => t.some((l) => l.role === "system" && /\/plan —/.test(l.content)));

    const userLine = handle.transcript().find((l) => l.role === "user" && l.content.includes("/help"));
    expect(userLine?.content).toContain("/help");
    // The dispatched run produced the REAL `/help` listing (grouped by register) — not a stub, not an
    // agent turn. The registry's help() text is what landed in the transcript.
    const helpLine = handle.transcript().find((l) => l.role === "system" && /\/plan —/.test(l.content));
    expect(helpLine?.content).toMatch(/operate:/);
    expect(helpLine?.content).toMatch(/\/help —/);
    // An inspect slash is read-only: it drove NO agent turn (no agent transcript entry from /help).
    expect(handle.transcript().some((l) => l.role === "agent")).toBe(false);
  });

  it("a typed teach slash (/fact) DISPATCHES to its run handler and DRIVES a real agent turn", async () => {
    const { handle, stdin } = mount();
    await flush();
    await typeLine(stdin, "/fact SF headcount is 200");
    // /fact is a TEACH command: dispatching it runs `run`, which drives a REAL agent turn through the
    // resolved provider (the same seam a typed prompt takes) — so an agent entry appears.
    await waitForTranscript(handle, (t) => t.some((l) => l.role === "agent"));

    const userLine = handle.transcript().find((l) => l.role === "user");
    expect(userLine?.content).toContain("/fact");
    expect(handle.transcript().some((l) => l.role === "agent")).toBe(true);
  });

  it("a typed inspect slash (/usage) reads the REAL running-turn usage through the live dispatch", async () => {
    const { handle, stdin } = mount();
    await flush();
    // Run a real turn first so the footer usage ticks above zero (NFR-007).
    await typeLine(stdin, "warm up the homepage");
    await waitForTranscript(handle, (t) => t.some((l) => l.role === "agent"));
    expect(handle.footer().tokens).toBeGreaterThan(0);

    // Now /usage DISPATCHES to its run handler, which reads the live footer usage — a REAL read, not a
    // TODO placeholder. The system line reports the running-turn token count.
    await typeLine(stdin, "/usage");
    await waitForTranscript(handle, (t) =>
      t.some((l) => l.role === "system" && /tokens/.test(l.content)),
    );
    const usageLine = handle
      .transcript()
      .find((l) => l.role === "system" && /tokens/.test(l.content));
    expect(usageLine?.content).toMatch(/\d+ tokens/);
    expect(usageLine?.content).not.toMatch(/pending wiring|TODO/i);
  });

  it("a typed inspect slash (/diff) with no edits reports an HONEST empty (read-only, no agent turn)", async () => {
    const { handle, stdin } = mount();
    await flush();
    await typeLine(stdin, "/diff");
    await waitForTranscript(handle, (t) =>
      t.some((l) => l.role === "system" && /no pending edits/.test(l.content)),
    );
    const diffLine = handle
      .transcript()
      .find((l) => l.role === "system" && /no pending edits/.test(l.content));
    expect(diffLine?.content).toMatch(/no pending edits/);
    expect(diffLine?.content).not.toMatch(/pending wiring|TODO/i);
    // /diff is read-only: it drove no agent turn.
    expect(handle.transcript().some((l) => l.role === "agent")).toBe(false);
  });
});

describe("interactive console — prompt-mode confirm (approve/deny resolves a gated write, FR-008)", () => {
  it("`y` keystroke approves: resolveConfirm path grants a standing allow-rule on the host", async () => {
    const { handle, stdin, stdout } = mount();
    await flush();
    expect(handle.tools.getAllowRules()).toHaveLength(0);

    // Surface a pending confirmation for a content write (what prompt mode does on a gated edit).
    const decision = handle.requestConfirm("content/home.md (content)", {
      repoRoot: "/repo",
      pattern: "content/home.md",
      grantedAt: new Date().toISOString(),
    });
    await flush(2);
    expect(handle.pendingConfirm()).not.toBeNull();

    await waitForText(stdout, "y also allows future writes in this session");
    expect(allText(stdout)).toContain("y also allows future writes in this session");
    // Press `y` — the real <Confirm/> useInput reads it and resolves the promise.
    stdin.write("y");
    await waitFor(() => handle.pendingConfirm() === null);

    await expect(decision).resolves.toBe(true);
    // REAL effect: approving granted the allow-rule so the write (and future matches) clear the gate.
    const rules = handle.tools.getAllowRules();
    expect(rules).toHaveLength(1);
    expect(rules[0]!.pattern).toBe("content/home.md");
    expect(handle.pendingConfirm()).toBeNull();
  });

  it("`n` keystroke denies: no allow-rule is granted and the promise resolves false", async () => {
    const { handle, stdin, stdout } = mount({ allowRuleStore: new AllowRuleStore("/repo") });
    await flush();
    const raw = vi.spyOn(stdin, "setRawMode");

    const decision = handle.requestConfirm("content/about.md (content)", {
      repoRoot: "/repo",
      pattern: "content/about.md",
      grantedAt: new Date().toISOString(),
    });
    await flush(2);
    await waitForText(stdout, "y also allows future writes in this repo across sessions");
    expect(allText(stdout)).toContain("y also allows future writes in this repo across sessions");
    expect(allText(stdout)).toContain("Matching pattern: content/about.md");
    stdin.write("n");
    await waitFor(() => handle.pendingConfirm() === null);

    await expect(decision).resolves.toBe(false);
    expect(handle.tools.getAllowRules()).toHaveLength(0);
    await flush();
    expect(raw).not.toHaveBeenCalled();
    expect(handle.pendingConfirm()).toBeNull();
  });

  it("resolveConfirm(true) (the y/n decision arm) is exercisable without a keystroke too", async () => {
    const { handle } = mount();
    await flush();
    const decision = handle.requestConfirm("content/x.md (content)", {
      repoRoot: "/repo",
      pattern: "*",
      grantedAt: new Date().toISOString(),
    });
    await flush(2);
    handle.resolveConfirm(true);
    await expect(decision).resolves.toBe(true);
    expect(handle.tools.getAllowRules()).toHaveLength(1);
  });

  it("end-to-end: a `y` keystroke UNBLOCKS a real gated write through the one permission model", async () => {
    const { handle, stdin } = mount();
    handle.setMode("prompt"); // the mode that confirms each write
    await flush();

    // A real write tool that previews + produces the SAME content edit the gate evaluates.
    const intended = { path: "content/home.md", target: "content" as const, diff: "+ warmer" };
    const invokes: unknown[] = [];
    const tool = {
      name: "edit-content",
      source: "plugin" as const,
      kind: "edit" as const,
      capabilities: ["edit"],
      inputSchema: {},
      previewEdit: () => intended,
      invoke: async (args: unknown) => {
        invokes.push(args);
        return { edit: intended };
      },
    };
    handle.tools.mount(tool);
    const ctx = { sessionId: handle.session.id, mode: "prompt" as const, repoRoot: "/repo" };

    // BEFORE confirm: prompt mode without a matching rule ASKS — the tool's invoke never ran.
    const blocked = await handle.tools.guard(tool, ctx)({});
    expect(blocked.ok).toBe(false);
    expect(blocked.ok === false && blocked.reason).toBe("ask");
    expect(invokes).toHaveLength(0);

    // The user presses `y` to approve the awaited write → a real standing allow-rule is granted.
    const decision = handle.requestConfirm("content/home.md (content)", {
      repoRoot: "/repo",
      pattern: "content/home.md",
      grantedAt: new Date().toISOString(),
    });
    await flush(2);
    stdin.write("y");
    await waitFor(() => handle.pendingConfirm() === null);
    await expect(decision).resolves.toBe(true);

    // AFTER confirm: the SAME guarded call now CLEARS the gate and the tool's invoke actually runs —
    // a real edit flows back (the confirm completed the prompt-mode write loop, FR-008/NFR-004).
    const cleared = await handle.tools.guard(tool, ctx)({});
    expect(cleared.ok).toBe(true);
    expect(cleared.ok && cleared.edit).toEqual(intended);
    expect(invokes).toHaveLength(1);
  });
});

describe("interactive console — live footer updates re-render (FR-013/-014)", () => {
  it("setModel / setPreviewUrl / setMode mutate the footer and re-render the real footer line", async () => {
    const { handle, stdout } = mount();
    await flush();

    handle.setModel("routed-model-x");
    handle.setPreviewUrl("http://localhost:3000");
    handle.setMode("accept-edits");
    await waitForText(stdout, "accept-edits"); // poll the async footer re-render (avoids fixed-tick flake)

    // The handle's footer snapshot reflects the updates…
    const footer = handle.footer();
    expect(footer.model).toBe("routed-model-x");
    expect(footer.previewUrl).toBe("http://localhost:3000");
    expect(footer.mode).toBe("accept-edits");
    // …and the session mode changed in lock-step (the /mode operate semantics, FR-014).
    expect(handle.session.mode).toBe("accept-edits");

    // …and a real re-render carried them to the terminal frame.
    const text = allText(stdout);
    expect(text).toContain("routed-model-x");
    expect(text).toContain("http://localhost:3000");
    expect(text).toContain("accept-edits");
  });

  it("a completed turn ticks the footer cost/usage (NFR-007)", async () => {
    const { handle, stdin } = mount();
    await flush();
    expect(handle.footer().tokens).toBe(0);
    await typeLine(stdin, "do something");
    // The agent streamed text → the per-turn usage tick advanced tokens above zero.
    expect(handle.footer().tokens).toBeGreaterThan(0);
  });
});

describe("interactive console — programmatic submit path preserved (non-interactive)", () => {
  it("submitLine routes a raw line and feeds the same transcript the keystroke loop feeds", async () => {
    const { handle } = mount();
    await flush();
    const result = await handle.submitLine("hello from code");
    expect(result.finalReached).toBe(true);
    expect(result.entries.some((e) => e.role === "agent")).toBe(true);
    // The programmatic path ALSO appended to the live transcript container.
    expect(handle.transcript().some((l) => l.content === "hello from code")).toBe(true);
  });

  it("submit works immediately after launch (no mount-tick timing dependency) and updates the transcript", async () => {
    // Deliberately do NOT `await flush()` first — the setters are published during render, so the
    // render-state container is driven correctly even on the very first synchronous submit.
    const { handle } = mount();
    const result = await handle.submit({ kind: "prompt", text: "right away" });
    expect(result.finalReached).toBe(true);
    expect(handle.transcript().some((l) => l.content === "right away")).toBe(true);
  });

  it("submit({throwWhenNoAgent}) still throws on a null agent (historical opt-in preserved)", async () => {
    const { handle } = mount({ agent: null });
    await flush();
    await expect(
      handle.submit({ kind: "prompt", text: "x" }, { throwWhenNoAgent: true }),
    ).rejects.toThrow(/no model resolved/i);
  });

  it("a null agent degrades (no crash) and renders the vendor-free notice into the transcript", async () => {
    const { handle } = mount({ agent: null });
    await flush();
    const result = await handle.submitLine("teach me");
    expect(result.degraded).toBe(true);
    expect(handle.transcript().some((l) => /no model resolved/i.test(l.content))).toBe(true);
  });
});

describe("interactive console — waitUntilExit lifecycle (fix B: the bare-`0` await hook)", () => {
  it("exposes waitUntilExit() that stays PENDING while mounted and RESOLVES once the console unmounts", async () => {
    const { handle } = mount();
    await flush();

    // The hook the bare-`0` runtime awaits exists on the real handle…
    expect(typeof handle.waitUntilExit).toBe("function");

    // …and it does NOT resolve while the console is still mounted (the session is alive). This is what
    // keeps a spawned `0` alive on the no-TTY hosted floor until the session actually ends.
    let exited = false;
    const wait = handle.waitUntilExit().then(() => {
      exited = true;
    });
    await flush(2);
    expect(exited).toBe(false);

    // Unmounting the Ink app (the user quits / the session ends) settles waitUntilExit.
    handle.unmount();
    await wait;
    expect(exited).toBe(true);
  });
});

describe("interactive console — typed keystrokes reach the agent's stream (end-to-end)", () => {
  it("the prompt the user typed is the prompt the agent streamed", async () => {
    const stdin = makeFakeStdin();
    const stdout = makeFakeStdout();
    const agent = makeFakeAgent("ok");
    const handle = launchConsole({
      repoRoot: "/repo",
      agent,
      render: {
        stdin: stdin as unknown as NodeJS.ReadStream,
        stdout: stdout as unknown as NodeJS.WriteStream,
        exitOnCtrlC: false,
        patchConsole: false,
        debug: true, // capture full frames under CI's isInCi (see mount()).
      },
    });
    handles.push(handle);
    await flush();

    await typeLine(stdin, "make it pop");

    // The fake agent records every streamed prompt (`streamCalls`); the keystroke-driven turn
    // streamed the typed text verbatim — proving the keystroke reached the resolved agent's stream.
    expect(agent.streamCalls).toContain("make it pop");
  });
});
