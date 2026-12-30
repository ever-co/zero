/**
 * E-F · LIVE-MODEL console regression: the agentic `0` console drives a REAL OpenRouter turn that
 * carries BOTH the kit Output schema AND the gated ToolSet — the exact path that crashed in prod.
 *
 * WHY THIS EXISTS (the gap the prod console crashes exposed): the creds-free suites prove the console
 * against the deterministic OFFLINE floor (E-F37), which NEVER reaches the AI SDK's real
 * `Output.object` / tool-loop. So two live-only regressions shipped to the hosted console undetected:
 *   1. `Output.object({ schema })` on the console's VALIDATE-ONLY `DEFAULT_KIT_OUTPUT_SCHEMA`
 *      (vendor "ever-cli", `validate` only, no `~standard.jsonSchema`) → AI-SDK `asSchema` read `.input`
 *      on undefined → "Cannot read properties of undefined (reading 'input')".
 *   2. `asSchema(tool.inputSchema)` in `prepareToolsAndToolChoice` once the request carries a ToolSet —
 *      the console's tools hand a RAW json-schema object (`{}` / `{type:"object",…}`), which this AI-SDK
 *      version CALLS as a function → "TypeError: schema is not a function".
 *
 * Both fire on ONE online turn that has tools + an output schema. This test mounts the PRODUCTION
 * console (real `launchConsole` + the real gated `resolveConsoleSurface` toolset) over a fake TTY, binds
 * the REAL OpenRouter `AgentProvider` (un-mocked, ONLINE), and drives one turn. The agent is bound RAW
 * (NOT `withKitSchema`-forced) so the console's real validate-only `DEFAULT_KIT_OUTPUT_SCHEMA` reaches
 * `Output.object` — i.e. the test exercises crash site #1; mounting `surface.tools` makes the request
 * carry the ToolSet so `asSchema(tool.inputSchema)` runs at request-prep — crash site #2. A PRE-FIX
 * build throws here and FAILS; the fixed build (provider-ai-sdk ≥0.1.6) completes with a real reply.
 *
 * This is the test that would have caught all three hosted-console crashes (connect, output, tool)
 * locally, before any deploy. Per `CLAUDE.md` "Creds-free by default — but never at the cost of REAL
 * coverage": the offline floor can't exercise the live AI-SDK code path, so this is a REAL gated live
 * test. GATED: `describe.skipIf(!hasCred("OPENROUTER_API_KEY"))` — green-skips with no key, runs live
 * with one (key lifted from the local `*.env` credentials folder). `runLive` skips (never fails) on a transient
 * outage; a genuine `Output.object`/`asSchema` crash is NOT an availability error, so it rethrows + FAILS.
 */

import { afterEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { RenderOptions } from "ink";

// PRODUCTION console launcher + the PRODUCTION gated surface (vendor-aligned CLI source, as E-F37).
import { launchConsole, type ConsoleHandle } from "../../cli/src/console/launch.js";
import { resolveConsoleSurface } from "../../cli/src/console/console-surface.js";
// The fake-TTY pair + the live-test harness (cross-worker lock, transient-skip, real-bug-fail).
import { makeFakeStdin, makeFakeStdout, flush, type FakeStdout } from "../../cli/test/console/ink-tty.js";
import { runLive } from "../../cli/test/live/agent.js";
// The REAL opt-in OpenRouter AgentProvider (un-mocked) + the credential NAME it reads.
import { agentProvider, OPENROUTER_SECRET_REF } from "@ever-zero/provider-ai-openrouter";
import type { AgentProvider } from "@ever-zero/core";
import { hasCred } from "./live-creds.js";

const LIVE = hasCred(OPENROUTER_SECRET_REF); // "OPENROUTER_API_KEY"

/** A fake-TTY render pair so the mount never touches a real terminal (CI raw-mode safe), as E-F37. */
function fakeRender(stdout: FakeStdout): RenderOptions {
  return {
    stdin: makeFakeStdin() as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    exitOnCtrlC: false,
    patchConsole: false,
  };
}

/**
 * The REAL OpenRouter agent built from the plugin's own provider registration — the SAME
 * `MaybeOfflineAgent → AiSdkAgent` the hosted console resolves. With `OPENROUTER_API_KEY` ambient
 * (loaded by `hasCred`), the credential-aware selector takes the ONLINE path. A cheap, broadly
 * available structured-output model keeps the live cost tiny.
 */
function makeLiveOpenRouterAgent(): AgentProvider {
  const impl = agentProvider.impl as (ctx: unknown) => AgentProvider;
  return impl({ agent: { model: { vendor: "openai", name: "gpt-4o-mini" } } });
}

const handles: ConsoleHandle[] = [];
const repos: string[] = [];
afterEach(async () => {
  while (handles.length > 0) {
    try {
      handles.pop()!.unmount();
    } catch {
      /* already unmounted */
    }
  }
  while (repos.length > 0) {
    await fs.rm(repos.pop()!, { recursive: true, force: true }).catch(() => {});
  }
});

describe.skipIf(!LIVE)("E-F · live OpenRouter console turn (Output.object + tool-loop asSchema, the prod-crash path)", () => {
  it("creates a grounded page and serves the saved content in one teaching turn", async (ctx) =>
    runLive(ctx, async () => {
      const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-live-page-"));
      repos.push(repoRoot);
      await fs.mkdir(path.join(repoRoot, ".ever"));
      await fs.writeFile(path.join(repoRoot, "ever.yml"), "name: live-page\nplugins: []\n");
      const handle = launchConsole({
        repoRoot,
        agent: makeLiveOpenRouterAgent(),
        tools: resolveConsoleSurface({ repoRoot }).tools,
        render: fakeRender(makeFakeStdout()),
      });
      handles.push(handle);
      handle.setMode("accept-edits");
      const turn = await handle.submitLine(
        'Use create-page once to make the home page with slug "index", title "Garden walks" and body "Meet at the lake."',
      );
      expect(turn.finalReached).toBe(true);
      const markdown = await fs.readFile(path.join(repoRoot, "content/index.md"), "utf8");
      expect(markdown).toBe("# Garden walks\n\nMeet at the lake.\n");
      const url = handle.footer().previewUrl;
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const response = await fetch(url!, { redirect: "error", signal: AbortSignal.timeout(5000) });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("<p>Meet at the lake.</p>");
    }), 180_000);

  it(
    "a turn carrying the gated ToolSet + the kit Output schema completes on a LIVE model without an Output.object/asSchema crash",
    async (ctx) =>
      runLive(ctx, async () => {
        // A REAL on-disk data repo so the gated tools (read-content / edit-guidance) operate for real.
        const repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-live-console-"));
        repos.push(repo);
        await fs.mkdir(path.join(repo, ".ever"), { recursive: true });
        await fs.mkdir(path.join(repo, "content"), { recursive: true });
        await fs.writeFile(path.join(repo, "content", "index.md"), "# Home\n\nWelcome to the site.\n", "utf8");
        await fs.writeFile(path.join(repo, "ever.yml"), "name: live-console\nplugins: []\n", "utf8");

        // PRODUCTION gated surface — the real read + guidance-edit tools whose RAW json-schema
        // `inputSchema` is the `asSchema`-crash shape; mounting them makes the request carry the ToolSet.
        const surface = resolveConsoleSurface({ repoRoot: repo });
        expect(surface.tools.length).toBeGreaterThan(0);

        const stdout = makeFakeStdout();
        // RAW live agent (NOT withKitSchema-forced): the console's validate-only DEFAULT_KIT_OUTPUT_SCHEMA
        // reaches Output.object (crash site #1); surface.tools → asSchema(tool.inputSchema) (crash site #2).
        const handle = launchConsole({
          repoRoot: repo,
          agent: makeLiveOpenRouterAgent(),
          tools: surface.tools,
          hooks: surface.hooks,
          mcpPrompts: surface.mcpPrompts,
          render: fakeRender(stdout),
        });
        handles.push(handle);
        await flush();

        // The production gated toolset is actually mounted (so the request carries a real ToolSet).
        expect(handle.tools.has("read-content")).toBe(true);
        expect(handle.tools.has("edit-guidance")).toBe(true);

        // Drive ONE real online turn. A tool-directed prompt encourages a tool call, but the crash sites
        // fire regardless: `asSchema` runs over every tool schema at request-prep, and `Output.object`
        // wraps the validate-only kit schema on every turn. A throttled/aborted gateway throws a
        // transient error → `runLive` SKIPS; the `Output.object`/`asSchema` TypeErrors are NOT transient
        // → they rethrow and FAIL (the regression guard).
        const prompt =
          "Use the read-content tool to list this repo's content files, then reply with a one-sentence summary of the homepage.";
        let turn: Awaited<ReturnType<ConsoleHandle["submitLine"]>>;
        try {
          turn = await handle.submitLine(prompt);
        } catch (err) {
          // A schema-validity / structured-output / tool-schema regression is a REAL bug — make it FAIL,
          // never skip-mask it. (The original `additionalProperties: true` bridge surfaced here as a 400
          // "Invalid schema for response_format … additionalProperties … to be false", which the live
          // harness would otherwise classify as the transient "no object generated" and SKIP.) Rethrow a
          // message `runLive`'s availability classifier will NOT match, so the test FAILS on this class.
          const msg = err instanceof Error ? `${err.message} ${String((err as { cause?: unknown }).cause ?? "")}` : String(err);
          if (/additionalProperties|response_format|invalid[^a-z]{0,12}schema|schema is not a function|reading 'input'/i.test(msg)) {
            throw new Error(`REAL structured-output/tool schema regression (NOT a transient outage): ${msg.slice(0, 300)}`);
          }
          throw err; // a genuine transient (rate-limit / network / abort) → runLive SKIPS, never flakes.
        }

        if (turn.degraded || !turn.finalReached) {
          // No-agent degrade or an incomplete stream (timeout/aborted) is a transient availability
          // condition, not the schema regression — surface it as retryable so runLive SKIPS, never flakes.
          throw new Error("live OpenRouter: streamed turn did not complete (timeout/aborted) — transient");
        }

        // The live turn appended a user + a non-empty agent reply, and the footer's per-turn usage ticked
        // above zero — a REAL billed model turn that cleared BOTH Output.object and asSchema(toolInput).
        const transcript = handle.transcript();
        expect(transcript.find((l) => l.role === "user")?.content).toBe(prompt);
        const agentLine = transcript.find((l) => l.role === "agent");
        expect((agentLine?.content.trim().length ?? 0)).toBeGreaterThan(0);
        expect(handle.footer().tokens).toBeGreaterThan(0);

        // Belt-and-suspenders: neither prod-crash signature ever surfaced in the live transcript.
        const allText = transcript.map((l) => l.content).join("\n");
        expect(allText).not.toMatch(/schema is not a function|reading 'input'/i);
      }),
    180_000,
  );
});
