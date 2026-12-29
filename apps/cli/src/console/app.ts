/**
 * console/app — the root Ink tree for the bare-`0` agentic console (§39).
 *
 * Built with `React.createElement` (no JSX) so the package compiles under the shared tsconfig
 * (which sets no `jsx` option). The tree is intentionally thin (§24.5: "a small React tree"):
 *   <Transcript/> + <LiveStep/> + <Footer/> + <Prompt/> (+ <Confirm/> in prompt mode).
 *
 * Ink/React APIs are touched minimally and behind small wrappers; the streaming tool loop is the
 * turn-loop module, the gate is the permission module — the app owns layout + keyboard routing.
 *
 * Realized (M2): the `<Prompt/>` input line reads keystrokes via Ink's `useInput`, edits a
 * controlled buffer (`useState`), and routes the buffered line to `props.onSubmit` on Enter; the
 * `<Confirm/>` component reads y/n for the permission gate's `prompt` mode. `App` stays a PURE
 * layout function — every keystroke handler is a callback the stateful root (`launch`) owns, so the
 * existing structural tests that call `App({...})` directly are unaffected (the input/confirm are
 * additive, opt-in via props).
 */

import React from "react";
import { Box, Text, useInput, useStdin } from "ink";
import type { AgenticConsoleSession } from "./contracts.js";
import type { FooterState } from "./footer-state.js";
import { formatFooter } from "./footer-state.js";

const e = React.createElement;

/** A pending prompt-mode confirmation surfaced to the user (approve/deny a gated write). */
export interface PendingConfirm {
  /** human-readable description of the write awaiting approval (path + target). */
  readonly description: string;
  /** Scope of the rule granted by approval, if any. */
  readonly approvalHint?: string;
  /** called with the user's decision once they press y / n. */
  readonly onDecide: (approved: boolean) => void;
}

export interface AppProps {
  session: AgenticConsoleSession;
  footer: FooterState;
  /** the last few transcript lines to show (append-only view). */
  lines: ReadonlyArray<{ role: string; content: string }>;
  /** the in-progress live step text, if a turn is streaming. */
  liveStep: string | null;
  /**
   * OPTIONAL keyboard router: when supplied, the `<Prompt/>` input line is mounted and reads
   * keystrokes (Enter submits the buffered line, Backspace deletes, printable chars append). When
   * omitted, the app renders a STATIC tree (no `useInput`) — preserving the historical pure-layout
   * behavior the structural tests rely on (additive).
   */
  readonly onSubmit?: (line: string) => void;
  /**
   * OPTIONAL pending confirmation for `prompt` mode: when present, a `<Confirm/>` line is shown and
   * y/n keystrokes resolve it. When absent, no confirm UI is shown (default).
   */
  readonly pendingConfirm?: PendingConfirm | null;
  /**
   * OPTIONAL: disable input capture (e.g. while a turn is streaming) without unmounting the line.
   * Defaults to enabled when `onSubmit` is present.
   */
  readonly inputActive?: boolean;
  /**
   * OPTIONAL exit hook: bare `0` renders with Ink's `exitOnCtrlC:false` (so Ink never grabs raw mode
   * for its own Ctrl-C handler), which left NO way to leave the console. When supplied, the input line
   * calls this on Ctrl-C / Ctrl-D so the session ends; the launch wires it to unmount the Ink app.
   */
  readonly onExit?: () => void;
}

/**
 * The terminal color for a transcript line's ROLE label — a small, consistent palette so the console
 * reads with structure at a glance: the human's input, the
 * agent's replies, system notices, and errors are each immediately distinguishable. Unknown roles fall
 * back to the default foreground.
 */
function roleColor(role: string): string | undefined {
  switch (role) {
    case "user":
      return "green";
    case "agent":
    case "assistant":
      return "cyan";
    case "system":
      return "yellow";
    case "error":
      return "red";
    default:
      return undefined;
  }
}

/** The append-only transcript view (FR-003). The role label is colorized; the content stays readable. */
function Transcript(props: { lines: AppProps["lines"] }): React.ReactElement {
  return e(
    Box,
    { flexDirection: "column" },
    ...props.lines.map((l, i) =>
      e(
        Text,
        { key: String(i) },
        // Colorized, bold role prefix (e.g. green `user:`, cyan `agent:`, yellow `system:`) …
        e(Text, { color: roleColor(l.role), bold: true }, `${l.role}: `),
        // … then the message body in the default foreground so multi-line guidance stays legible
        // (errors keep a red body so a failure is unmistakable).
        e(Text, l.role === "error" ? { color: "red" } : {}, l.content),
      ),
    ),
  );
}

/** The live step panel showing the current streaming step (FR-003). */
function LiveStep(props: { text: string | null }): React.ReactElement | null {
  if (props.text === null) return null;
  return e(Box, { marginTop: 1 }, e(Text, { color: "cyan" }, `… ${props.text}`));
}

/** The status footer: model · mode · cost · branch · preview URL · deployed URL (FR-013). */
function Footer(props: { footer: FooterState }): React.ReactElement {
  // The single status line is derived by `formatFooter` so the Ink surface and any non-Ink
  // surface (logs/tests) render the identical string (DRY, NFR-007).
  return e(
    Box,
    { marginTop: 1, borderStyle: "round", paddingX: 1 },
    e(Text, null, formatFooter(props.footer)),
  );
}

