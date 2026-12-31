/**
 * local-ai-offer — the bare-`0` startup OFFER logic. Fully injected: detection results, a fake confirm,
 * a fake ever.yml reader/writer, a fake install, and a fake re-resolve — NO network, NO process spawn,
 * NO real fs. Creds-free + deterministic.
 *
 * Asserts: the should-offer gate (offline-floor + no explicit agent config); server-accept wires
 * provider-ai-local + the detected base URL (+ the in-process env) and goes live on re-resolve;
 * cli-accept wires the provider plugin; decline keeps offline; a detection error / no candidate is a
 * silent no-op; and the offer never throws on a wiring failure.
 */

import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  offerLocalAi,
  shouldOfferLocalAi,
  hasExplicitAgentConfig,
  offerMessage,
  SERVER_PROVIDER_PACKAGE,
  SERVER_PROVIDER_ALIAS,
  SERVER_BASE_URL_ENV,
  type OfferDeps,
} from "../src/local-ai-offer.js";
import type { CommandContext } from "../src/kernel-bridge.js";
import type { EverYml } from "../src/ever-yml.js";
import type { LocalProviderCandidate } from "../src/local-detection.js";
import type { PluginInstallOutcome } from "../src/install-plugin.js";

beforeEach(() => {
  vi.stubEnv("EVER_AGENT_OFFLINE", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** A minimal CommandContext stub for the offer (only the fields the offer reads). */
function fakeCtx(over: Partial<CommandContext> = {}): CommandContext {
  return {
    cwd: "/repo",
    isEverRepo: true,
    repo: {} as CommandContext["repo"],
    agent: {} as CommandContext["agent"],
    agentOffline: true,
    resolved: null,
    journal: {} as CommandContext["journal"],
    git: {} as CommandContext["git"],
    config: {},
    profile: null,
    deployTargetType: "node",
    instructionPreamble: null,
    secDisclosures: [],
    compatRecognition: { recognized: false, concepts: [] },
    log: () => {},
    ...over,
  };
}

const OLLAMA: LocalProviderCandidate = {
  kind: "server",
  id: "ollama",
  label: "Ollama",
  baseUrl: "http://127.0.0.1:11434/v1",
};
const CLAUDE: LocalProviderCandidate = {
  kind: "cli",
  id: "claude-code",
  label: "Claude Code (claude)",
  command: "claude",
  providerAlias: "claude-code",
};

const okInstall = (pkg: string): PluginInstallOutcome => ({
  package: pkg,
  plugins: [pkg],
  install: { pm: "pnpm", action: "install", package: pkg, status: "installed" },
  ok: true,
  manifestCreated: false,
});

/** A captured-writes ever.yml fake: an in-memory doc the writer mutates, so we can assert the diff. */
function fakeYmlStore(initial: EverYml = {}) {
  let doc: EverYml = initial;
  return {
    readYml: async () => doc,
    writeYml: async (_cwd: string, next: EverYml) => {
      doc = next;
      return JSON.stringify(next);
    },
    get current() {
      return doc;
    },
  };
}

describe("shouldOfferLocalAi / hasExplicitAgentConfig — the gate", () => {
  it("offers only when the agent is the offline floor", () => {
    expect(shouldOfferLocalAi(fakeCtx({ agentOffline: true }))).toBe(true);
    expect(shouldOfferLocalAi(fakeCtx({ agentOffline: false }))).toBe(false);
  });

  it("does NOT offer when ever.yml already selects/configures an agent", () => {
    expect(shouldOfferLocalAi(fakeCtx({ config: { agent: { provider: "provider-ai-openrouter" } } }))).toBe(false);
    expect(shouldOfferLocalAi(fakeCtx({ config: { agent: { model: { vendor: "anthropic", name: "x" } } } }))).toBe(false);
    expect(shouldOfferLocalAi(fakeCtx({ config: { agent: "ever-provider-ai-sdk" } }))).toBe(false);
    expect(shouldOfferLocalAi(fakeCtx({ config: { plugins: ["@ever-zero/provider-ai-local"] } }))).toBe(false);
    expect(hasExplicitAgentConfig({ plugins: { [SERVER_PROVIDER_PACKAGE]: null } })).toBe(true);
    expect(shouldOfferLocalAi(fakeCtx({ config: { plugins: ["@ever-zero/provider-claude-code"] } }))).toBe(false);
  });

  it("DOES offer with an unrelated plugin / empty config", () => {
    expect(hasExplicitAgentConfig({})).toBe(false);
    expect(hasExplicitAgentConfig({ plugins: ["@ever-zero/kit-html"] })).toBe(false);
    expect(shouldOfferLocalAi(fakeCtx({ config: { plugins: ["@ever-zero/kit-html"] } }))).toBe(true);
  });
});

describe("offerMessage", () => {
  it("names a running server with its base URL", () => {
    expect(offerMessage(OLLAMA)).toMatch(/Detected Ollama running locally .*11434.*install.*ever\.yml.*\[y\/N\]/i);
  });
  it("names an installed CLI", () => {
    expect(offerMessage(CLAUDE)).toMatch(/Found Claude Code .*installed.*install.*ever\.yml.*\[y\/N\]/i);
  });
});

describe("offerLocalAi — no candidate / detection error", () => {
  it("is a silent no-op when nothing is detected", async () => {
    const out = await offerLocalAi(fakeCtx(), { detect: async () => [] });
    expect(out.candidate).toBeNull();
    expect(out.accepted).toBe(false);
    expect(out.wired).toBe(false);
    expect(out.message).toBeNull();
  });

  it("never throws + stays offline when detection rejects", async () => {
    const out = await offerLocalAi(fakeCtx(), {
      detect: async () => {
        throw new Error("boom");
      },
    });
    expect(out.candidate).toBeNull();
    expect(out.live).toBe(false);
  });
});

describe("offerLocalAi — decline", () => {
  it.each(["/why", "", "maybe", "no"])("never installs a provider for input %j", async (answer) => {
    const input = Object.assign(new PassThrough(), { isTTY: true });
    const install = vi.fn(async () => okInstall("provider"));
    const writeYml = vi.fn(async () => "");
    setImmediate(() => input.end(answer + "\n"));
    const out = await offerLocalAi(fakeCtx(), {
      detect: async () => [CLAUDE],
      prompt: { input, output: new PassThrough() },
      readYml: async () => ({}), writeYml, install, reResolve: async (ctx) => ctx,
    });
    expect(out.accepted).toBe(false);
    expect(install).not.toHaveBeenCalled();
    expect(writeYml).not.toHaveBeenCalled();
  });

  it.each(["1", "true", "yes", " ON "])("skips discovery when EVER_AGENT_OFFLINE is %s", async (value) => {
    const detect = vi.fn(async () => []);
    vi.stubEnv("EVER_AGENT_OFFLINE", value);
    await offerLocalAi(fakeCtx(), { detect });
    expect(detect).not.toHaveBeenCalled();
  });

  it("declines when the input is not interactive", async () => {
    const install = vi.fn(async () => okInstall(SERVER_PROVIDER_PACKAGE));
    const out = await offerLocalAi(fakeCtx(), {
      detect: async () => [OLLAMA],
      prompt: { input: new PassThrough(), output: new PassThrough() },
      install,
    });
    expect(out.accepted).toBe(false);
    expect(install).not.toHaveBeenCalled();
  });

  it("keeps offline and surfaces the later-setup hint", async () => {
    const out = await offerLocalAi(fakeCtx(), {
      detect: async () => [OLLAMA],
      confirm: async () => false,
    });
    expect(out.candidate).toEqual(OLLAMA);
    expect(out.accepted).toBe(false);
    expect(out.wired).toBe(false);
    expect(out.live).toBe(false);
    expect(out.message).toMatch(/set this up later/);
  });
});

describe("offerLocalAi — SERVER accept (Ollama)", () => {
  it("wires provider-ai-local + the detected base URL + the in-process env, and goes live on re-resolve", async () => {
    const store = fakeYmlStore();
    const env: NodeJS.ProcessEnv = {};
    const installed: string[] = [];
    const reResolved = fakeCtx({ agentOffline: false }); // a real provider now resolves.
    const input = Object.assign(new PassThrough(), { isTTY: true });
    setImmediate(() => input.end(" YES \n"));
    const writeYml = vi.fn(store.writeYml);

    const deps: OfferDeps = {
      detect: async () => [OLLAMA],
      prompt: { input, output: new PassThrough() },
      readYml: store.readYml,
      writeYml,
      install: async (_cwd, name) => {
        installed.push(name);
        return okInstall(SERVER_PROVIDER_PACKAGE);
      },
      reResolve: async () => reResolved,
      env,
    };
    const out = await offerLocalAi(fakeCtx(), deps);

    expect(out.accepted).toBe(true);
    expect(out.wired).toBe(true);
    expect(out.live).toBe(true);
    expect(out.ctx).toBe(reResolved);
    expect(writeYml).toHaveBeenCalledTimes(1);
    // ever.yml wired: provider + base URL + enabled + model + the plugin entry (the reviewable diff).
    const doc = store.current as { agent?: { provider?: string; local?: { baseURL?: string; enabled?: boolean }; model?: unknown }; plugins?: string[] };
    expect(doc.agent?.provider).toBe(SERVER_PROVIDER_ALIAS);
    expect(doc.agent?.local?.baseURL).toBe(OLLAMA.baseUrl);
    expect(doc.agent?.local?.enabled).toBe(true);
    expect(doc.agent?.model).toEqual({ vendor: "ollama", name: "llama3.1" });
    expect(doc.plugins).toContain(SERVER_PROVIDER_PACKAGE);
    // The in-process session env is pointed at the detected server.
    expect(env[SERVER_BASE_URL_ENV]).toBe(OLLAMA.baseUrl);
    // The provider plugin was installed via the catalog alias.
    expect(installed).toEqual([SERVER_PROVIDER_ALIAS]);
    // The message confirms the live connection + the ollama-pull hint.
    expect(out.message).toMatch(/Connected Ollama/);
    expect(out.message).toMatch(/ollama pull llama3.1/);
  });

  it("reports CONFIGURED (not live) when re-resolve stays offline — bare.ts then performs the restart", async () => {
    const store = fakeYmlStore();
    const out = await offerLocalAi(fakeCtx(), {
      detect: async () => [OLLAMA],
      confirm: async () => true,
      readYml: store.readYml,
      writeYml: store.writeYml,
      install: async () => okInstall(SERVER_PROVIDER_PACKAGE),
      reResolve: async (ctx) => ctx, // still the offline floor (agentOffline stays true).
      env: {},
    });
    expect(out.wired).toBe(true);
    expect(out.live).toBe(false);
    // The offer states only WHAT was configured — it must NOT tell the user to "Restart `0`" (bare.ts
    // performs an actual re-exec restart for the accepted+wired+!live case, so a manual-restart line here
    // would be both redundant and the misleading "says restart but keeps running offline" bug).
    expect(out.message).toMatch(/Configured Ollama/);
    expect(out.message).not.toMatch(/Restart `0`/);
  });
});

describe("offerLocalAi — CLI accept (Claude Code)", () => {
  it("wires agent.provider + installs the provider plugin", async () => {
    const store = fakeYmlStore();
    const installed: string[] = [];
    const reResolved = fakeCtx({ agentOffline: false });
    const out = await offerLocalAi(fakeCtx(), {
      detect: async () => [CLAUDE],
      confirm: async () => true,
      readYml: store.readYml,
      writeYml: store.writeYml,
      install: async (_cwd, name) => {
        installed.push(name);
        return okInstall("@ever-zero/provider-claude-code");
      },
      reResolve: async () => reResolved,
      env: {},
    });
    expect(out.accepted).toBe(true);
    expect(out.wired).toBe(true);
    expect(out.live).toBe(true);
    const doc = store.current as { agent?: { provider?: string } };
    expect(doc.agent?.provider).toBe("claude-code");
    expect(installed).toEqual(["claude-code"]);
    expect(out.message).toMatch(/Connected Claude Code/);
  });
});

describe("offerLocalAi — wiring failure degrades to offline (never throws)", () => {
  it.each(["failed", "unavailable"] as const)("keeps the previous settings if install is %s", async (status) => {
    for (const candidate of [OLLAMA, CLAUDE]) {
      const original = fakeCtx();
      const env: NodeJS.ProcessEnv = {};
      const writeYml = vi.fn(async () => "");
      const reResolve = vi.fn(async () => fakeCtx({ agentOffline: false }));
      const result = okInstall("provider");
      const out = await offerLocalAi(original, {
        detect: async () => [candidate], confirm: async () => true,
        readYml: async () => ({}), writeYml, env, reResolve,
        install: async () => ({ ...result, ok: status !== "failed", install: { ...result.install, status } }),
      });
      expect(out).toMatchObject({ accepted: true, wired: false, live: false });
      expect(out.ctx).toBe(original);
      expect(out.message).toMatch(/install/i);
      expect(writeYml).not.toHaveBeenCalled();
      expect(reResolve).not.toHaveBeenCalled();
      expect(env[SERVER_BASE_URL_ENV]).toBeUndefined();
    }
  });

  it("returns an actionable message and the unchanged ctx when install throws", async () => {
    const original = fakeCtx();
    const out = await offerLocalAi(original, {
      detect: async () => [CLAUDE],
      confirm: async () => true,
      readYml: async () => ({}),
      writeYml: async () => "",
      install: async () => {
        throw new Error("PM exploded");
      },
      reResolve: async () => fakeCtx({ agentOffline: false }),
      env: {},
    });
    expect(out.accepted).toBe(true);
    expect(out.wired).toBe(false);
    expect(out.live).toBe(false);
    expect(out.ctx).toBe(original);
    expect(out.message).toMatch(/Could not configure/);
  });
});

describe("offerLocalAi — uses the injected logger", () => {
  it("logs the outcome message via the ctx logger by default", async () => {
    const log = vi.fn();
    await offerLocalAi(fakeCtx({ log }), {
      detect: async () => [OLLAMA],
      confirm: async () => true,
      readYml: async () => ({}),
      writeYml: async () => "",
      install: async () => okInstall(SERVER_PROVIDER_PACKAGE),
      reResolve: async () => fakeCtx({ agentOffline: false }),
      env: {},
    });
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/Connected Ollama/));
  });
});
