/** 056 FR-005. A provider upgrade must assign each public entry point an owner. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

// These are ownership boundaries, not claims that an operator enabled every module.
// Keep the application-facing contract in core independent of the selected service.
const entries = {
  adapter: ["client", "events", "hooks"],
  project: [".", "client/errors", "sessions", "bundle", "local-dev", "server", "package.json",
    "agents/auth", "skills", "instructions", "context", "connections", "instrumentation",
    "instrumentation/otel", "ai", "models", "models/anthropic", "models/openai"],
  tools: ["tools", ...["approval", "sleep", "no_reply", "agent", "ask_question", "bash", "read_file",
    "write_file", "edit_file", "web_fetch", "web_search", "glob", "grep", "workflow", "agent_router"]
    .map(name => "tools/" + name)],
  workers: ["workflow", "workflow/api", "workflow-modules", "schedules", "schedules/testing", "schedules/vercel"],
  stores: ["memory", "memory/scope", "memory/file", "memory/file/vercel"],
  isolation: ["sandbox", "sandbox/provider", "sandbox/docker", "sandbox/host", "sandbox/just-bash", "sandbox/vercel"],
  transports: ["channels", ...["eve", "auth", "mcp", "a2a", "slack", "chat-sdk", "photon", "linq", "github",
    "discord", "twilio", "telegram", "teams", "linear"].map(name => "channels/" + name)],
  application: ["react", "vue", "svelte", "solid", "next", "vercel", "nuxt", "sveltekit", "tanstack", "vite"],
  validation: ["evals", "evals/expect", "evals/loaders", "evals/reporters"],
  extensions: ["extension", ...["code", "code/sandbox", "git", "git/tools", "git/sandbox", "self-modification/local",
    "self-modification/remote", "computer-use", "computer-use/tools", "computer-use/sandbox"]
    .map(name => "extensions/" + name)],
  experimental: ["workspace", "workflow", "agent", "agent/browser", "agent/storage", "sandbox/just-bash",
    "channels/github", "channels/discord/gateway", "harness", "schedules/testing", "schedules", "schedules/vercel",
    "channels", "connections", "extensions/custom-skills", "extensions/custom-skills/policies",
    "extensions/custom-skills/repository"].map(name => "experimental/" + name),
};

it("checks provider entry points without importing tools, credentials or application frameworks", () => {
  const resolve = createRequire(import.meta.url).resolve;
  const manifest = JSON.parse(readFileSync(resolve("eve/package.json"), "utf8"));
  const declared = Object.keys(manifest.exports).filter(key => key !== "./internal" && !key.startsWith("./internal/"));
  const expected = Object.values(entries).flat().map(name => name === "." ? "." : "./" + name);
  expect(new Set(expected).size).toBe(expected.length);
  expect(declared.sort()).toEqual(expected.sort());
  for (const key of entries.adapter) expect(resolve("eve/" + key)).toBeTruthy();
});
