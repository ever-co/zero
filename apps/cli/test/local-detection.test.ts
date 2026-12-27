/**
 * local-detection — unit tests for the local AI provider discovery (servers + installed CLIs).
 * Fully injected I/O: no real network, no real process spawn — creds-free + deterministic.
 */

import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROBE_TIMEOUT_MS,
  detectLocalClis,
  detectLocalProviders,
  detectLocalServers,
  LOCAL_CLIS,
  LOCAL_SERVERS,
  type DetectionDeps,
} from "../src/local-detection.js";

describe("detectLocalServers — running OpenAI-compatible servers", () => {
  it("returns only the servers whose probe answers, in preference order", async () => {
    // Only Ollama's port answers.
    const probe = async (url: string) => url.includes("11434");
    const found = await detectLocalServers({ probe });
    expect(found.map((s) => s.id)).toEqual(["ollama"]);
    expect(found[0]?.baseUrl).toBe("http://127.0.0.1:11434/v1");
  });

  it("returns multiple servers preserving the built-in order (Ollama before vLLM before LM Studio)", async () => {
    const probe = async () => true; // every port answers
    const found = await detectLocalServers({ probe });
    expect(found.map((s) => s.id)).toEqual(["ollama", "vllm", "lmstudio"]);
  });

  it("returns [] when nothing is listening (all probes fail-safe to false)", async () => {
    const probe = async () => false;
    expect(await detectLocalServers({ probe })).toEqual([]);
  });

  it("a probe that throws is treated as 'not there' (never propagates)", async () => {
    const probe = async () => {
      throw new Error("ECONNREFUSED");
    };
    await expect(detectLocalServers({ probe })).resolves.toEqual([]);
  });

  it("passes the configured timeout through to the probe", async () => {
    const seen: number[] = [];
    const probe = async (_url: string, timeoutMs: number) => {
      seen.push(timeoutMs);
      return false;
    };
    await detectLocalServers({ probe, timeoutMs: 123 });
    expect(seen.every((t) => t === 123)).toBe(true);
  });
});

describe("detectLocalClis — installed local agent CLIs on PATH", () => {
  it("returns only the CLIs present on PATH, in preference order", () => {
    const hasCommand = (cmd: string) => cmd === "claude";
    const found = detectLocalClis({ hasCommand });
    expect(found.map((c) => c.id)).toEqual(["claude-code"]);
    expect(found[0]?.providerAlias).toBe("claude-code");
  });

  it("returns both when claude + codex are installed", () => {
    const found = detectLocalClis({ hasCommand: () => true });
    expect(found.map((c) => c.id)).toEqual(["claude-code", "codex"]);
  });

  it("returns [] when no agent CLI is installed", () => {
    expect(detectLocalClis({ hasCommand: () => false })).toEqual([]);
  });
});

describe("detectLocalProviders — combined, preference-ordered candidates", () => {
  it("ranks running servers before installed CLIs", async () => {
    const deps: DetectionDeps = {
      probe: async (url) => url.includes("11434"), // Ollama up
      hasCommand: (cmd) => cmd === "claude", // Claude Code installed
    };
    const candidates = await detectLocalProviders(deps);
    expect(candidates.map((c) => `${c.kind}:${c.id}`)).toEqual([
      "server:ollama",
      "cli:claude-code",
    ]);
  });

  it("returns [] when nothing local is available (the genuine offline case)", async () => {
    const candidates = await detectLocalProviders({
      probe: async () => false,
      hasCommand: () => false,
    });
    expect(candidates).toEqual([]);
  });

  it("carries the wiring fields each candidate kind needs (baseUrl / providerAlias)", async () => {
    const candidates = await detectLocalProviders({
      probe: async (url) => url.includes("8000"), // vLLM up
      hasCommand: (cmd) => cmd === "codex",
    });
    const server = candidates.find((c) => c.kind === "server");
    const cli = candidates.find((c) => c.kind === "cli");
    expect(server).toMatchObject({ kind: "server", id: "vllm", baseUrl: "http://127.0.0.1:8000/v1" });
    expect(cli).toMatchObject({ kind: "cli", id: "codex", command: "codex", providerAlias: "codex" });
  });
});

describe("static specs", () => {
  it("ships the three known servers and two known CLIs", () => {
    expect(LOCAL_SERVERS.map((s) => s.id)).toEqual(["ollama", "vllm", "lmstudio"]);
    expect(LOCAL_CLIS.map((c) => c.id)).toEqual(["claude-code", "codex"]);
    expect(DEFAULT_PROBE_TIMEOUT_MS).toBeGreaterThan(0);
  });
});
