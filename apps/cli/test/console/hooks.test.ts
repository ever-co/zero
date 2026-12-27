/**
 * Console hooks fire over the EXISTING kernel hookable bus (no new bus, NFR-005); the event set is
 * the six v2 events; a PreToolUse hook returns allow|deny|ask|defer and may modify input, with
 * deny/ask/defer stopping or gating the write BEFORE it executes (T017, FR-019/-020).
 */

import { describe, expect, it } from "vitest";
import { HOOK_EVENTS, hookKey, isHookEvent } from "../../src/console/hooks/events.js";
import { ConsoleHookBridge } from "../../src/console/hooks/bus-bridge.js";
import { resolvePreToolUse } from "../../src/console/hooks/decision.js";
import type { ConsoleHook } from "../../src/console/contracts-v2.js";
import type { RepoEdit } from "../../src/console/contracts.js";
import { makeFakeKernelBus, makeFakePolicyGate } from "../fakes.js";

const edit: RepoEdit = { path: "content/home.md", target: "content", diff: "+ hi" };

describe("console hooks over the existing bus (NFR-005) + PreToolUse decisions (FR-019/-020)", () => {
  it("the event set is the six cross-vendor events", () => {
    expect([...HOOK_EVENTS]).toEqual([
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "PostToolUse",
      "Stop",
      "PreCompact",
    ]);
    expect(isHookEvent("PreToolUse")).toBe(true);
    expect(isHookEvent("Nope")).toBe(false);
  });

  it("hooks register onto the EXISTING bus instance — no new bus is created (NFR-005)", async () => {
    const bus = makeFakeKernelBus();
    const bridge = new ConsoleHookBridge(bus.hookable);
    const hook: ConsoleHook = { event: "SessionStart", run: () => {} };
    bridge.register(hook);
    // The registration landed on the SAME instance the bridge was handed.
    expect(bus.registered).toHaveLength(1);
    expect(bus.registered[0]!.name).toBe(hookKey("SessionStart"));
    await bridge.fire("SessionStart", {});
    expect(bus.fired[0]!.name).toBe(hookKey("SessionStart"));
  });

  it("a PreToolUse deny STOPS the write before it executes (routed through the gate)", () => {
    const gate = makeFakePolicyGate();
    const deny: ConsoleHook = {
      event: "PreToolUse",
      run: () => ({ decision: "deny" }),
    };
    const outcome = resolvePreToolUse({
      hooks: [deny],
      ctx: { event: "PreToolUse", tool: "edit", input: { x: 1 } },
      mode: "accept-edits",
      edit,
      allowRules: [],
    });
    gate.record("edit", outcome.decision);
    expect(outcome.proceed).toBe(false);
    expect(outcome.decision).toBe("deny");
    expect(gate.decisions).toContainEqual({ tool: "edit", decision: "deny" });
  });

  it("a PreToolUse hook may MODIFY tool input before execution", () => {
    const modify: ConsoleHook = {
      event: "PreToolUse",
      run: () => ({ decision: "allow", modifiedInput: { x: 2 } }),
    };
    const outcome = resolvePreToolUse({
      hooks: [modify],
      ctx: { event: "PreToolUse", tool: "edit", input: { x: 1 } },
      mode: "accept-edits",
      edit,
      allowRules: [],
    });
    expect(outcome.proceed).toBe(true);
    expect(outcome.input).toEqual({ x: 2 });
  });

  it("even an allowed hook is still gated by the one model (read-only mode blocks the write)", () => {
    const allow: ConsoleHook = { event: "PreToolUse", run: () => ({ decision: "allow" }) };
    const outcome = resolvePreToolUse({
      hooks: [allow],
      ctx: { event: "PreToolUse", tool: "edit", input: {} },
      mode: "read-only",
      edit,
      allowRules: [],
    });
    expect(outcome.proceed).toBe(false); // the gate denied despite the hook allow.
    expect(outcome.decision).toBe("deny");
  });

  it("the console exposes ALL hook events at MVP — the full six-event set, no reduced subset", () => {
    // RESOLVED: no MVP subset — every cross-vendor lifecycle event is active and registerable.
    const FULL = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop", "PreCompact"];
    expect([...HOOK_EVENTS].sort()).toEqual([...FULL].sort());
    for (const e of FULL) expect(isHookEvent(e)).toBe(true);
    // none is gated out: every event has a stable hookKey + bridges onto the existing bus.
    const bus = makeFakeKernelBus();
    const bridge = new ConsoleHookBridge(bus.hookable);
    for (const e of FULL) bridge.register({ event: e as (typeof HOOK_EVENTS)[number], run: () => {} });
    expect(bus.registered).toHaveLength(FULL.length);
  });
});
