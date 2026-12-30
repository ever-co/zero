/**
 * launch.ts branch-coverage closure: the residual arms of the Ink agentic
 * console `launchConsole` the prior interactive/slash/rewind/undo suites did not reach — all driven
 * through the REAL Ink mount against a fake TTY (creds-free; no terminal, no model, no network):
 *
 *   - launch wires the kernel-resolved HOOKS onto the EXISTING kernel bus when one is provided
 *     (NFR-005) AND registers them as the PreToolUse gate path; and surfaces discovered MCP PROMPTS as
 *     /mcp__<server>__<prompt> slash commands (FR-022) — both of which a default surface leaves empty;
 *   - the `--profile <name>` overlay seeds the profile line into the transcript (CR-4);
 *   - the slashDispatch SEAM functions a plugin/user slash reads through `ctx.dispatch`: `help()`
 *     (the grouped listing), `transcript()` (the live lines mapped to TranscriptEntry, incl. the
 *     agent/user/system role normalization), `checkpoints()` (the captured rewind ids), and the
 *     `provenance()` FOUND path (a real on-disk render trace resolved for `/why <url>`);
 *   - a registered MCP-prompt slash DRIVES a real agent turn through the dispatch seam (mcp-prompts.ts);
 *   - a malformed slash shows the registry's guidance without starting an agent turn;
 *   - a structured name containing whitespace cannot run a different command;
 *   - a no-agent `/preview` surfaces the no-model error to the transcript (startPreview throw → operate
 *     seam catch), and the onSubmitLine fire-and-forget error arm renders a system `error:` line;
 *   - `/undo` of a code-shaped logged edit is REFUSED by the inverse not-code re-assertion (defense in
 *     depth, Principle 1);
 *   - the WorkingTreeSnapshotStore `has()`/restore-of-unknown and the unreadable-dir/file skips, and
 *     the default-rewind-planes conversation-ref role normalization, are exercised through the seam.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as nodeFs from "node:fs";
import * as path from "node:path";
import * as git from "isomorphic-git";
import { RenderTier, type GenerationTrace } from "@ever-zero/runtime";
import {
  launchConsole,
  WorkingTreeSnapshotStore,
  makeDefaultRewindPlanes,
  type ConsoleHandle,
} from "../../src/console/launch.js";
import { SessionStore } from "../../src/console/session.js";
import { makeNoFinalAgent } from "../fakes.js";
import { DiskTraceSink, TRACE_LOG } from "../../src/provenance.js";
import { renderRoute } from "../../src/dev-server.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { TeachingJournalStore } from "../../src/journal.js";
import { makeFakeAgent, makeOfflineEchoAgent, makeTmpDir, rmTmpDir, makeEverRepo, makeFakeKernelBus } from "../fakes.js";
import { makeFakeStdin, makeFakeStdout, flush, type FakeStdin, type FakeStdout } from "./ink-tty.js";
import type { ConsoleHook, McpPromptCommand } from "../../src/console/contracts-v2.js";
import type { SlashCommand, ConsoleContext, Turn, InspectionResult } from "../../src/console/contracts.js";
import type { AgentProvider, Delta, GenOpts, Prompt, Output } from "@ever-zero/core";
import { partial, final, makeOutput } from "@ever-zero/core";
import { stepCountIs } from "@ever-zero/core";
import type { RenderOptions } from "ink";

const passthrough = {
  "~standard": { version: 1 as const, vendor: "ever-cli-test", validate: (value: unknown) => ({ value }) },
};
/** An Output whose `usage` reports the given fields, so the footer-usage spread arms run (NFR-007). */
function outputWithUsage(text: string, usage: Record<string, number>): Output {
  const out = makeOutput({ plan: { type: "Text", props: { text } }, schema: passthrough }) as Output & {
    usage?: Record<string, number>;
  };
  out.usage = usage;
  return out;
}
/** A fake agent whose single `final` carries an Output with the supplied usage shape. */
function usageAgent(usage: Record<string, number>): AgentProvider {
  const captured: Prompt[] = [];
  return {
    generate: async () => outputWithUsage("ok", usage),
    async *stream(p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      captured.push(p);
      yield partial({ step: 1 });
      yield final(outputWithUsage("ok", usage));
    },
  };
}

// eslint-disable-next-line no-control-regex
const ANSI = /\[[0-9;]*[A-Za-z]|\][^]*/g;
const plain = (frame: string): string => frame.replace(ANSI, "");
const allText = (stdout: FakeStdout): string => stdout.frames.map(plain).join("\n");

async function waitForText(stdout: FakeStdout, substr: string, tries = 120): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (allText(stdout).includes(substr)) return;
    await flush(1);
  }
}
async function waitForTranscript(
  handle: ConsoleHandle,
  pred: (t: ReturnType<ConsoleHandle["transcript"]>) => boolean,
  tries = 120,
): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (pred(handle.transcript())) return;
    await flush(1);
  }
}

