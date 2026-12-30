/**
 * console/launch — mount the Ink app for bare `0` and wire session + provider + slash registry
 * (§39). This is the dispatch target for the bare-`0` console branch.
 *
 * The model vendor appears nowhere here: the console drives the resolved `AgentProvider` the
 * kernel handed us (Principle 8); the footer reflects whatever the Gateway routed.
 *
 * Realized (M2 — the interactive shell the audit found missing):
 *   (a) the Ink INPUT LINE reads keystrokes (Ink `useInput`) → on Enter routes the typed line to
 *       `handle.submit` (slash vs free text decided by the registry parse);
 *   (b) a render-state container (React `useState`) appends each `TurnResult`'s entries to the
 *       transcript and shows the streaming `liveStep`, RE-RENDERING via Ink's reconciler on update;
 *   (c) a `prompt`-mode confirm component (approve/deny) resolves the permission gate's `ask` so a
 *       gated write can be approved interactively (granting a standing allow-rule, FR-008);
 *   (d) live FOOTER updates (model · mode · cost · preview URL) flow through the same state container.
 * The non-interactive programmatic `submit` path is kept intact for tests + embedders.
 */

import React from "react";
import { render, type RenderOptions, type Instance } from "ink";
import * as nodeFs from "node:fs";
import * as path from "node:path";
import type { AgentProvider } from "@ever-zero/core";
import { App, type PendingConfirm } from "./app.js";
import { pageDiff } from "./create-page.js";
import { newSession, SessionStore } from "./session.js";
import { AllowRuleStore } from "./allow-rule-store.js";
import { createSlashRegistry, runSlash, type SlashRegistry } from "./slash-registry.js";
import { ToolHost } from "./tool-host.js";
import {
  initialFooter,
  withDeployedUrl,
  withMode,
  withModel,
  withPreviewUrl,
  withUsage,
  type FooterState,
} from "./footer-state.js";
import { registerMcpPrompts } from "./commands/mcp-prompts.js";
import { ConsoleHookBridge, type HookableBus } from "./hooks/bus-bridge.js";
import { runTurn, NO_AGENT_NOTICE, type TurnResult } from "./turn-loop.js";
import { startDevServer, type DevServer } from "../dev-server.js";
import {
  CheckpointStore,
  type RewindDataPlane,
  type RewindConversationPlane,
} from "./session/rewind.js";
import type {
  AgenticConsoleSession,
  UserInput,
  ToolContext,
  TranscriptEntry,
  AllowRule,
  ConsoleTool,
  RepoEdit,
  ConsoleContext,
  SlashDispatch,
  Turn,
  InspectionResult,
  UndoResult,
} from "./contracts.js";
import { FiveModeGate } from "./permission/modes.js";
import { explainUrl } from "../provenance.js";
import type { ConsoleHook, McpPromptCommand } from "./contracts-v2.js";
import type { StopCondition } from "@ever-zero/core";

/** Per-turn options the programmatic `submit` accepts (all optional; defaults preserve behavior). */
export interface SubmitOptions {
  /** A tighter trajectory budget than the default `stepCountIs(20)` for this turn (§9.1). */
  readonly stopWhen?: StopCondition;
  /**
   * When `true`, `submit` THROWS the "no model resolved" error if no agent was provisioned (the
   * historical behavior). Defaults to `false`: with no agent, `submit` degrades gracefully to a
   * non-crashing `TurnResult` carrying the clear notice (`degraded: true`) — "do not crash" when no
   * model is provisioned (Principle 8). A caller that prefers the throw opts in.
   */
  readonly throwWhenNoAgent?: boolean;
}

export interface LaunchOptions {
  repoRoot: string;
  branch?: string;
  /** the resolved Agent the console renders against; null surfaces a "no model" notice. */
  agent: AgentProvider | null;
  /** the live preview URL once `0 dev` is up (footer). */
  previewUrl?: string;
  /**
   * The EXISTING kernel hookable bus (NFR-005). When provided, console hooks register onto it —
   * never a new bus. Console hooks gate tool calls through the one permission model (FR-019/-020).
   */
  bus?: HookableBus;
  /** Console hooks to register (over the kernel bus) + use as the PreToolUse gate (FR-019/-020). */
  hooks?: readonly ConsoleHook[];
  /**
   * The kernel-resolved console TOOLS mounted into the `ToolHost` at launch (gap #1, §40, FR-016).
   * Each is registered via `ToolHost.mount` so the agent receives a GATED toolset for every turn —
   * before this the host was built EMPTY (the agent always got `tools: {}`). The three sources
   * (`builtin`/`plugin`/`mcp`) all join here; every call still clears the one permission model
   * (NFR-004). Omitting it preserves the historical empty-host behavior (additive).
   */
  tools?: readonly ConsoleTool[];
  /** MCP prompts discovered from connected servers, surfaced as /mcp__<server>__<prompt> (FR-022). */
  mcpPrompts?: readonly McpPromptCommand[];
  /**
   * The routed model label shown in the footer (Principle 8 — whatever the Gateway resolved). When
   * omitted the footer shows the `resolving…` placeholder until {@link ConsoleHandle.setModel}.
   */
  model?: string;
  /**
   * True when the resolved Agent is the deterministic OFFLINE FLOOR (no model key configured) — it
   * ECHOES rather than calling a real model. Bare `0` sets it from `ctx.agentOffline`. When true, the
   * footer shows `offline` (not the misleading `resolving…` placeholder) and the seed line tells the
   * user how to connect a real model. Cosmetic + honest; does not change the offline behavior itself.
   */
  offline?: boolean;
  /**
   * The resolved `--profile <name>` overlay's name, shown in the session/footer when one was selected
   * (FR-028, CR-4). `bare.ts` populates it from `ctx.profile?.name`. Omitted ⇒ no profile selected
   * (the base config) — additive, no display change.
   */
  profileName?: string;
  /**
   * The in-console `/deploy` seam (FR-012, CR-1): reaches the resolved DeployTarget — the SAME seam
   * `0 deploy` does (a thin pass-through, Principle 8) — and returns the deployed URL + environment.
   * `bare.ts` populates it from `resolveDeployOps(ctx)`. When omitted, `/deploy` falls back to driving
   * an agent turn (the historical operate-slash behavior — no regression for the bare/test context).
   */
  deploy?: (args: string) => Promise<{ url: string; env: string }>;
  /**
   * OPTIONAL `/preview` seam override (CR-1/CR-2). By default `launchConsole` lazily starts the REAL
   * local `startDevServer` over `repoRoot` + the resolved agent. A caller (a test) may inject a seam
   * that returns a URL WITHOUT binding a port. When provided, this is used instead of the built-in
   * dev-server start; otherwise the built-in real server is used.
   */
  preview?: () => Promise<{ url: string }>;
  /**
   * OPTIONAL rewind planes override (CR-3). By default `launchConsole` builds a real
   * {@link RewindDataPlane} over the data repo's Git working tree (capture/restore HEAD) and a real
   * {@link RewindConversationPlane} over the live transcript + {@link SessionStore}. A test may inject
   * fakes. When omitted, the built-in real planes are used (creds-free local git).
   */
  rewindPlanes?: { data: RewindDataPlane; conversation: RewindConversationPlane };
  /**
   * OPTIONAL Ink render options (stdin/stdout streams, exitOnCtrlC, …) forwarded to `ink.render`.
   * Tests inject a fake TTY stdin here to simulate keystrokes WITHOUT a real terminal (creds-free).
   * Omitted in production so Ink uses `process.stdin`/`process.stdout`.
   */
  render?: RenderOptions;
  /**
   * The PER-REPO allow-rules previously granted for this repo (FR-008). `bare.ts` loads them from the
   * repo-scoped {@link AllowRuleStore} (`.ever/allow-rules.json`) BEFORE launch and passes them here so
   * a NEW `0` session SEEDS the gate with them — a rule granted in a prior session clears the matching
   * write WITHOUT re-asking. Omitted ⇒ the gate starts empty (a first launch / no prior grants).
   */
  seedAllowRules?: readonly AllowRule[];
  /**
   * The durable {@link AllowRuleStore} a newly-granted rule is APPENDED to (FR-008) so it survives into
   * the next session. `bare.ts` injects the repo-scoped store; a test injects one over a tmp repo. When
   * omitted, a grant persists only for the live session (the historical behavior — no regression).
   */
  allowRuleStore?: AllowRuleStore;
}