/**
 * The interactive input line (FR-003): a controlled buffer edited by `useInput`. On Enter the
 * buffered line is handed to `onSubmit` and the buffer is cleared; Backspace/Delete erases the last
 * char; any printable input is appended. The handler is INACTIVE while a confirm is pending or while
 * `active` is false, so a streaming turn / a pending y-n prompt does not also capture free text.
 *
 * This is the keyboard read the audit found missing: every keystroke routes HERE, and a completed
 * line routes to `onSubmit` (the launch wraps that to `handle.submit`).
 */
function Prompt(props: {
  onSubmit: (line: string) => void;
  active: boolean;
  onExit?: () => void;
}): React.ReactElement {
  const [buffer, setBuffer] = React.useState("");
  // Reading keystrokes needs raw mode, which requires a TTY. When stdin is not a
  // TTY (piped input, a CI runner, a non-interactive embed), Ink's `useInput`
  // would throw "Raw mode is not supported on the current process.stdin". Gating
  // `isActive` on `isRawModeSupported` makes bare `0` render and stay alive in
  // those contexts (the programmatic `submit` path still drives turns) instead of
  // crashing. A real terminal — and the tests' fake TTY — report it supported.
  const { isRawModeSupported } = useStdin();

  useInput(
    (input, key) => {
      // Ctrl-C / Ctrl-D END the session. Ink's own Ctrl-C handler is disabled (exitOnCtrlC:false) so it
      // never fights us for raw mode, which left NO exit at all; this restores it explicitly. Empty Enter
      // does NOT exit — only the chord. (`/quit` and `/exit` typed lines exit via the submit path.)
      if (key.ctrl && (input === "c" || input === "d")) {
        props.onExit?.();
        return;
      }
      if (key.return) {
        const line = buffer;
        setBuffer("");
        // Route the COMPLETED line to the turn driver (slash vs free text decided downstream).
        props.onSubmit(line);
        return;
      }
      if (key.backspace || key.delete) {
        setBuffer((b) => b.slice(0, -1));
        return;
      }
      // Ignore non-printable control keys (arrows, ctrl-combos) — only printable input is buffered.
      if (input.length > 0 && !key.ctrl && !key.meta) {
        setBuffer((b) => b + input);
      }
    },
    // STRICT boolean: Ink's `useInput` only skips `setRawMode` when `isActive === false`. `isRawModeSupported`
    // can be `undefined` on a non-TTY stdin (Ink returns `stdin.isTTY`, which is `undefined` for a piped
    // stream), and `props.active && undefined` is `undefined` (NOT `false`) — so without the `=== true`
    // coercion Ink would still call `setRawMode(true)` and throw "Raw mode is not supported". Coercing to
    // a real boolean is THE fix for the non-TTY bare-`0` crash (piped input / headless).
    { isActive: props.active && isRawModeSupported === true },
  );

  return e(Box, { marginTop: 1 }, e(Text, null, `› ${buffer}`));
}

/**
 * The prompt-mode confirm line (FR-006/-008): shows the pending write and reads a single y/n. `y`
 * approves, `n` (or Esc) denies; the decision resolves the gate's `confirm` so the actual write
 * either lands or is rejected. While shown, it OWNS the keyboard (the `<Prompt/>` line is inactive).
 */
function Confirm(props: { pending: PendingConfirm }): React.ReactElement {
  // Same raw-mode guard as the input line: in a non-TTY context the y/n keystroke
  // read is inactive (no crash); the programmatic `resolveConfirm` still decides.
  const { isRawModeSupported } = useStdin();
  useInput(
    (input, key) => {
      if (input === "y" || input === "Y") {
        props.pending.onDecide(true);
        return;
      }
      if (input === "n" || input === "N" || key.escape) {
        props.pending.onDecide(false);
      }
    },
    // STRICT boolean (same non-TTY fix as the input line): a non-TTY stdin makes `isRawModeSupported`
    // `undefined`, and Ink only skips `setRawMode` on `isActive === false`, so coerce to a real boolean.
    { isActive: isRawModeSupported === true },
  );
  return e(
    Box,
    { marginTop: 1, flexDirection: "column" },
    e(Text, { color: "yellow" }, `Approve write? ${props.pending.description} [y/n] `),
    props.pending.approvalHint && e(Text, null, props.pending.approvalHint),
  );
}

/** The root app tree. */
export function App(props: AppProps): React.ReactElement {
  const children: Array<React.ReactElement | null> = [
    e(Transcript, { key: "transcript", lines: props.lines }),
    e(LiveStep, { key: "livestep", text: props.liveStep }),
    e(Footer, { key: "footer", footer: props.footer }),
  ];

  // The confirm line OWNS the keyboard when a write is awaiting approval; otherwise the input line
  // (when wired) reads free text / slash commands. Both are additive — omitting `onSubmit` keeps the
  // historical static three-child tree the structural tests assert.
  const confirming = props.pendingConfirm != null;
  if (confirming) {
    children.push(e(Confirm, { key: "confirm", pending: props.pendingConfirm as PendingConfirm }));
  } else if (props.onSubmit) {
    const active = props.inputActive ?? true;
    children.push(
      e(Prompt, { key: "prompt", onSubmit: props.onSubmit, active, onExit: props.onExit }),
    );
  }

  return e(Box, { flexDirection: "column" }, ...children);
}
