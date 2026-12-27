/**
 * T040 (038-channels) — the read-only `0 channels` list/inspect verb.
 * ever-zero-cli · apps/cli/test/commands/channels.test.ts
 *
 * `0 channels` is a deterministic, one-shot, CREDS-FREE listing of the channel KINDS declared in
 * ever.yml's `channels:` block (FR-017): each kind's name, its route(s)/host(s), and its secret NAMES
 * — NAMES ONLY, never values (Principle 9). It never opens a prompt (the 005/034 EverCommand one-shot
 * pattern, like `0 agents list`); it surfaces existing config and binds NO new inbound capability.
 *
 * Offline-deterministic: a temp ever.yml on disk, no boot, no model, no network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import Channels from "../../src/commands/channels.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

function makeCtx(dir: string): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
    },
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

/** Drive a command's oneShot with canned parse output. */
function run(
  parsed: { args: Record<string, string>; flags: Record<string, unknown> },
  ctx: CommandContext,
): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Channels as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => parsed;
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

const YML = `plugins: []
channels:
  prefix: /channels
  kinds:
    - kind: http
      route: /ping
      methods: [POST]
      auth:
        - strategy: anonymous
      needs:
        allowAnonymous: true
    - kind: chat-webhook
      route: /ingest
      methods: [POST]
      auth:
        - strategy: hmac
          secret: INGEST_SIGNING_SECRET
          header: X-Signature
      needs:
        secrets: [INGEST_SIGNING_SECRET]
        network: [hooks.example.com]
    - kind: scheduled
      cadence: "0 9 * * *"
      auth:
        - strategy: anonymous
      needs:
        allowAnonymous: true
`;

describe("0 channels — read-only list/inspect (T040, FR-017)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir, YML);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("lists each declared kind with its routes/hosts and secret NAMES (names only)", async () => {
    const result = await run({ args: { action: "list" }, flags: { json: false } }, makeCtx(dir));
    expect(result.ok).toBe(true);
    const out = result.output as {
      action: string;
      prefix: string;
      channels: Array<{ kind: string; routes: string[]; hosts: string[]; secrets: string[]; cadence?: string }>;
    };
    expect(out.action).toBe("list");
    expect(out.prefix).toBe("/channels");
    expect(out.channels.map((c) => c.kind)).toEqual(["http", "chat-webhook", "scheduled"]);

    const http = out.channels.find((c) => c.kind === "http")!;
    expect(http.routes).toEqual(["/ping"]);
    expect(http.secrets).toEqual([]);

    const webhook = out.channels.find((c) => c.kind === "chat-webhook")!;
    expect(webhook.routes).toEqual(["/ingest"]);
    expect(webhook.hosts).toEqual(["hooks.example.com"]);
    // Secret NAMES surfaced — never values (Principle 9).
    expect(webhook.secrets).toEqual(["INGEST_SIGNING_SECRET"]);

    const scheduled = out.channels.find((c) => c.kind === "scheduled")!;
    expect(scheduled.cadence).toBe("0 9 * * *");
    expect(scheduled.routes).toEqual([]);
  });

  it("NEVER prints a secret value — only the by-name reference appears in the output", async () => {
    const result = await run({ args: { action: "list" }, flags: { json: false } }, makeCtx(dir));
    const serialized = JSON.stringify(result.output);
    // The NAME is present; nothing resolves it to a value here (the verb is creds-free, names-only).
    expect(serialized).toContain("INGEST_SIGNING_SECRET");
    // Every surfaced secret is a NAME matching the env-var-name pattern (no literal/high-entropy value).
    const out = result.output as { channels: Array<{ secrets: string[] }> };
    for (const ch of out.channels) {
      for (const s of ch.secrets) expect(s).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
  });

  it("inspects one named kind (one-shot, deterministic)", async () => {
    const result = await run({ args: { action: "inspect", name: "chat-webhook" }, flags: { json: false } }, makeCtx(dir));
    expect(result.ok).toBe(true);
    const out = result.output as { action: string; channel: { kind: string; secrets: string[] } };
    expect(out.action).toBe("inspect");
    expect(out.channel.kind).toBe("chat-webhook");
    expect(out.channel.secrets).toEqual(["INGEST_SIGNING_SECRET"]);
  });

  it("inspecting an unknown kind fails with a non-zero exit (no prompt)", async () => {
    const result = await run({ args: { action: "inspect", name: "nope" }, flags: { json: false } }, makeCtx(dir));
    expect(result.ok).toBe(false);
    expect(result.exitCode).not.toBe(0);
  });

  it("with NO channels: block, lists an empty set (additive — channels are optional)", async () => {
    const empty = await makeTmpDir();
    await makeEverRepo(empty, "plugins: []\n");
    try {
      const result = await run({ args: { action: "list" }, flags: { json: false } }, makeCtx(empty));
      expect(result.ok).toBe(true);
      const out = result.output as { channels: unknown[] };
      expect(out.channels).toEqual([]);
    } finally {
      await rmTmpDir(empty);
    }
  });

  it("REFUSES outside an Ever Zero repo (exit 2)", async () => {
    const ctx = makeCtx(dir);
    ctx.isEverRepo = false;
    const result = await run({ args: { action: "list" }, flags: { json: false } }, ctx);
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
  });
});