export interface ConsoleHandle {
  session: AgenticConsoleSession;
  slash: SlashRegistry;
  tools: ToolHost;
  store: SessionStore;
  /** the console-hook bridge onto the kernel bus, when a bus was provided (NFR-005). */
  hookBridge: ConsoleHookBridge | null;
  /**
   * Drive ONE streaming turn through the resolved agent, handing it the GATED toolset (the host)
   * so any tool the bounded loop calls clears the one permission model (FR-016/-020, NFR-004). This
   * is the programmatic turn driver the Ink input line calls; the interactive keyboard loop wraps it.
   *
   * Realized (M2): every call ALSO feeds the render-state container — the typed/programmatic line is
   * appended to the live transcript and the Ink tree re-renders — so the interactive shell and a test
   * observe the SAME transcript. With NO agent resolved it DEGRADES GRACEFULLY by default (a
   * non-crashing `TurnResult` carrying the "no model resolved" notice, `degraded: true`). A caller
   * that wants the historical throw passes `{ throwWhenNoAgent: true }`.
   */
  submit(input: UserInput, opts?: SubmitOptions): Promise<TurnResult>;
  /**
   * Route a RAW typed line (what a keystroke buffer produces) through the registry: a `/name args`
   * line parses to a slash `UserInput`, anything else is a free-text prompt. This is exactly what the
   * Ink input line calls on Enter; exposed so a test can assert a typed line routes to `submit`.
   */
  submitLine(line: string, opts?: SubmitOptions): Promise<TurnResult>;
  /** The live transcript lines currently rendered (append-only view; reflects every turn). */
  transcript(): ReadonlyArray<{ role: string; content: string }>;
  /** The current footer state (model · mode · cost · branch · preview), as rendered. */
  footer(): FooterState;
  /** Reflect the model the Gateway routed in the footer (Principle 8). Re-renders. */
  setModel(model: string): void;
  /** Reflect the live preview URL in the footer once `0 dev` is up (FR-013). Re-renders. */
  setPreviewUrl(url: string): void;
  /** Reflect a permission-mode change in BOTH the session and the footer (FR-014). Re-renders. */
  setMode(mode: AgenticConsoleSession["mode"]): void;
  /**
   * Resolve once the mounted Ink console has EXITED — wired to the Ink instance's `waitUntilExit()`
   * (which settles when the app unmounts, the user quits, or Ctrl-C/Ctrl-D ends the session). This is
   * the lifecycle hook the bare-`0` runtime AWAITS so `runBare` does not return — and the process does
   * not exit — until the interactive console actually ends (the hosted-console fix B): under a real
   * local TTY the session is already held open by Ink reading stdin, so awaiting this is a no-op for
   * local UX; under the no-TTY HOSTED floor (a spawned `0` with a piped/relayed stdin) nothing else
   * keeps the event loop alive after boot, so without this await `runBare` resolves and the worker
   * tears the PTY down in ~4s before the browser terminal ever attaches. Awaiting it makes the bare
   * console robust on the hosted floor while leaving local interactive behavior identical.
   */
  waitUntilExit(): Promise<void>;
  /**
   * The pending prompt-mode confirmation, if a gated write is awaiting approval; otherwise null. The
   * Ink `<Confirm/>` line reads y/n and resolves it; a test drives it via {@link resolveConfirm}.
   */
  pendingConfirm(): PendingConfirm | null;
  /**
   * Resolve a pending prompt-mode confirmation programmatically (what pressing y/n does). Approving
   * grants a standing allow-rule for the awaited write so it (and future matches) clear the gate
   * (FR-008); denying leaves the rule absent. No-op when nothing is pending.
   */
  resolveConfirm(approved: boolean): void;
  /**
   * Surface a prompt-mode confirmation for an awaited write and resolve once the user (or a test)
   * decides via the Ink `<Confirm/>` line (or {@link resolveConfirm}). Approving grants the supplied
   * standing allow-rule so the write — and future matches — clear the gate (FR-008). This is the
   * interactive arm of the `prompt` permission mode: the gate's `confirm` decision routes HERE for a
   * human y/n, instead of an unconditional `ask` stop.
   */
  requestConfirm(description: string, grant: AllowRule): Promise<boolean>;
  /** unmount the Ink app (test/teardown). */
  unmount(): void;
}

/**
 * Launch the agentic console. Returns a handle so a caller (or a test) can drive turns and tear
 * down. The Ink render loop reads keyboard input (Ink `useInput`) and re-renders the transcript +
 * footer from a `useState` container as each turn completes.
 *
 * Realized: the handle's `submit(input)` drives one streaming turn through the resolved agent via
 * `turn-loop.runTurn`, handing it the GATED toolset (the `ToolHost`) so any tool the bounded loop
 * calls clears the one permission model (FR-016/-020, NFR-004) — AND appends the produced entries to
 * the live transcript so the Ink tree re-renders.
 */
