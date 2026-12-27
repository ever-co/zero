# Contract: the PTY ↔ WebSocket ↔ wterm relay

**Feature**: `006-cli-console` · grounded in design doc §67 (the web terminal & PTY relay) and
§68 (the hosted server-side console). Satisfies FR-019–FR-022, NFR-009/NFR-010/NFR-014, Constitution
Principle 6 (no iframes, ever).

> **Implementation note (added after the shipped console; additive).** This conceptual relay
> contract is **valid and unchanged**, but the relay was NOT built inside `apps/cli/src/stream/`
> (that subtree does not exist in the shipped code). It was delivered by the **consuming** features:
> - **Local**: 019-ui-plugin (the `0 ui` dashboard contributes the browser PTY relay, §72.8).
> - **Hosted**: the hosted platform. The canonical wire-frame
>   contract belongs to it (a Zod discriminated union
>   `stdout | stdin | resize | exit | error`, base64 byte payloads over JSON-over-WebSocket with a
>   documented binary-codec swap point). The hosted runner is a durable
>   Trigger.dev job.
>
> The shipped frame set differs slightly from the logical table below (additive hardening): it adds
> `exit {code, reason}` and `error {message}` server→browser frames, bounds resize geometry
> (`MAX_TERMINAL_COLS/ROWS`) and frame size (`DEFAULT_MAX_FRAME_BYTES`), uses `decodeFrameBytesSafe`
> to never throw on the render path, and rejects any non-`ws(s)://` endpoint (`isRelayWebSocketUrl`).
> The `ready {sessionId}`/`reattach {sessionId}` handshake below maps to the hosted attach-authorization
> + session bookkeeping in the hosted platform. The logical roles/frames/guarantees that follow remain the
> conceptual contract those features satisfy.

## Roles

- **Console process** — the Ink agentic console (§39) running in a pseudo-terminal (PTY). The
  byte source. Runs locally for `0 ui`, or as a **durable background job** (e.g. Trigger.dev)
  when hosted (§68). The model runs here, never in the browser.
- **Relay** — the small Ever Zero-owned bridge between the process's PTY and a long-lived WebSocket.
  "Ever Zero supplies the small relay between the process's PTY and the socket" (§67). Hosted, it
  "lives on the job or a durable WebSocket service, not a plain serverless route (which cannot
  hold a long-lived socket)" (§68).
- **wterm** — Vercel Labs' WASM/DOM web terminal in the browser: a generic WebSocket
  byte-stream client that renders the Ink TUI with real selection, copy, and find (§67). The
  browser is **only the screen**. NOT an iframe (Principle 6).

```
[ console process in a PTY ] ── bytes ──► [ relay ] ── WebSocket (long-lived) ──► [ wterm in browser ]
        ▲ model runs here                                                              │ screen only
        └────────────────────── input / resize / reattach ◄──────────────────────────┘
```

## Transport

- **WebSocket, long-lived.** A plain serverless route is **disallowed** — it cannot hold a
  persistent socket (§68). Hosted: the relay lives on the background job or a durable WebSocket
  service.
- **Byte-stream, bidirectional.** wterm is a "generic WebSocket byte-stream client" (§67): the
  relay forwards raw terminal bytes out and keystrokes/control in. No application protocol is
  imposed on the terminal stream itself.

## Frames (logical)

| Direction | Frame | Meaning |
|---|---|---|
| out (process → browser) | `output` | raw PTY output bytes → wterm renders the Ink TUI |
| in (browser → process) | `input` | keystroke bytes → the console's stdin |
| in | `resize` `{cols, rows}` | terminal resize so the Ink layout reflows |
| in | `reattach` `{sessionId}` | a reconnecting browser re-binds to the same live session |
| out | `ready` `{sessionId}` | handshake: the session the socket is bound to |

> `output`/`input` are the raw byte stream wterm consumes; `resize`/`reattach`/`ready` are the
> small control frames the relay adds around it.

## Guarantees

- **Identical experience (NFR-009).** A streamed session MUST be experientially indistinguishable
  from the local console — same Ink output, same selection/copy/find, the same agent. The browser
  changes nothing about how it feels (§67/§68).
- **Selection / copy / find (FR-020).** Preserved by wterm over the byte stream.
- **Resilience (NFR-010).** The host process/session MUST survive a browser disconnect (it is a
  durable job, not tied to a tab) and MUST be reconnectable via `reattach`. The session continues
  in the background while no browser is attached.
- **No model in the browser (FR-019, Principle 2).** Inference runs in the console process; the
  socket carries terminal bytes, never a model call.
- **No iframe (Principle 6).** The browser surface is wterm (WASM/DOM), never an iframe.

## Open items

- `[NEEDS CLARIFICATION]` The **session-identity model on `reattach`** — how a dropped browser
  proves it may re-bind to a specific hosted background session (auth/token + sessionId binding).
  §68 promises resilience and reconnection; it does not specify the identity handshake.
- `[NEEDS CLARIFICATION]` **Concurrency** when two front-ends (local terminal + browser stream)
  or two teammates drive the same data repo at once — write serialization/locking is not
  specified (§67/§68 say "two front-ends to one data model", not how writes order).
- `[NEEDS CLARIFICATION]` The host-side **PTY library** (node-pty is the conventional pick); the
  doc names wterm and "the process's PTY" but no specific PTY host library. *(Moved with the relay:
  this is now decided in the consuming features — the hosted platform and 019-ui-plugin — where the PTY
  host actually runs, not in `apps/cli`.)*

> **Resolution status (added after the shipped console).** The first two open items
> (reattach session-identity; multi-front-end concurrency/locking) are owned and tracked by the
> consuming features (the hosted platform for hosted re-attach identity; the data-plane/GitProvider for
> write serialization). The PTY-library item moved with the relay as noted above. None of these block
> the 006 console core, which shipped without the in-`apps/cli` relay.
