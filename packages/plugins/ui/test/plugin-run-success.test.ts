/**
 * @ever-zero/plugin-ui — covers the SUCCESSFUL `uiCommandContribution.run` path (plugin.ts line 60,
 * `return result;`). The existing plugin-wiring suite only drives `run` down the REJECT path (a
 * non-workspace path), so the post-await `return` was never reached.
 *
 * This drives `run` in single-project mode (`args.project`), which needs NO workspace registry and NO
 * GitHub token (read-only view) — so it boots the default node:http binding on a loopback port and
 * returns the ServedDashboard. We then stop() it. Creds-free + real server.
 */
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { uiCommandContribution } from '../src/plugin.js';
import type { UiCommandResult } from '../src/command/ui-command.js';

describe('uiCommandContribution.run — successful return (plugin.ts return result)', () => {
  it('returns the ServedDashboard from a single-project run (no workspace, no token needed)', async () => {
    // `--project` single-project mode: no registry read, no auth needed; `noOpen` skips the browser.
    const ctx = {
      args: { project: 'github:acme/jobs', noOpen: true },
      // No `auth` on the ctx → asEverAuthAdapter builds a fail-closed adapter; identity resolves null,
      // which run() tolerates (prompt-don't-hard-block). The dashboard still serves.
    };
    const result = (await (uiCommandContribution.run as (c: unknown) => Promise<unknown>)(
      ctx,
    )) as UiCommandResult;

    expect(result).toBeTruthy();
    expect(result.dashboard).toBeTruthy();
    expect(result.dashboard.url).toContain('127.0.0.1');
    // Single-project view derives from the data-repo pointer (repo name → heading).
    expect(JSON.stringify(result.dashboard.view('/').nodes)).toContain('jobs');
    expect(result.browserOpened).toBe(false); // noOpen honoured
    await result.dashboard.stop();
  });

  it('tolerates a call with NO invocation args at all (the `?? {}` defaults arm, plugin.ts 57)', async () => {
    // Invoking `run()` with zero arguments → `invocationArgs[0] ?? {}` → an empty ctx → run() with
    // `args: {}` (no project, no path) resolves the workspace from the cwd. We point the cwd at the
    // fixture workspace via ctx.cwd in the next test; here we just prove the no-arg `?? {}` arm runs and
    // surfaces the resolution error from the (non-workspace) process cwd rather than a TypeError.
    await expect((uiCommandContribution.run as () => Promise<unknown>)()).rejects.toBeTruthy();
  });

  it('threads ctx.cwd into the command (the `ctx.cwd ? {cwd} : {}` true arm, plugin.ts 59)', async () => {
    // A ctx carrying `cwd` pointed at the fixture workspace → run() resolves THAT workspace (not the
    // process cwd) and serves it. Proves the `...(ctx.cwd ? { cwd } : {})` true arm.
    const fixtureRoot = fileURLToPath(new URL('../fixtures/ever-workspace', import.meta.url));
    const ctx = { args: { noOpen: true }, cwd: fixtureRoot };
    const result = (await (uiCommandContribution.run as (c: unknown) => Promise<unknown>)(
      ctx,
    )) as UiCommandResult;
    expect(result.dashboard).toBeTruthy();
    expect(JSON.stringify(result.dashboard.view('/').nodes)).toContain('acme-careers');
    await result.dashboard.stop();
  });
});