export function launchConsole(opts: LaunchOptions): ConsoleHandle {
  const session = newSession(opts.repoRoot, opts.branch ?? "main");
  const slash = createSlashRegistry();
  const tools = new ToolHost({ prepareEdit });
  const store = new SessionStore(opts.repoRoot);
  // FR-008: SEED the gate + the session with the PER-REPO allow-rules the operator standing-approved in
  // a PRIOR session (loaded by the caller from `.ever/allow-rules.json` via {@link AllowRuleStore}). A
  // NEW session starts fresh, so without this re-seed a granted rule would not survive a relaunch. The
  // store is kept for the grant path below (persist newly-granted rules so they survive the NEXT launch).
  const allowRuleStore = opts.allowRuleStore;
  if (opts.seedAllowRules && opts.seedAllowRules.length > 0) {
    // The gate reads `tools.getAllowRules()` (see the rewrite/undo evaluate calls), so seeding the
    // ToolHost is what actually clears a previously-granted write on this new session (FR-008).
    tools.setAllowRules(opts.seedAllowRules);
  }

  // MOUNT the kernel-resolved console tools into the host (gap #1, §40, FR-016). Before this the
  // host was built EMPTY and nothing called `tools.mount()`, so the agent always received `tools:{}`.
  // Now every resolved tool (builtin/plugin/mcp) is registered, so a turn hands the agent a real,
  // GATED toolset — every call still clears the one permission model (NFR-004).
  if (opts.tools && opts.tools.length > 0) {
    for (const tool of opts.tools) tools.mount(tool);
  }

  // Surface discovered MCP prompts as /mcp__<server>__<prompt> commands, gated by the one model.
  if (opts.mcpPrompts && opts.mcpPrompts.length > 0) {
    registerMcpPrompts(slash, opts.mcpPrompts);
  }

  // Register console hooks onto the EXISTING kernel bus (NFR-005) and as the PreToolUse gate.
  let hookBridge: ConsoleHookBridge | null = null;
  if (opts.hooks && opts.hooks.length > 0) {
    for (const hook of opts.hooks) tools.addHook(hook);
    if (opts.bus !== undefined) {
      hookBridge = new ConsoleHookBridge(opts.bus);
      hookBridge.registerAll(opts.hooks);
    }
  }

  // --- The render-state container the Ink tree re-renders from (FR-003/-013) ---------------------
  // `App` is a pure layout function; the live state (transcript, liveStep, footer, pending confirm)
  // lives in `ConsoleRoot` (a useState container). Mutating it via the setters below makes Ink's
  // reconciler re-render — the keystroke loop, a programmatic submit, and a footer update all go
  // through the SAME container, so what a test reads is exactly what the terminal shows.
  let initialFooterState = initialFooter(session.repo.branch, session.mode);
  if (opts.previewUrl !== undefined) initialFooterState = withPreviewUrl(initialFooterState, opts.previewUrl);
  if (opts.model !== undefined) initialFooterState = withModel(initialFooterState, opts.model);
  // OFFLINE FLOOR: show an honest `offline` label instead of the `resolving…` placeholder (which never
  // updates because there is no model to route). A caller that already set an explicit `model` wins.
  else if (opts.offline === true) initialFooterState = withModel(initialFooterState, "offline (no model)");

  const seedLines: Array<{ role: string; content: string }> = [
    {
      role: "system",
      content:
        opts.agent === null
          ? NO_AGENT_NOTICE
          : opts.offline === true
            ? // Newline-separated so the hint reads as a tidy list (Ink renders `\n` as line breaks),
              // not one wall of text. Surfaces the zero-config local path (the auto-detect offer) first.
              "Running OFFLINE — deterministic echo, no model. Replies are placeholders.\n" +
              "Have a local model already? Restart `0` and it will offer to use a running Ollama/vLLM/LM Studio,\n" +
              "or an installed Claude Code / Codex CLI — no API key needed.\n" +
              "Otherwise, to connect a hosted model:\n" +
              "  1) `0 add openrouter`\n" +
              "  2) set OPENROUTER_API_KEY in your environment\n" +
              "  3) add an `agent:` block to ever.yml (model: { vendor: anthropic, name: claude-sonnet-4.6 })\n" +
              "  4) restart `0`\n" +
              "(or use AI_GATEWAY_API_KEY with the default `ai-sdk` provider)\n" +
              "/help lists commands · /quit (or Ctrl-C) to exit."
            : "Ready. Type a sentence, or a /command. /help lists commands; /quit (or Ctrl-C) to exit.",
    },
    // CR-4: when a `--profile <name>` overlay was selected, surface it in the seed transcript so the
    // operator can confirm the console is rendering against the overlaid config (FR-028). Omitted when
    // no profile is active (no display change for the base config).
    ...(opts.profileName !== undefined
      ? [{ role: "system", content: `profile: ${opts.profileName} (overlay applied to ever.yml).` }]
      : []),
  ];

  // The container's setState bridges, captured from inside `ConsoleRoot` so the imperative handle can
  // drive the same React state the keyboard loop drives.
  //
  // These `() => {}` NO-OP INITIALIZERS are defense-in-depth, never invoked: `render(ConsoleRoot)` (below)
  // runs the component SYNCHRONOUSLY before `launchConsole` returns, and the component reassigns every one
  // of these to the live React setter DURING that first render — so by the time any handle method or the
  // keystroke loop could call them, the real setter is already in place. The pre-publish window the no-op
  // guards does not exist under Ink's synchronous initial render, so each placeholder body is unreachable.
  /* v8 ignore next 6 — defense-in-depth no-op placeholders; reassigned synchronously during the first render (above). */
  let pushEntries: (lines: ReadonlyArray<{ role: string; content: string }>) => void = () => {};
  let replaceTranscript: (lines: ReadonlyArray<{ role: string; content: string }>) => void = () => {};
  let setLiveStep: (text: string | null) => void = () => {};
  let setFooterState: (f: FooterState) => void = () => {};
  let setPending: (p: PendingConfirm | null) => void = () => {};
  let setInputActive: (active: boolean) => void = () => {};

  // Snapshots so the handle's synchronous getters (`transcript()`, `footer()`) read current state
  // without reaching into React internals.
  let linesSnapshot: ReadonlyArray<{ role: string; content: string }> = seedLines;
  let footerSnapshot: FooterState = initialFooterState;
  let pendingSnapshot: PendingConfirm | null = null;

  // Only edits that the tool successfully applied belong in /diff, /review and /undo.
  interface AppliedEdit {
    readonly edit: RepoEdit;
    /** Absolute path of the touched data file (resolved from `edit.path` under the repo root). */
    readonly absPath: string;
    /** The file's bytes BEFORE the write, or `null` if the write created the file (undo deletes it). */
    readonly preImage: string | null;
  }
  const editsLog: AppliedEdit[] = [];

  // The most recent agent TurnResult a dispatched slash drove (via `slashDispatch.runTurn`), so the
  // dispatched-slash return shape can surface the real agent text (the transcript already has it).
  let lastDispatchedTurn: TurnResult | null = null;

  // The lazily-started local dev server backing `/preview` (CR-1/CR-2). Kept on a closure var so a
  // second `/preview` reuses the running instance (double-start guard) and `unmount` can close it.
  let devServer: DevServer | null = null;
  const createdPages = new Set<string>();
  let newPagesOnly = false;
  let closed = false;
  const activeTurns = new Set<ToolContext>();

  // The real rewind planes + checkpoint store (CR-3). The DEFAULT data plane snapshots the working tree
  // SYNCHRONOUSLY at turn start (via `WorkingTreeSnapshotStore`) so it captures the exact pre-turn bytes
  // and adds no async hop to the keystroke render path; the conversation plane persists the pre-turn
  // transcript into the `SessionStore` (durable, FR-015). A test may inject fakes via `opts.rewindPlanes`.
  const snapshots = new WorkingTreeSnapshotStore(session.repo.root);
  // The synchronously-captured values the default planes read for the IN-FLIGHT checkpoint (set by
  // `beginCheckpoint` before the turn streams), so a (possibly background) `capture(id)` reads PRE-turn
  // state rather than a live one.
  let pendingCheckpoint: { id: string; transcript: ReadonlyArray<{ role: string; content: string }> } = {
    id: "",
    transcript: [],
  };
  const rewindPlanes =
    opts.rewindPlanes ?? makeDefaultRewindPlanes(session.repo.root, store, snapshots, () => pendingCheckpoint);
  const checkpoints = new CheckpointStore(rewindPlanes.data, rewindPlanes.conversation);
  // The captured transcript snapshots keyed by checkpoint id, so a rewind can restore the live
  // render-state container (the conversation plane records the ref; this holds the bytes to restore).
  const checkpointTranscripts = new Map<string, ReadonlyArray<{ role: string; content: string }>>();
  let lastCheckpointId: string | null = null;
  let captureSeq = 0;

  const toolCtxFor = (input: UserInput): ToolContext => ({
    ...(input.kind === "prompt" ? { isPromptExcerpt: (copy: string) => input.text.includes(copy) } : {}),
    sessionId: session.id,
    mode: session.mode,
    repoRoot: session.repo.root,
  });

  /** The full console context a parsed slash `run` executes against — carries the live dispatch seam. */
  const consoleCtxFor = (): ConsoleContext => ({
    sessionId: session.id,
    mode: session.mode,
    repoRoot: session.repo.root,
    dispatch: slashDispatch,
  });

  // The COMPLETED line the input buffer hands us on Enter. Defined before `ConsoleRoot` so the input
  // line can call it; assigned to call `submitLine` once the handle's closures exist.
  /* v8 ignore next — defense-in-depth no-op placeholder; reassigned to the real `submitLine` driver below before any Enter can fire. */
  let onSubmitLine: (line: string) => void = () => {};

  // Exit hook for Ctrl-C / Ctrl-D / `/quit` / `/exit`. Defined before `ConsoleRoot` so the input line
  // can call it; assigned to the real teardown once `instance` exists.
  /* v8 ignore next — defense-in-depth no-op placeholder; reassigned to the real exit below before any key can fire. */
  let onExitConsole: () => void = () => {};

  function ConsoleRoot(): React.ReactElement {
    const [lines, setLines] = React.useState<ReadonlyArray<{ role: string; content: string }>>(seedLines);
    const [liveStep, setLive] = React.useState<string | null>(null);
    const [footer, setFooter] = React.useState<FooterState>(initialFooterState);
    const [pending, setPendingState] = React.useState<PendingConfirm | null>(null);
    const [inputActive, setActive] = React.useState<boolean>(true);

    // Publish the setters DURING render (React's setState functions are stable, so capturing them
    // here is safe) so the imperative handle drives the SAME React state the keyboard loop drives —
    // with NO mount-effect timing dependency: `handle.submit` works even if called before any tick.
    // The setters both call setState (which schedules a re-render) AND keep the synchronous snapshot
    // in lock-step so the handle's getters (`transcript()`, `footer()`) read current state.
    pushEntries = (incoming) =>
      setLines((prev) => {
        const next = [...prev, ...incoming];
        linesSnapshot = next;
        return next;
      });
    // REPLACE the whole transcript (the `/rewind` restore path, CR-3): set the live container to a
    // captured snapshot so the Ink tree re-renders the rolled-back conversation. Keeps `linesSnapshot`
    // in lock-step so the handle's `transcript()` getter reads the restored state synchronously.
    replaceTranscript = (next) => {
      linesSnapshot = next;
      setLines(next);
    };
    setLiveStep = (text) => setLive(text);
    setFooterState = (f) => {
      footerSnapshot = f;
      setFooter(f);
    };
    setPending = (p) => {
      pendingSnapshot = p;
      setPendingState(p);
    };
    setInputActive = (active) => setActive(active);

    linesSnapshot = lines;
    footerSnapshot = footer;
    pendingSnapshot = pending;

    return React.createElement(App, {
      session,
      footer,
      lines,
      liveStep,
      pendingConfirm: pending,
      inputActive,
      onSubmit: (line: string) => onSubmitLine(line),
      onExit: () => onExitConsole(),
    });
  }

  const instance: Instance = render(React.createElement(ConsoleRoot), opts.render);

  /** Convert a typed line into the structured `UserInput` the turn loop runs (slash vs free text). */
  function parseLine(line: string): UserInput {
    const trimmed = line.trim();
    if (trimmed.startsWith("/")) {
      const parsed = slash.parse(trimmed);
      if (parsed.ok) return { kind: "slash", name: parsed.name, args: parsed.args };
      // A malformed slash line is surfaced as a prompt carrying the registry's guidance — it never
      // silently vanishes (slash-command.ts: reject with guidance, never fall through silently).
      return { kind: "prompt", text: trimmed };
    }
    return { kind: "prompt", text: trimmed };
  }

  /** Append a turn's transcript entries into the live render-state container (re-renders). */
  function appendTurn(result: TurnResult): void {
    const mapped = result.entries.map((entry: TranscriptEntry) => ({
      role: entry.role,
      content: entry.content,
    }));
    if (mapped.length > 0) pushEntries(mapped);
  }

  /**
   * Drive ONE streaming turn through the resolved agent — the low-level turn path. A slash `run`'s
   * `dispatch.runTurn` and a free-text `submit` both reach the agent THROUGH here, so a teach/direct/
   * operate slash executes via the SAME resolved provider + gate a typed prompt does (NFR-004). It
   * appends the produced entries + ticks the footer usage; it never re-dispatches a slash (no loop).
   */
  async function runAgentTurn(input: UserInput, submitOpts: SubmitOptions = {}): Promise<TurnResult> {
    // CR-3: capture a checkpoint of the PRE-turn state so a later `/rewind` can roll the data repo +
    // conversation back to here. The TRANSCRIPT snapshot is taken SYNCHRONOUSLY now (so it reflects the
    // exact pre-turn lines); the git working-tree snapshot is kicked off WITHOUT blocking the stream
    // (so it adds no timing change to the keystroke-driven render path) and serialized so overlapping
    // turns never interleave their commits. A later `/rewind` awaits the in-flight capture first.
    beginCheckpoint();
    const toolCtx = toolCtxFor(input);
    activeTurns.add(toolCtx);
    setLiveStep("thinking…");
    setInputActive(false);
    try {
      // Hand the GATED toolset (the host) to the agent so the bounded loop clears the one model. A
      // null agent degrades gracefully inside `runTurn` (clear notice, no crash); a resolved agent
      // runs the gated turn. A caller may pass a tighter `stopWhen`; omitting it keeps `stepCountIs(20)`.
      //
      // ASK→CONFIRM BRIDGE (FR-006/-008): when a gated write `ask`s under prompt mode, the turn loop
      // routes HERE — surfacing the Ink `<Confirm/>` line and awaiting the user's y/n via the SAME
      // `requestConfirm` path the handle exposes. Approving grants a standing allow-rule for the edit,
      // so the turn loop re-runs the cleared call and the tool actually runs (no programmatic-only UX).
      const result = await runTurn(opts.agent, session.id, input, {
        host: tools,
        toolCtx,
        confirmGate: async ({ tool, edit }) => {
          const description = tool === "create-page"
            ? `${edit.path} (content, start local preview)\n${edit.diff.trimEnd()}`
            : `${edit.path} (${edit.target})`;
          return requestConfirm(description, grantFor(tool, edit));
        },
        ...(submitOpts.stopWhen !== undefined ? { stopWhen: submitOpts.stopWhen } : {}),
      });
      // Append the produced entries to the live transcript so the Ink tree re-renders (FR-003).
      appendTurn(result);
      // Accumulate the turn's REAL token/cost usage so the footer's spend updates per turn (NFR-007).
      // `result.usage.totalTokens` is the adapter's reported count (provider-ai-sdk `usage.totalTokens`,
      // agent.ts `#finish`) when present, else a deterministic token estimate over the projected text —
      // never a raw char-count. A degraded (no-agent) turn carries no usage, so the footer is unchanged.
      if (result.usage !== undefined) {
        setFooterState(
          withUsage(footerSnapshot, {
            ...(result.usage.totalTokens !== undefined ? { tokens: result.usage.totalTokens } : {}),
            ...(result.usage.costUsd !== undefined ? { costUsd: result.usage.costUsd } : {}),
          }),
        );
      }
      return result;
    } finally {
      setLiveStep(null);
      activeTurns.delete(toolCtx);
      setInputActive(activeTurns.size === 0);
    }
  }

  /**
   * The console's turn driver. A free-text prompt drives the agent directly; a SLASH that resolves to
   * a registered command is DISPATCHED to its `run` handler (the orphaned built-in handlers, now
   * wired) so `/why`·`/diff`·`/undo`·`/mode`·… actually execute. The `run` reaches the agent (for
   * teach/direct/operate) or the live read seam (for inspect) through {@link slashDispatch}; either way
   * `submit` returns a `TurnResult` and appends the outcome to the transcript so the surface re-renders.
   */
  async function submit(input: UserInput, submitOpts: SubmitOptions = {}): Promise<TurnResult> {
    if (opts.agent === null && submitOpts.throwWhenNoAgent === true) {
      // Opt-in historical behavior: a caller that prefers a hard error over a degraded turn.
      throw new Error(NO_AGENT_NOTICE);
    }
    // A slash that resolves to a registered command runs THROUGH its `run` handler (real dispatch).
    if (input.kind === "slash" && slash.has(input.name)) {
      return dispatchSlash(input, submitOpts);
    }
    return runAgentTurn(input, submitOpts);
  }

  /**
   * Dispatch a parsed slash to its registered command's `run` handler and surface the outcome. A
   * teach/direct/operate `run` returns a {@link Turn} (it called `dispatch.runTurn`, whose entries are
   * already in the transcript — so we DON'T double-append); an inspect `run` returns an
   * {@link InspectionResult} we render as a user+system pair in the transcript (read-only). The
   * returned `TurnResult` mirrors the public shape so the keystroke loop and a test see the same.
   */
  async function dispatchSlash(input: UserInput & { kind: "slash" }, submitOpts: SubmitOptions): Promise<TurnResult> {
    const line = `/${input.name}${input.args ? ` ${input.args}` : ""}`;
    // An OPERATE SEAM (`/preview`·`/deploy`·`/rewind`, CR-1/CR-2/CR-3) can throw a real operational
    // error (an unknown checkpoint, a no-target deploy, a no-agent preview). Surface it HONESTLY as a
    // user+system transcript pair rather than rejecting the whole submit — the console keeps running
    // and the operator sees the actionable message (mirrors the parse-error guidance path below).
    let run: Awaited<ReturnType<typeof runSlash>>;
    try {
      run = await runSlash(slash, line, consoleCtxFor());
    } catch (err) {
      const at = new Date().toISOString();
      const message = (err as Error).message;
      const entries: TranscriptEntry[] = [
        { turnId: `slash-${Date.now()}`, role: "user", content: line, at },
        { turnId: `slash-${Date.now()}`, role: "system", content: message, at },
      ];
      pushEntries(entries.map((e) => ({ role: e.role, content: e.content })));
      return { text: message, entries, finalReached: false };
    }
    if (!run.ok) {
      // Shouldn't happen (we checked has()), but surface the guidance honestly rather than crash.
      const at = new Date().toISOString();
      const entries: TranscriptEntry[] = [{ turnId: `slash-${Date.now()}`, role: "system", content: run.reason, at }];
      pushEntries(entries.map((e) => ({ role: e.role, content: e.content })));
      return { text: run.reason, entries, finalReached: false };
    }
    if ("status" in run.result) {
      const turn = run.result as Turn;
      // OPERATE SEAM (CR-1/CR-2/CR-3): a `/preview`·`/deploy`·`/rewind` Turn carries a structural
      // `note` (the URL / env / checkpoint id) and did NOT drive an agent turn (so its entries are NOT
      // already in the transcript). Echo the user slash + the result note as a user+system pair so the
      // surface re-renders, mirroring the inspect path.
      const note = (turn as unknown as { note?: unknown }).note;
      if (typeof note === "string") {
        const turnId = `slash-${Date.now()}`;
        const at = new Date().toISOString();
        const entries: TranscriptEntry[] = [
          { turnId, role: "user", content: line, at },
          { turnId, role: "system", content: note, at },
        ];
        pushEntries(entries.map((e) => ({ role: e.role, content: e.content })));
        return { text: note, entries, finalReached: turn.status === "applied" };
      }
      // Otherwise a real agent Turn — its entries were already appended by `runAgentTurn` (via
      // dispatch.runTurn). Echo the captured agent TurnResult so `submit`'s public return shape is
      // honest (text + usage), while NOT double-appending the entries (they're already in the transcript).
      const driven = lastDispatchedTurn;
      lastDispatchedTurn = null;
      return {
        // `driven` is ALWAYS set here: this arm runs only for a real agent Turn, which came from
        // `slashDispatch.runTurn` — and that ALWAYS assigns `lastDispatchedTurn` before returning. The
        // `?.`/`?? ""` and the `!== undefined` else of the `degraded` spread are defense-in-depth against
        // a `driven === null` / `degraded === undefined` that the runTurn contract makes impossible.
        /* v8 ignore next — defensive: `driven` is never null in this arm (runTurn always sets it). */
        text: driven?.text ?? "",
        entries: [],
        finalReached: turn.status === "applied",
        /* v8 ignore next — defensive: a driven turn always carries a defined `degraded` (false|true). */
        ...(driven?.degraded !== undefined ? { degraded: driven.degraded } : {}),
        ...(driven?.usage !== undefined ? { usage: driven.usage } : {}),
      };
    }
    // An InspectionResult (read-only): echo the user slash + render the inspection as a system line.
    const inspection = run.result as InspectionResult;
    void submitOpts; // inspect reads ignore turn budget; kept for signature parity.
    const turnId = `slash-${Date.now()}`;
    const at = new Date().toISOString();
    const entries: TranscriptEntry[] = [
      { turnId, role: "user", content: line, at },
      { turnId, role: "system", content: inspection.text, at },
    ];
    pushEntries(entries.map((e) => ({ role: e.role, content: e.content })));
    return { text: inspection.text, entries, finalReached: true };
  }

  async function submitLine(line: string, submitOpts: SubmitOptions = {}): Promise<TurnResult> {
    return submit(parseLine(line), submitOpts);
  }

  /**
   * The live execution seam threaded onto every parsed slash's {@link ConsoleContext}: the real
   * agent-turn path + the live session/provenance/usage reads. This is what makes a dispatched slash
   * ACTUALLY execute (teach/direct/operate drive a real turn; inspect reads real state) — creds-free.
   */
  const slashDispatch: SlashDispatch = {
    async runTurn(input: UserInput): Promise<Turn> {
      const result = await runAgentTurn(input);
      // Capture the real agent TurnResult so `dispatchSlash` can surface its text in the public return
      // shape (the transcript already carries the entries; this keeps `submit`'s value honest too).
      lastDispatchedTurn = result;
      const now = new Date().toISOString();
      // Project the agent TurnResult into a Turn: a degraded (no-agent) turn is reported as such; a
      // completed turn carries the session id + the framed slash/prompt and an applied status.
      return {
        id: `turn-${Date.now()}`,
        sessionId: session.id,
        prompt: input,
        edits: [],
        status: result.degraded === true ? "error" : result.finalReached ? "applied" : "streaming",
        startedAt: now,
        endedAt: now,
      };
    },
    help: () => slash.help(),
    // The LIVE transcript (the rendered lines), mapped to TranscriptEntry shape — not the empty
    // `session.transcript` (the live console keeps its transcript in the render-state container).
    transcript: (): readonly TranscriptEntry[] =>
      linesSnapshot.map((l, i) => ({
        turnId: `live-${i}`,
        role: l.role === "user" || l.role === "agent" ? l.role : "system",
        content: l.content,
        at: "",
      })),
    pendingEdits: () => editsLog.map((e) => e.edit),
    provenance: async (url: string): Promise<string> => {
      // READ-ONLY provenance for `/why <url>` — the same on-disk trace read `0 why` performs (FR-015).
      const prov = await explainUrl(session.repo.root, url);
      if (!prov.found) {
        // `explainUrl` returns `emptyProvenance` when not found, which ALWAYS sets `note` — so the
        // `?? <fallback>` arm is defense-in-depth against a future not-found shape that omits the note.
        /* v8 ignore next — defensive: emptyProvenance always sets `note`, so the `??` fallback is unreachable. */
        return prov.note ?? `no render trace found for ${url} — render it first, then /why.`;
      }
      const facts = prov.facts.length > 0 ? prov.facts.join(", ") : "(none)";
      const skills = prov.skills.length > 0 ? prov.skills.join(", ") : "(none)";
      const sources = prov.dataSources.length > 0 ? prov.dataSources.join(", ") : "(none)";
      return (
        `why ${prov.url} — facts: ${facts} · skills: ${skills} · data: ${sources} · ` +
        `data@${prov.triple.dataVersion ?? "?"} model@${prov.triple.modelVersion ?? "?"} kit@${prov.triple.kitVersion ?? "?"}`
      );
    },
    usage: () => ({ tokens: footerSnapshot.tokens, costUsd: footerSnapshot.costUsd }),
    // `/preview` (CR-1/CR-2): lazily start the REAL local dev server (or the injected seam), surface
    // its URL in the footer, and return it. A second call reuses the running instance (double-start
    // guard) so repeated `/preview` does not bind a new port.
    preview: async (): Promise<{ url: string }> => {
      const url = await startPreview();
      setFooterState(withPreviewUrl(footerSnapshot, url));
      return { url };
    },
    // `/deploy [--prod]` (CR-1): reach the resolved DeployTarget — the SAME seam `0 deploy` does — and
    // surface the deployed URL in the footer. With no deploy seam wired this is absent (the operate
    // slash falls back to an agent turn); with one wired, a no-target environment surfaces a clear
    // error to the transcript (never a silent success).
    ...(opts.deploy
      ? {
          deploy: async (args: string): Promise<{ url: string; env: string }> => {
            const out = await opts.deploy!(args);
            setFooterState(withDeployedUrl(footerSnapshot, out.url));
            return out;
          },
        }
      : {}),
    // `/rewind [id]` (CR-3): roll the data repo + conversation back to a captured checkpoint, together,
    // through the real planes — then restore the live transcript container so the Ink tree re-renders
    // the rolled-back conversation. With no id, rewinds to the most recent checkpoint.
    rewind: async (id?: string): Promise<{ checkpointId: string }> => {
      // Await any in-flight capture (the last turn's background snapshot) so `lastCheckpointId` points
      // at a fully-committed checkpoint before we restore (CR-3).
      await captureChain;
      const target = id ?? lastCheckpointId;
      if (target === null || !checkpoints.has(target)) {
        throw new Error(
          id !== undefined
            ? `unknown checkpoint "${id}" — nothing to /rewind to.`
            : "no checkpoint captured yet — make an edit first, then /rewind.",
        );
      }
      await checkpoints.rewind(target); // restores the data repo + the SessionStore conversation ref.
      // Restore the LIVE transcript container to the captured snapshot (the bytes the conversation ref
      // stands for) so the rolled-back conversation actually re-renders.
      const restored = checkpointTranscripts.get(target);
      if (restored !== undefined) replaceTranscript(restored);
      return { checkpointId: target };
    },
    checkpoints: (): ReadonlyArray<{ id: string }> => checkpoints.list().map((c) => ({ id: c.id })),
    // `/undo` (CR-7): REALLY revert the most recent session data edit by writing the inverse THROUGH
    // the one permission gate — the revert is itself a reviewable, permission-mediated repo edit, so a
    // `read-only`/`plan` mode REFUSES it (never a bypass, NFR-004). Single-step by design (this defers
    // multi-step stack depth). Restores the captured pre-image bytes (or deletes a file the edit
    // created), then pops the edit so a subsequent `/undo` walks one step further back.
    undo: async (): Promise<UndoResult> => {
      const last = editsLog[editsLog.length - 1];
      if (last === undefined) return { status: "nothing" };
      if (createdPages.has(last.edit.path)) {
        const current = readPreImageSync(last.edit.path);
        if (!current?.endsWith("\n") || pageDiff(last.edit.path, current) !== last.edit.diff) {
          return { status: "refused", reason: "The page changed after creation." };
        }
      }
      // The INVERSE edit the gate evaluates: restoring `last.edit.path` to its pre-image is a write to
      // the SAME data target — so the active mode + allow-rules decide whether it may land, exactly as
      // for a forward write. A code-shaped path could never have been logged (the host rejects it), but
      // we re-assert not-code on the inverse for defense in depth (Principle 1).
      const inverse: RepoEdit = {
        path: last.edit.path,
        target: last.edit.target,
        diff: `revert ${last.edit.path}`,
      };
      const gate = new FiveModeGate();
      try {
        gate.assertNotCode(inverse);
        // The inverse targets `last.edit.path`, and a code-shaped edit can NEVER have been logged: the
        // host validates the actual edit before recording it.
        /* v8 ignore next 3 — defensive: a code-shaped edit can never reach editsLog (host.guard rejects it first). */
      } catch (err) {
        return { status: "refused", reason: (err as Error).message };
      }
      const decision = gate.evaluate({ mode: session.mode, edit: inverse, allowRules: tools.getAllowRules() });
      if (decision === "deny") {
        return {
          status: "refused",
          reason: `the inverse write is blocked under "${session.mode}" mode — switch to an editing mode (e.g. /mode accept-edits) to undo.`,
        };
      }
      // The gate cleared (allow, or confirm short-circuited by a standing allow-rule): apply the inverse
      // — restore the pre-image bytes, or delete the file when the edit created it (no pre-image).
      if (last.preImage === null) {
        await nodeFs.promises.rm(last.absPath, { force: true });
      } else {
        await nodeFs.promises.mkdir(path.dirname(last.absPath), { recursive: true });
        await nodeFs.promises.writeFile(last.absPath, last.preImage, "utf8");
      }
      editsLog.pop();
      if (createdPages.delete(last.edit.path) && newPagesOnly && devServer) {
        await devServer.rerender();
        setFooterState({ ...footerSnapshot, previewUrl: null });
      }
      return { status: "reverted", edit: last.edit };
    },
  };

  // The serialized, in-flight checkpoint capture (CR-3). `beginCheckpoint` chains onto it so two turns
  // never interleave their git commits; the `/rewind` seam awaits it so a capture started by the last
  // turn has settled before a restore reads `lastCheckpointId`.
  let captureChain: Promise<void> = Promise.resolve();

  /**
   * Begin a checkpoint of the PRE-turn state (CR-3). Synchronously stashes the current transcript +
   * pre-allocates the checkpoint id (so `/rewind` has a target immediately), then chains the REAL git
   * working-tree + SessionStore capture onto the serialized `captureChain` WITHOUT blocking the caller
   * — keeping the keystroke-driven render path timing-unchanged. A capture failure (e.g. no real repo)
   * is swallowed: rewind simply finds no usable checkpoint. SKIPPED when the repo root is not a real
   * on-disk directory (a unit context like `/repo`) unless a plane was injected (a test exercising it).
   */
  function beginCheckpoint(): void {
    // SKIP entirely when the repo root is not a real on-disk dir (a unit context like `/repo`) and no
    // plane was injected — so the in-memory interactive tests take ZERO extra work and no timing change.
    if (opts.rewindPlanes === undefined && !repoRootIsDirSync()) return;
    const id = `cp-${Date.now()}-${captureSeq++}`;
    // SYNCHRONOUS captures of the PRE-turn state: the working-tree bytes (so a later edit can't pollute
    // the snapshot) + the transcript stash (the bytes `/rewind` restores into the live container) + the
    // pending values the planes read. All sync ⇒ no async hop before the stream (keystroke timing safe).
    if (opts.rewindPlanes === undefined) snapshots.captureSync(id);
    checkpointTranscripts.set(id, linesSnapshot);
    pendingCheckpoint = { id, transcript: linesSnapshot };
    const prior = lastCheckpointId;
    lastCheckpointId = id;
    // Record the checkpoint metadata (id + refs) via the store, serialized so overlapping turns never
    // interleave. This runs in the BACKGROUND (the bytes are already captured sync above) — `/rewind`
    // awaits `captureChain` first. A failure drops the pre-allocated id (nothing to restore to).
    captureChain = captureChain
      .then(() => checkpoints.capture(id))
      .then(() => {})
      .catch(() => {
        if (lastCheckpointId === id) lastCheckpointId = prior;
        checkpointTranscripts.delete(id);
      });
  }

  /** Whether the repo root is a real on-disk directory (gates the per-turn checkpoint capture, CR-3). */
  function repoRootIsDirSync(): boolean {
    try {
      return nodeFs.statSync(session.repo.root).isDirectory();
    } catch {
      return false;
    }
  }

  // Snapshot before the write, but only record an edit the host reports as applied.
  function prepareEdit(tool: ConsoleTool, proposed: RepoEdit, ctx: ToolContext) {
    // The host also accepts independent calls, even while the console is waiting for a turn.
    if (closed || !activeTurns.has(ctx)) return undefined;
    const newPage = tool.source === "builtin" && tool.name === "create-page";
    const preImage = newPage ? null : readPreImageSync(proposed.path);
    return async (edit: RepoEdit): Promise<void> => {
      editsLog.push({ edit, absPath: path.join(session.repo.root, edit.path), preImage });
      if (!newPage || closed) return;
      createdPages.add(edit.path);
      try {
        const url = await startPreview(true);
        const slug = edit.path.slice("content/".length, -".md".length);
        const target = devServer && slug !== "index" ? url + "/" + slug : url;
        if (!closed) setFooterState(withPreviewUrl(footerSnapshot, target));
      } catch {
        // The write succeeded. Retrying it would now conflict with the created page.
        if (!closed) pushEntries([{ role: "system", content: "Page saved. Run /preview to retry the preview." }]);
      }
    };
  }

  function readPreImageSync(relPath: string): string | null {
    try {
      return nodeFs.readFileSync(path.join(session.repo.root, relPath), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  /**
   * Start (or reuse) the REAL local dev server backing `/preview` (CR-1/CR-2). When `opts.preview` is
   * injected (a test), it is used instead. Otherwise `startDevServer` binds a real ephemeral port over
   * the data repo + the resolved agent — the SAME seam `0 dev` drives. A second call returns the
   * already-running URL (double-start guard).
   */
  async function startPreview(automatic = false): Promise<string> {
    if (opts.preview !== undefined) return (await opts.preview()).url;
    if (devServer !== null) {
      // Reuse the port. An explicit /preview promotes the local pages to the regular site render.
      if (newPagesOnly || automatic) {
        const previous = newPagesOnly;
        if (!automatic) newPagesOnly = false;
        try {
          await devServer.rerender();
        } catch (error) {
          newPagesOnly = previous;
          throw error;
        }
      }
      return devServer.url;
    }
    if (opts.agent === null) {
      throw new Error(NO_AGENT_NOTICE);
    }
    newPagesOnly = automatic;
    const server = await startDevServer({
      cwd: session.repo.root, agent: opts.agent, port: 0,
      consolePages: () => newPagesOnly ? createdPages : undefined,
    });
    if (closed) {
      await server.close();
      throw new Error("Console closed");
    }
    devServer = server;
    return devServer.url;
  }

  // Now that `submitLine` exists, the Ink input line routes Enter through it (fire-and-forget; the
  // turn's entries land in the transcript when it resolves). Errors surface as a system line.
  // End the session cleanly: close the lazily-started preview dev server (no leaked port), then unmount
  // the Ink app — which settles `waitUntilExit()`, so `bare.ts` returns and the process exits and the
  // terminal is handed back. Idempotent + never throws. This is the ONLY exit path now that Ink's own
  // Ctrl-C handler is disabled (exitOnCtrlC:false).
  function exitConsole(): void {
    closed = true;
    resolveConfirm(false);
    if (devServer !== null) void devServer.close().catch(() => {});
    instance.unmount();
  }
  onExitConsole = exitConsole;

  onSubmitLine = (line: string): void => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return; // ignore an empty Enter.
    // `/quit` and `/exit` (and `/q`) leave the console — the typed-command twin of Ctrl-C/Ctrl-D.
    const lowered = trimmed.toLowerCase();
    if (lowered === "/quit" || lowered === "/exit" || lowered === "/q") {
      exitConsole();
      return;
    }
    void submitLine(line).catch((err: unknown) => {
      pushEntries([{ role: "system", content: `error: ${(err as Error).message}` }]);
    });
  };

  function resolveConfirm(approved: boolean): void {
    const p = pendingSnapshot;
    if (p === null) return;
    p.onDecide(approved);
  }

  /**
   * The standing allow-rule an approval grants for an awaited write (FR-008): an EXACT-path rule for
   * the edit the gate evaluated, scoped to this repo. `matchesRule` matches it against the re-run's
   * edit, so the bridged confirm clears the gate for the actual write (and future identical writes)
   * without widening to anything else.
   */
  function grantFor(_tool: string, edit: RepoEdit): AllowRule {
    return { repoRoot: session.repo.root, pattern: edit.path, grantedAt: new Date().toISOString() };
  }

  /**
   * Surface a prompt-mode confirmation for an awaited write and resolve once the user (or a test)
   * decides. Approving grants a standing allow-rule for the edit's target so it clears the gate
   * (FR-008). Exposed on the handle indirectly via {@link ConsoleHandle.pendingConfirm} +
   * {@link ConsoleHandle.resolveConfirm}; the Ink `<Confirm/>` line reads y/n to drive it.
   */
  function requestConfirm(description: string, grant: AllowRule): Promise<boolean> {
    if (closed) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const pending: PendingConfirm = {
        description,
        onDecide: (approved: boolean) => {
          setPending(null);
          setInputActive(activeTurns.size === 0);
          if (approved) {
            const rules = [...tools.getAllowRules(), grant];
            tools.setAllowRules(rules);
            // FR-008: PERSIST the newly-granted rule to the repo-scoped store so it survives into the
            // NEXT `0` session (not just this one). Fire-and-forget — a persistence failure must never
            // block the interactive approval (the live gate already cleared it above). The store
            // de-dupes, so re-granting the same rule never grows the file.
            if (allowRuleStore !== undefined) {
              void allowRuleStore.append(grant).catch(() => {
                /* a persistence failure is non-fatal — the rule still holds for THIS session. */
              });
            }
          }
          resolve(approved);
        },
      };
      setInputActive(false);
      setPending(pending);
    });
  }

  return {
    session,
    slash,
    tools,
    store,
    hookBridge,
    submit,
    submitLine,
    transcript: () => linesSnapshot,
    footer: () => footerSnapshot,
    setModel: (model: string) => setFooterState(withModel(footerSnapshot, model)),
    setPreviewUrl: (url: string) => setFooterState(withPreviewUrl(footerSnapshot, url)),
    setMode: (mode: AgenticConsoleSession["mode"]) => {
      session.mode = mode;
      setFooterState(withMode(footerSnapshot, mode));
    },
    // Wired to the Ink instance lifecycle: settles when the console unmounts / the user quits (fix B).
    // `bare.ts` awaits this so a spawned `0` on the no-TTY hosted floor stays alive until the session
    // actually ends, instead of returning right after boot (the ~4s "session ended immediately" bug).
    waitUntilExit: () => instance.waitUntilExit(),
    pendingConfirm: () => pendingSnapshot,
    resolveConfirm,
    requestConfirm,
    unmount: exitConsole,
  };
}