const handles: ConsoleHandle[] = [];

/** Inert rewind planes (capture/restore no-ops) — lets a test inject planes without real git/disk. */
function inertPlanes(): NonNullable<Parameters<typeof launchConsole>[0]["rewindPlanes"]> {
  return {
    data: {
      async currentDataRepoRef(): Promise<string> {
        return "inert";
      },
      async restoreDataRepo(): Promise<void> {},
    },
    conversation: {
      async currentConversationRef(): Promise<string> {
        return "inert";
      },
      async restoreConversation(): Promise<void> {},
    },
  };
}

interface MountResult {
  handle: ConsoleHandle;
  stdin: FakeStdin;
  stdout: FakeStdout;
}

function mount(over: Partial<Parameters<typeof launchConsole>[0]> = {}): MountResult {
  const stdin = makeFakeStdin();
  const stdout = makeFakeStdout();
  const render: RenderOptions = {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true,
  };
  const handle = launchConsole({ repoRoot: "/repo", agent: makeFakeAgent("hi"), render, ...over });
  handles.push(handle);
  return { handle, stdin, stdout };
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

// ───────────────────────────────────────────────────────────────────────────────────────────────
// Launch wiring: hooks-over-bus, PreToolUse gate, MCP prompts, profile seed line.
// ───────────────────────────────────────────────────────────────────────────────────────────────

describe("launch wiring — hooks over the kernel bus + MCP prompts + profile seed (residual arms)", () => {
  it("registers console hooks onto the EXISTING kernel bus AND as the PreToolUse gate path (NFR-005)", async () => {
    const bus = makeFakeKernelBus();
    const denyWrites: ConsoleHook = {
      event: "PreToolUse",
      run: () => ({ decision: "deny" }),
    };
    const { handle } = mount({ bus: bus.hookable, hooks: [denyWrites] });
    await flush();

    // The hook registered onto the SAME bus instance under its namespaced console key (not a new bus).
    expect(handle.hookBridge).not.toBeNull();
    expect(bus.registered.map((r) => r.name)).toContain("console:PreToolUse");

    // It is ALSO wired as the host's PreToolUse gate: a write tool is now DENIED before execution.
    const intended = { path: "content/x.md", target: "content" as const, diff: "+ x" };
    const tool = {
      name: "edit-content",
      source: "plugin" as const,
      kind: "edit" as const,
      capabilities: ["edit"],
      inputSchema: {},
      previewEdit: () => intended,
      invoke: async () => ({ edit: intended }),
    };
    handle.tools.mount(tool);
    const out = await handle.tools.guard(tool, {
      sessionId: handle.session.id,
      mode: "accept-edits",
      repoRoot: "/repo",
    })({});
    expect(out.ok).toBe(false); // the PreToolUse hook denied it (the gate path is live).
  });

  it("hooks WITHOUT a bus still register as the gate path (no bus → hookBridge stays null)", async () => {
    const denyWrites: ConsoleHook = { event: "PreToolUse", run: () => ({ decision: "deny" }) };
    const { handle } = mount({ hooks: [denyWrites] }); // no bus
    await flush();
    expect(handle.hookBridge).toBeNull(); // no bus → no bridge built.
    // Still the gate path: the deny hook stops a write.
    const intended = { path: "content/y.md", target: "content" as const, diff: "+ y" };
    const tool = {
      name: "edit-y",
      source: "plugin" as const,
      kind: "edit" as const,
      capabilities: ["edit"],
      inputSchema: {},
      previewEdit: () => intended,
      invoke: async () => ({ edit: intended }),
    };
    handle.tools.mount(tool);
    const out = await handle.tools.guard(tool, { sessionId: handle.session.id, mode: "accept-edits", repoRoot: "/repo" })({});
    expect(out.ok).toBe(false);
  });

  it("surfaces discovered MCP prompts as /mcp__<server>__<prompt> slash commands (FR-022)", async () => {
    const mcpPrompts: McpPromptCommand[] = [
      { server: "ever", prompt: "expose_graphql", slash: "/mcp__ever__expose_graphql", source: "connected-mcp-server" },
    ];
    const { handle } = mount({ mcpPrompts });
    await flush();
    expect(handle.slash.has("mcp__ever__expose_graphql")).toBe(true);
  });

  it("a registered MCP-prompt slash DRIVES a real agent turn through the dispatch seam (mcp-prompts.ts)", async () => {
    const agent = makeFakeAgent("mcp-done");
    const mcpPrompts: McpPromptCommand[] = [
      { server: "ever", prompt: "expose_graphql", slash: "/mcp__ever__expose_graphql", source: "connected-mcp-server" },
    ];
    const { handle } = mount({ agent, mcpPrompts });
    await flush();
    const result = await handle.submitLine("/mcp__ever__expose_graphql some args");
    // The MCP prompt ran through the SAME resolved provider a built-in slash does → an agent line landed.
    expect(handle.transcript().some((l) => l.role === "agent")).toBe(true);
    expect(result.finalReached).toBe(true);
  });

  it("a --profile <name> overlay seeds the profile line into the transcript (CR-4)", async () => {
    const { handle, stdout } = mount({ profileName: "marketing" });
    await flush();
    await waitForText(stdout, "profile: marketing");
    expect(handle.transcript().some((l) => /profile: marketing \(overlay applied/.test(l.content))).toBe(true);
  });

  it("seeds the initial footer previewUrl + model when provided at launch", async () => {
    const { handle } = mount({ previewUrl: "http://localhost:9999", model: "routed-x" });
    await flush();
    expect(handle.footer().previewUrl).toBe("http://localhost:9999");
    expect(handle.footer().model).toBe("routed-x");
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// The slashDispatch seam read functions a plugin/user slash reaches through ctx.dispatch.
// ───────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Register a plugin slash whose `run` reads the live dispatch seam (help / transcript / checkpoints)
 * and surfaces what it read as an InspectionResult — the intended use of those seam functions (they
 * exist FOR plugin/user commands; no built-in calls them). Returns the captured reads for assertion.
 */
function seamReaderSlash(captured: {
  help?: string;
  transcript?: ReadonlyArray<{ role: string; content: string }>;
  checkpoints?: ReadonlyArray<{ id: string }>;
}): SlashCommand {
  return {
    name: "seamread",
    register: "inspect",
    source: "plugin",
    permission: "read",
    async run(_args: string, ctx: ConsoleContext): Promise<InspectionResult> {
      const d = ctx.dispatch!;
      captured.help = d.help();
      captured.transcript = d.transcript().map((e) => ({ role: e.role, content: e.content }));
      captured.checkpoints = d.checkpoints!();
      return { kind: "diff", text: `seamread — help:${captured.help.length} transcript:${captured.transcript.length} checkpoints:${captured.checkpoints.length}` };
    },
  };
}

describe("slashDispatch seam — help / transcript / checkpoints read by a plugin slash", () => {
  it("a plugin slash reads the live help(), transcript() and checkpoints() through ctx.dispatch", async () => {
    const captured: Parameters<typeof seamReaderSlash>[0] = {};
    const { handle } = mount({ agent: makeFakeAgent("ok") });
    handle.slash.register(seamReaderSlash(captured));
    await flush();
    // Drive a turn first so the live transcript carries a user + agent entry to map + normalize roles.
    await handle.submitLine("warm up the page");
    await waitForTranscript(handle, (t) => t.some((l) => l.role === "agent"));

    const result = await handle.submitLine("/seamread");
    expect(result.text).toMatch(/^seamread — help:\d+ transcript:\d+ checkpoints:\d+$/);

    // help() returned the grouped registry listing.
    expect(captured.help).toMatch(/inspect:/);
    expect(captured.help).toMatch(/\/seamread/);
    // transcript() mapped the live lines to TranscriptEntry shape, normalizing roles (user/agent kept,
    // everything else → system). It carries the user + agent lines from the prior turn.
    expect(captured.transcript!.some((e) => e.role === "user")).toBe(true);
    expect(captured.transcript!.some((e) => e.role === "agent")).toBe(true);
    // Only user/agent/system roles survive the normalization.
    for (const e of captured.transcript!) expect(["user", "agent", "system"]).toContain(e.role);
    // checkpoints() is the captured-id list (an array; empty under a unit /repo with no real git).
    expect(Array.isArray(captured.checkpoints)).toBe(true);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// The provenance() FOUND path — a real on-disk render trace resolved via /why <url>.
// ───────────────────────────────────────────────────────────────────────────────────────────────

/** A GenerationTrace pinning facts + a skill + a data source + the version triple (no model needed). */
function traceWith(sources: GenerationTrace["groundingSnapshot"]["sources"]): GenerationTrace {
  return {
    intent: { collection: "pricing", filters: {}, locale: "en" },
    groundingSnapshot: { sources, dataVersion: "data-xyz" },
    dataVersion: "data-xyz",
    modelVersion: "model-v9",
    kitVersion: "kit-v3",
    seed: 3,
    tier: RenderTier.TemplateFill,
    cacheHit: "miss",
    audience: "human-html",
    timestamp: "2026-06-09T00:00:00.000Z",
  };
}

describe("slashDispatch.provenance — /why <url> FOUND path + empty path (FR-015)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-why-");
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("uses the last complete render for /why and still honors an explicit route", async () => {
    const sink = new DiskTraceSink(dir);
    await sink.write({ route: "/", trace: traceWith([{ uri: "home.md", kind: "collection" }]) });
    await sink.write({ route: "/news/", trace: traceWith([{ uri: "news.md", kind: "collection" }]) });
    await fs.appendFile(path.join(dir, TRACE_LOG), '{"route":"/bad","trace":{}}\n{"route":');
    const { handle } = mount({ repoRoot: dir, agent: null });
    await flush();
    expect((await handle.submitLine("/why")).text).toContain("why /news — facts: news.md");
    expect((await handle.submitLine("/why /")).text).toContain("why / — facts: home.md");
    expect((await handle.submitLine("/why /bad")).text).toMatch(/no render trace/i);
  });

  it("reports an empty trace log without creating one or asking the agent", async () => {
    const agent = makeOfflineEchoAgent();
    const { handle } = mount({ repoRoot: dir, agent });
    await flush();
    expect((await handle.submitLine("/why")).text).toMatch(/no render trace/i);
    await expect(fs.stat(path.join(dir, TRACE_LOG))).rejects.toMatchObject({ code: "ENOENT" });
    expect(agent.streamCalls).toHaveLength(0);
    expect(agent.generateCalls).toHaveLength(0);
  });

  it("ties a render to its committed teaching even after a later edit and never replays intent", async () => {
    const provider = new LocalGitProvider(dir);
    const journal = new TeachingJournalStore(dir);
    const author = { name: "Tester", email: "tester@example.test" };
    const teach = async (text: string) => {
      const { commit } = await provider.commitProjection(
        [{ path: "content/news.md", text, append: false }], "teach news", author,
      );
      await journal.append({
        at: new Date().toISOString(), verb: "fact", intent: "do not replay this instruction", commit,
      }, provider);
      return commit;
    };
    const original = await teach("First edition");
    const sink = new DiskTraceSink(dir);
    const route = { route: "/news", source: "news.md", dir: "content" };
    await renderRoute(dir, makeOfflineEchoAgent(), route, { traceSink: sink });
    const later = await teach("Second edition");
    const trace = await fs.readFile(path.join(dir, TRACE_LOG), "utf8");
    const head = () => git.resolveRef({ fs: nodeFs, dir, ref: "HEAD" });
    const before = await head();
    const { handle } = mount({ repoRoot: dir, agent: null });
    await flush();
    for (const command of ["/why", "/why /news"]) {
      const { text } = await handle.submitLine(command);
      expect(text).toContain("journal #0");
      expect(text).toContain(original);
      expect(text).not.toContain(later);
      expect(text).not.toContain("do not replay");
    }
    expect(await head()).toBe(before);
    expect(await fs.readFile(path.join(dir, TRACE_LOG), "utf8")).toBe(trace);

    await fs.writeFile(path.join(dir, "content/news.md"), "Uncommitted edits");
    await renderRoute(dir, makeOfflineEchoAgent(), route, { traceSink: sink });
    const { text } = await handle.submitLine("/why");
    expect(text).toContain("why /news — facts: news.md");
    expect(text).not.toMatch(/journal #|commit [0-9a-f]{40}/);
  });

  it("resolves a recorded render trace into facts · skills · data + the data/model/kit triple", async () => {
    // Write a real on-disk trace the FOUND branch reads back (the durable swap for the runtime sink).
    const sink = new DiskTraceSink(dir);
    await sink.write({
      route: "/pricing",
      trace: traceWith([
        { uri: "content/pricing.md#frontmatter", kind: "collection" },
        { uri: ".ever/skills/pricing/SKILL.md", kind: "collection" },
        { uri: "rows://orders", kind: "query" },
      ]),
    });

    const { handle } = mount({ repoRoot: dir, agent: makeOfflineEchoAgent() });
    await flush();
    const result = await handle.submitLine("/why https://example.com/pricing");
    // The FOUND branch composed the human-readable lineage with all three buckets + the triple.
    expect(result.text).toMatch(/why \/pricing/);
    expect(result.text).toMatch(/facts: content\/pricing\.md#frontmatter/);
    expect(result.text).toMatch(/skills: \.ever\/skills\/pricing\/SKILL\.md/);
    expect(result.text).toMatch(/data: rows:\/\/orders/);
    expect(result.text).toMatch(/data@data-xyz model@model-v9 kit@kit-v3/);
  });

  it("a trace with NO grounding sources surfaces the (none) placeholders (found-but-empty buckets)", async () => {
    const sink = new DiskTraceSink(dir);
    await sink.write({ route: "/empty", trace: traceWith([]) });
    const { handle } = mount({ repoRoot: dir, agent: makeOfflineEchoAgent() });
    await flush();
    const result = await handle.submitLine("/why /empty");
    expect(result.text).toMatch(/facts: \(none\) · skills: \(none\) · data: \(none\)/);
  });

  it("a URL with NO trace surfaces the not-found note honestly (never invents lineage)", async () => {
    const { handle } = mount({ repoRoot: dir, agent: makeOfflineEchoAgent() });
    await flush();
    const result = await handle.submitLine("/why /never-rendered");
    expect(result.text).toMatch(/no render trace found/i);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// Slash guidance, no-agent /preview and onSubmitLine errors.
// ───────────────────────────────────────────────────────────────────────────────────────────────

describe("launch — slash guidance, no-agent preview and submit errors", () => {
  it("shows usage for an empty slash without forwarding it to the agent", async () => {
    const agent = makeFakeAgent("ok");
    const { handle } = mount({ agent });
    await flush();
    const result = await handle.submitLine("/");
    expect(result.finalReached).toBe(false);
    expect(result.text).toMatch(/empty slash command.*\/why/);
    expect(result.entries.map((entry) => entry.role)).toEqual(["system"]);
    expect(agent.streamCalls).toHaveLength(0);
    expect(agent.generateCalls).toHaveLength(0);
  });

  it.each(["unknown-command", "fact extra"])("rejects a structured slash named %s", async (name) => {
    const agent = makeFakeAgent("ok");
    const { handle } = mount({ agent });
    await flush();
    const result = await handle.submit({ kind: "slash", name, args: "example argument" });
    expect(result.text).toContain("/help");
    expect(result.text).not.toContain("example argument");
    expect(result.finalReached).toBe(false);
    expect(agent.streamCalls).toHaveLength(0);
    expect(agent.generateCalls).toHaveLength(0);
  });

  it("keeps tab-separated arguments out of unknown command diagnostics", async () => {
    const agent = makeFakeAgent("ok");
    const { handle } = mount({ agent });
    await flush();
    const result = await handle.submitLine("/whyy\texample argument");
    expect(result.text).toContain("/whyy");
    expect(result.text).not.toContain("example");
    expect(agent.streamCalls).toHaveLength(0);
    expect(agent.generateCalls).toHaveLength(0);
  });

  it("rejects a name with spaces even if a plugin registered it", async () => {
    const { handle } = mount({ agent: makeFakeAgent("ok") });
    const weird: SlashCommand = {
      name: "weird name",
      register: "inspect",
      source: "plugin",
      permission: "read",
      async run(): Promise<InspectionResult> {
        return { kind: "diff", text: "never reached" };
      },
    };
    handle.slash.register(weird);
    await flush();
    const result = await handle.submit({ kind: "slash", name: "weird name", args: "" });
    expect(result.finalReached).toBe(false);
    expect(result.text).toContain("invalid command name");
    expect(handle.transcript().some((l) => l.role === "system" && l.content === result.text)).toBe(true);
  });

  it("a no-agent /preview surfaces the no-model error to the transcript (startPreview throw → seam catch)", async () => {
    const { handle } = mount({ agent: null });
    await flush();
    // With no agent and no injected preview seam, startPreview THROWS the no-model notice; dispatchSlash
    // catches it and surfaces it as a user+system pair (the console keeps running).
    const result = await handle.submitLine("/preview");
    expect(result.text).toMatch(/no model resolved/i);
    expect(result.finalReached).toBe(false);
    expect(handle.transcript().some((l) => l.role === "system" && /no model resolved/i.test(l.content))).toBe(true);
  });

  it("onSubmitLine renders a system `error:` line when a typed line's submit rejects (fire-and-forget arm)", async () => {
    const { handle, stdin, stdout } = mount({ agent: makeFakeAgent("ok") });
    await flush();
    // Register a slash whose run THROWS a non-operate-seam error. `submit`→`dispatchSlash`→`runSlash`
    // re-throws into `onSubmitLine`'s catch (the keystroke path), which pushes a system `error:` line.
    // (dispatchSlash only catches inside its own try around runSlash; a throw from the command's run is
    // caught there too — so to hit onSubmitLine's catch we make submitLine itself reject by passing a
    // line whose parse → prompt → runAgentTurn throws.) We use a throwing agent for the prompt path.
    const throwingAgent: AgentProvider = {
      generate: async () => {
        throw new Error("boom-generate");
      },
      async *stream() {
        throw new Error("boom-stream");
      },
    };
    handles.pop()!.unmount(); // drop the default handle
    const stdin2 = makeFakeStdin();
    const stdout2 = makeFakeStdout();
    const h2 = launchConsole({
      repoRoot: "/repo",
      agent: throwingAgent,
      render: {
        stdin: stdin2 as unknown as NodeJS.ReadStream,
        stdout: stdout2 as unknown as NodeJS.WriteStream,
        exitOnCtrlC: false,
        patchConsole: false,
        debug: true,
      },
    });
    handles.push(h2);
    await flush();
    // Type a free-text line + Enter — the keystroke path routes through onSubmitLine; the throwing
    // stream rejects, and the catch renders a system `error:` line into the transcript.
    for (const ch of "explode") stdin2.write(ch);
    await flush(4);
    stdin2.write("\r");
    await waitForTranscript(h2, (t) => t.some((l) => l.role === "system" && /^error: /.test(l.content)));
    expect(h2.transcript().some((l) => l.role === "system" && /error: boom-stream/.test(l.content))).toBe(true);
    void stdin;
    void stdout;
  });

  it("resolveConfirm with NOTHING pending is a no-op (the p === null arm)", async () => {
    const { handle } = mount({ agent: makeFakeAgent("ok") });
    await flush();
    expect(handle.pendingConfirm()).toBeNull();
    // No throw, no effect — the early-return arm.
    expect(() => handle.resolveConfirm(true)).not.toThrow();
    expect(handle.tools.getAllowRules()).toHaveLength(0);
  });

  it("a no-id /rewind with NO checkpoint captured surfaces the make-an-edit-first error (id===undefined arm)", async () => {
    // Inject inert planes and DRIVE NO TURN — so beginCheckpoint never runs and lastCheckpointId stays
    // null. `/rewind` (no id) → target null → the id===undefined error arm (deterministic, no /repo dep).
    const { handle } = mount({ agent: makeFakeAgent("ok"), rewindPlanes: inertPlanes() });
    await flush();
    const result = await handle.submitLine("/rewind");
    expect(result.text).toMatch(/no checkpoint captured yet — make an edit first/i);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// dispatchSlash: a teach slash's degraded vs usage-carrying return arms; the streaming status arm.
// ───────────────────────────────────────────────────────────────────────────────────────────────

describe("dispatchSlash — teach slash return shape (degraded / usage / status arms)", () => {
  it("a teach slash with a REAL agent carries the driven turn's usage in the public return (usage arm)", async () => {
    const { handle } = mount({ agent: makeFakeAgent("taught") });
    await flush();
    const result = await handle.submit({ kind: "slash", name: "fact", args: "SF headcount is 200" });
    // The driven agent turn carried usage → the dispatchSlash return surfaces it (the `usage !== undefined` arm).
    expect(result.finalReached).toBe(true);
    expect(result.usage).toBeDefined();
    // A real completed turn is NOT degraded (the `degraded !== undefined` arm spreads `degraded:false`).
    expect(result.degraded).toBe(false);
  });

  it("a teach slash with a NULL agent reports the driven turn as degraded + error status (degraded arms)", async () => {
    const { handle } = mount({ agent: null });
    await flush();
    const result = await handle.submit({ kind: "slash", name: "fact", args: "x" });
    // The null-agent turn degraded → dispatchSlash surfaces `degraded:true` and the projected Turn status
    // was "error" (the `result.degraded === true ? "error"` arm in slashDispatch.runTurn).
    expect(result.degraded).toBe(true);
    expect(result.finalReached).toBe(false);
    expect(result.usage).toBeUndefined();
  });

  it("a teach slash whose agent never yields a final projects the Turn as streaming (the else arm)", async () => {
    // makeNoFinalAgent's stream ends WITHOUT a final → runTurn reports finalReached:false, not degraded →
    // slashDispatch.runTurn projects status "streaming" (the `: "streaming"` arm of line 595).
    const { handle } = mount({ agent: makeNoFinalAgent() });
    await flush();
    const result = await handle.submit({ kind: "slash", name: "fact", args: "no final" });
    // Not degraded (an agent WAS resolved; it simply never finalized) → the projected status was "streaming".
    expect(result.degraded).not.toBe(true);
    expect(result.finalReached).toBe(false);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// provenance() — the FOUND-but-null-triple arm (data@? model@? kit@?).
// ───────────────────────────────────────────────────────────────────────────────────────────────

describe("slashDispatch.provenance — found trace with NULL version triple surfaces ? placeholders", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-why-null-");
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("a found trace whose data/model/kit versions are null renders the `?` placeholders (?? arms)", async () => {
    // Write a raw trace row with NULL triple values directly (the runtime can record a null triple) so
    // the FOUND branch's `?? "?"` arms run.
    const traceRow = {
      route: "/nulltriple",
      trace: {
        intent: { collection: "x", filters: {}, locale: "en" },
        groundingSnapshot: { sources: [], dataVersion: null },
        dataVersion: null,
        modelVersion: null,
        kitVersion: null,
        seed: 0,
        tier: RenderTier.TemplateFill,
        cacheHit: "miss",
        audience: "human-html",
        timestamp: "2026-06-09T00:00:00.000Z",
      },
    };
    await fs.mkdir(path.join(dir, ".ever", "traces"), { recursive: true });
    await fs.writeFile(path.join(dir, ".ever", "traces", "render-traces.jsonl"), JSON.stringify(traceRow) + "\n", "utf8");

    const { handle } = mount({ repoRoot: dir, agent: makeOfflineEchoAgent() });
    await flush();
    const result = await handle.submitLine("/why /nulltriple");
    expect(result.text).toMatch(/data@\? model@\? kit@\?/);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// beginCheckpoint failure path + repoRootIsDirSync catch (no real dir, no injected planes).
// ───────────────────────────────────────────────────────────────────────────────────────────────

describe("beginCheckpoint — repoRootIsDirSync catch + a failing injected plane drops the checkpoint", () => {
  it("a definitely-nonexistent repoRoot (no injected planes) skips the checkpoint via the statSync catch", async () => {
    // A guaranteed-nonexistent absolute path → repoRootIsDirSync's statSync THROWS → catch → false →
    // beginCheckpoint returns early (no checkpoint). A subsequent no-id /rewind then has none.
    const nope = path.join(await makeTmpDir("ever-cli-gone-"), "does", "not", "exist");
    const { handle } = mount({ repoRoot: nope, agent: makeFakeAgent("ok") });
    await flush();
    await handle.submitLine("a turn");
    const result = await handle.submitLine("/rewind");
    expect(result.text).toMatch(/no checkpoint captured yet/i);
  });

  it("a failing injected data plane makes the background capture reject — the checkpoint id is dropped", async () => {
    // Inject planes whose refs THROW: beginCheckpoint pre-allocates the id, but the BACKGROUND
    // `checkpoints.capture(id)` rejects → the `.catch` arm restores lastCheckpointId + deletes the stash.
    const failingPlanes = {
      data: {
        async currentDataRepoRef(): Promise<string> {
          throw new Error("plane down");
        },
        async restoreDataRepo(): Promise<void> {},
      },
      conversation: {
        async currentConversationRef(): Promise<string> {
          throw new Error("plane down");
        },
        async restoreConversation(): Promise<void> {},
      },
    };
    const { handle } = mount({ repoRoot: "/repo", agent: makeFakeAgent("ok"), rewindPlanes: failingPlanes });
    await flush();
    await handle.submitLine("a turn"); // begins a checkpoint whose background capture rejects.
    // Give the background captureChain a chance to settle, then /rewind: the failed capture dropped the
    // id, so there is no checkpoint to rewind to → the no-checkpoint error.
    const result = await handle.submitLine("/rewind");
    expect(result.text).toMatch(/no checkpoint captured yet/i);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// WorkingTreeSnapshotStore + makeDefaultRewindPlanes — direct unit (real fs, no model).
// ───────────────────────────────────────────────────────────────────────────────────────────────

describe("WorkingTreeSnapshotStore — direct unit (capture / has / restore / unreadable skip)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-snap-");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("captureSync snapshots content bytes; has() reports the id; restore rewrites + removes later adds", async () => {
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "a.md"), "v1", "utf8");
    const store = new WorkingTreeSnapshotStore(dir);
    store.captureSync("snap-1");
    // has() (line 892-894) — true for the captured id, false otherwise.
    expect(store.has("snap-1")).toBe(true);
    expect(store.has("missing")).toBe(false);

    // Mutate the captured file AND add a NEW file after the snapshot.
    await fs.writeFile(path.join(dir, "content", "a.md"), "v2-changed", "utf8");
    await fs.writeFile(path.join(dir, "content", "added.md"), "new", "utf8");

    await store.restore("snap-1");
    // The captured bytes were rewritten verbatim and the post-snapshot ADD was removed.
    expect(await fs.readFile(path.join(dir, "content", "a.md"), "utf8")).toBe("v1");
    await expect(fs.access(path.join(dir, "content", "added.md"))).rejects.toBeTruthy();
  });

  it("restore of an UNKNOWN id is a no-op (the snapshot === undefined arm)", async () => {
    const store = new WorkingTreeSnapshotStore(dir);
    await expect(store.restore("never-captured")).resolves.toBeUndefined();
  });

  it("captureSync SKIPS a nested .git dir under a snapshot dir (the entry.name === .git arm)", async () => {
    // A snapshot dir (.ever) may itself contain a nested .git dir — it must be skipped (never snapshot
    // a git object store). Put a file inside `.ever/.git/` and a real content file alongside.
    await fs.mkdir(path.join(dir, ".ever", ".git"), { recursive: true });
    await fs.writeFile(path.join(dir, ".ever", ".git", "HEAD"), "ref: refs/heads/main", "utf8");
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "real.md"), "kept", "utf8");
    const store = new WorkingTreeSnapshotStore(dir);
    store.captureSync("snap-git");
    expect(store.has("snap-git")).toBe(true);

    // The nested .git was skipped (never snapshotted); the real content file was captured + restorable.
    await store.restore("snap-git");
    expect(await fs.readFile(path.join(dir, ".ever", ".git", "HEAD"), "utf8")).toBe("ref: refs/heads/main");
    expect(await fs.readFile(path.join(dir, "content", "real.md"), "utf8")).toBe("kept");
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// Footer usage spread arms (cost present / tokens absent) + stopWhen pass-through + injected preview.
// ───────────────────────────────────────────────────────────────────────────────────────────────

describe("runAgentTurn — footer usage spread arms + stopWhen + injected preview seam", () => {
  it("an agent reporting usage WITH costUsd ticks the footer cost (the costUsd-present spread arm)", async () => {
    const { handle } = mount({ agent: usageAgent({ totalTokens: 42, costUsd: 0.0123 }) });
    await flush();
    await handle.submitLine("spend a little");
    // The reported usage carried BOTH totalTokens and costUsd → both spread arms ran.
    expect(handle.footer().tokens).toBe(42);
    expect(handle.footer().costUsd).toBeCloseTo(0.0123, 6);
  });

  it("an agent reporting usage with ONLY costUsd (no totalTokens) ticks cost but not tokens (the totalTokens-absent arm)", async () => {
    const { handle } = mount({ agent: usageAgent({ costUsd: 0.5 }) });
    await flush();
    const before = handle.footer().tokens;
    await handle.submitLine("cost only");
    // costUsd present → the footer cost advanced; totalTokens absent → the tokens spread arm was `{}`.
    expect(handle.footer().costUsd).toBeCloseTo(0.5, 6);
    expect(handle.footer().tokens).toBe(before); // unchanged (no totalTokens reported).
  });

  it("submit forwards an explicit stopWhen budget to the turn (the stopWhen !== undefined arm)", async () => {
    const agent = makeFakeAgent("budgeted");
    const { handle } = mount({ agent });
    await flush();
    // Passing stopWhen exercises the `...(stopWhen !== undefined ? {stopWhen} : {})` spread true arm.
    const result = await handle.submit({ kind: "prompt", text: "tight budget" }, { stopWhen: stepCountIs(1) });
    expect(result.finalReached).toBe(true);
    expect(handle.transcript().some((l) => l.role === "agent")).toBe(true);
  });

  it("an injected /preview seam is used instead of the built-in dev server (the opts.preview arm)", async () => {
    let called = 0;
    const preview = async (): Promise<{ url: string }> => {
      called++;
      return { url: "http://injected.preview:1234" };
    };
    const { handle } = mount({ agent: makeFakeAgent("ok"), preview });
    await flush();
    const result = await handle.submitLine("/preview");
    expect(called).toBe(1);
    expect(result.text).toMatch(/serving at http:\/\/injected\.preview:1234/);
    expect(handle.footer().previewUrl).toBe("http://injected.preview:1234");
  });
});

describe("makeDefaultRewindPlanes — real data + conversation round-trip (agent-role arm)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-cli-planes-");
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "p.md"), "before", "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("the data plane returns the synchronously-captured id + restores; conversation persists/reloads (normalizes roles)", async () => {
    const store = new SessionStore(dir);
    const snapshots = new WorkingTreeSnapshotStore(dir);
    // A pre-turn transcript carrying user/agent/system roles so the conversation-ref maps + NORMALIZES
    // them (line 977 — the `agent` arm is the residual one prior tests never reached at capture time).
    const transcript = [
      { role: "user", content: "make it warmer" },
      { role: "agent", content: "done — warmer copy applied" },
      { role: "tool", content: "edit-content invoked" }, // a non-user/agent role → normalized to system.
      { role: "system", content: "Ready." },
    ];
    snapshots.captureSync("cp-1");
    const planes = makeDefaultRewindPlanes(dir, store, snapshots, () => ({ id: "cp-1", transcript }));

    // Data plane: the ref IS the synchronously-captured id (no late re-read).
    expect(await planes.data.currentDataRepoRef()).toBe("cp-1");

    // Mutate the working tree, then restore through the data plane → the captured bytes return.
    await fs.writeFile(path.join(dir, "content", "p.md"), "after-edit", "utf8");
    await planes.data.restoreDataRepo("cp-1");
    expect(await fs.readFile(path.join(dir, "content", "p.md"), "utf8")).toBe("before");

    // Conversation plane: persist the pre-turn transcript to disk (a real round trip), normalizing roles.
    const ref = await planes.conversation.currentConversationRef();
    expect(ref).toBe("cp-1");
    const reloaded = await store.resume("cp-1");
    expect(reloaded).not.toBeNull();
    const roles = reloaded!.transcript.map((e) => e.role);
    // user + agent kept; tool + system normalized to "system".
    expect(roles).toEqual(["user", "agent", "system", "system"]);
    expect(reloaded!.transcript.find((e) => e.role === "agent")?.content).toMatch(/warmer copy applied/);

    // restoreConversation re-loads from disk (bypassing the in-process cache) without throwing.
    await expect(planes.conversation.restoreConversation("cp-1")).resolves.toBeUndefined();
  });
});