/**
 * A synchronous working-tree SNAPSHOT store over the data repo's content + guidance dirs (CR-3). The
 * snapshot is taken SYNCHRONOUSLY (`readFileSync`) at the start of a turn so it captures the EXACT
 * pre-turn bytes — before any edit the turn makes — and adds no async hop to the keystroke render path.
 * Restore writes the captured bytes back verbatim and removes files added AFTER the snapshot, so a
 * `/rewind` is a true content rollback (uncommitted edits included). Session-local + creds-free
 * (`node:fs` only) — it touches only the working data repo, never a deployed alias (the `0 rollback`
 * boundary, rewind.ts header). Only the data dirs a console edit can touch are snapshotted (`content`,
 * `pages`, `data`, `.ever`) — never `.git` or code.
 */
const SNAPSHOT_DIRS = ["content", "pages", "data", ".ever"] as const;

export class WorkingTreeSnapshotStore {
  private readonly snapshots = new Map<string, Map<string, Buffer>>();
  constructor(private readonly repoRoot: string) {}

  /** Synchronously snapshot the current bytes of every file under the snapshot dirs, keyed by id. */
  captureSync(id: string): void {
    const files = new Map<string, Buffer>();
    for (const dir of SNAPSHOT_DIRS) this.readDirSync(dir, files);
    this.snapshots.set(id, files);
  }

  /** Whether a snapshot id exists. */
  has(id: string): boolean {
    return this.snapshots.has(id);
  }

  /** Restore the working tree to a captured snapshot: rewrite captured bytes + remove later additions. */
  async restore(id: string): Promise<void> {
    const snapshot = this.snapshots.get(id);
    if (snapshot === undefined) return;
    // Rewrite every captured file verbatim (the rolled-back content).
    for (const [rel, bytes] of snapshot) {
      const abs = path.join(this.repoRoot, rel);
      await nodeFs.promises.mkdir(path.dirname(abs), { recursive: true });
      await nodeFs.promises.writeFile(abs, bytes);
    }
    // Remove files that exist NOW under the snapshot dirs but were not in the snapshot (a post-snapshot
    // ADD is undone). Read the current tree and delete anything absent from the captured set.
    const current = new Map<string, Buffer>();
    for (const dir of SNAPSHOT_DIRS) this.readDirSync(dir, current);
    for (const rel of current.keys()) {
      if (!snapshot.has(rel)) await nodeFs.promises.rm(path.join(this.repoRoot, rel), { force: true });
    }
  }

  /** Recursively read every file under one repo-relative dir into `acc` (sync; best-effort). */
  private readDirSync(dir: string, acc: Map<string, Buffer>): void {
    let entries: nodeFs.Dirent[];
    try {
      entries = nodeFs.readdirSync(path.join(this.repoRoot, dir), { withFileTypes: true });
    } catch {
      return; // dir absent — nothing to snapshot here.
    }
    for (const entry of entries) {
      const rel = path.posix.join(dir, entry.name);
      if (entry.name === ".git") continue;
      if (entry.isDirectory()) {
        this.readDirSync(rel, acc);
      } else if (entry.isFile()) {
        try {
          acc.set(rel, nodeFs.readFileSync(path.join(this.repoRoot, rel)));
          // The catch is defense-in-depth: `readdirSync` already reported this entry as a regular file, so
          // a subsequent `readFileSync` failing requires a TOCTOU race / a permission flip mid-snapshot —
          // there is no deterministic, portable input that triggers it (a best-effort snapshot never aborts).
          /* v8 ignore next 3 — defensive: an entry readdir lists as a file but readFileSync then fails (no portable trigger). */
        } catch {
          /* unreadable file — skip (best-effort snapshot). */
        }
      }
    }
  }
}

/**
 * Build the DEFAULT real rewind planes (CR-3) over the synchronous working-tree {@link
 * WorkingTreeSnapshotStore} + the `SessionStore` — the planes `CheckpointStore` captures/restores
 * through.
 *
 *  - The DATA plane returns the snapshot id already taken SYNCHRONOUSLY at turn start (so capture never
 *    re-reads the working tree LATE) and restores by rewriting the captured bytes; session-local — it
 *    NEVER re-points a deployed alias (the `0 rollback` boundary, rewind.ts header).
 *  - The CONVERSATION plane persists the captured transcript into the `SessionStore` (a real
 *    cross-process disk round-trip, FR-015) and re-loads it on restore; the live-container re-render is
 *    done by the caller (`replaceTranscript`) from the snapshot it stashed at capture.
 *
 * `pendingSnapshotId`/`pendingTranscript` carry the synchronously-captured values into the (possibly
 * background) `CheckpointStore.capture(id)` so the planes read the PRE-turn state, not a live one.
 */
export function makeDefaultRewindPlanes(
  repoRoot: string,
  store: SessionStore,
  snapshots: WorkingTreeSnapshotStore,
  pending: () => { id: string; transcript: ReadonlyArray<{ role: string; content: string }> },
): { data: RewindDataPlane; conversation: RewindConversationPlane } {
  const data: RewindDataPlane = {
    async currentDataRepoRef(): Promise<string> {
      // The bytes were already captured synchronously by `captureSync(id)` at turn start; the ref IS
      // that id (no late re-read of the working tree).
      return pending().id;
    },
    async restoreDataRepo(ref: string): Promise<void> {
      await snapshots.restore(ref);
    },
  };
  const conversation: RewindConversationPlane = {
    async currentConversationRef(): Promise<string> {
      // Persist the PRE-turn transcript snapshot into the SessionStore (a real disk write) under the
      // checkpoint id, so the conversation snapshot is durable across processes too (FR-015).
      const { id, transcript } = pending();
      const entries: TranscriptEntry[] = transcript.map((l, i) => ({
        turnId: `cp-${i}`,
        role: l.role === "user" || l.role === "agent" ? l.role : "system",
        content: l.content,
        at: "",
      }));
      await store.save({
        id,
        repo: { root: repoRoot, branch: "main" },
        mode: "prompt",
        transcript: entries,
        goal: null,
        allowRules: [],
      });
      return id;
    },
    async restoreConversation(ref: string): Promise<void> {
      // Re-load the persisted snapshot from disk (bypassing the in-process cache) so the durable round
      // trip is exercised; the live-container restore is performed by the caller from its stash.
      await store.resume(ref);
    },
  };
  return { data, conversation };
}
