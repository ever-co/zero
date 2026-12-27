/**
 * local-detection — discover a LOCAL AI provider the user already has, so bare `0` can OFFER it
 * instead of silently dropping to the deterministic offline echo ("how does it connect to
 * a model if I never set any API keys?" gap).
 *
 * Two creds-free, OSS-friendly classes of local provider (Constitution P9 / OSS-only-defaults — all
 * local, no hosted credential):
 *   - a RUNNING OpenAI-compatible inference SERVER on a well-known loopback port:
 *       Ollama (`:11434`), vLLM (`:8000`), LM Studio (`:1234`). Detected by a short, abortable probe
 *       of its model-list endpoint. Wired through the existing `@ever-zero/provider-ai-local` (it already
 *       speaks the OpenAI-compatible protocol) by pointing its base URL at the detected server.
 *   - an INSTALLED local agent CLI on `PATH`: Claude Code (`claude`) or Codex (`codex`). Wired through
 *       a dedicated provider that shells the binary (`@ever-zero/provider-claude-code` / `-codex`).
 *
 * Everything here is PURE detection + INJECTABLE I/O (a `fetch` impl + a PATH-lookup impl) so it is
 * fully unit-testable with zero network/process and stays creds-free. No detection result is ever
 * auto-applied here — `bare.ts` decides whether to OFFER it (interactive) or surface a hint.
 */

import { spawnSync } from "node:child_process";

/** A local OpenAI-compatible inference server we know how to probe + wire through `provider-ai-local`. */
export interface LocalServerSpec {
  /** Stable id (used in the wired ever.yml comment + the offer label). */
  readonly id: "ollama" | "vllm" | "lmstudio";
  /** Human label shown in the startup offer. */
  readonly label: string;
  /** The loopback base URL (OpenAI-compatible `/v1`), e.g. `http://127.0.0.1:11434/v1`. */
  readonly baseUrl: string;
  /** The health endpoint probed to detect the server (relative to the host, not `baseUrl`). */
  readonly probePath: string;
}

/** The built-in local servers, in preference order (Ollama is the most common local default). */
export const LOCAL_SERVERS: readonly LocalServerSpec[] = [
  {
    id: "ollama",
    label: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    // Ollama answers its native `/api/tags` even before any OpenAI-compatible call; cheapest liveness probe.
    probePath: "http://127.0.0.1:11434/api/tags",
  },
  {
    id: "vllm",
    label: "vLLM",
    baseUrl: "http://127.0.0.1:8000/v1",
    probePath: "http://127.0.0.1:8000/v1/models",
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    baseUrl: "http://127.0.0.1:1234/v1",
    probePath: "http://127.0.0.1:1234/v1/models",
  },
] as const;

/** A local agent CLI we can shell as an AgentProvider when it is installed on PATH. */
export interface LocalCliSpec {
  /** Stable id / the `0 add <alias>` catalog alias for its provider plugin. */
  readonly id: "claude-code" | "codex";
  /** Human label shown in the startup offer. */
  readonly label: string;
  /** The executable name looked up on PATH. */
  readonly command: string;
  /** The catalog alias `bare.ts` wires into ever.yml `plugins:` when the user accepts. */
  readonly providerAlias: string;
}

/** The built-in local agent CLIs, in preference order. */
export const LOCAL_CLIS: readonly LocalCliSpec[] = [
  { id: "claude-code", label: "Claude Code (claude)", command: "claude", providerAlias: "claude-code" },
  { id: "codex", label: "Codex (codex)", command: "codex", providerAlias: "codex" },
] as const;

/** A discovered candidate — either a running server or an installed CLI — ready for `bare.ts` to offer. */
export type LocalProviderCandidate =
  | {
      readonly kind: "server";
      readonly id: LocalServerSpec["id"];
      readonly label: string;
      readonly baseUrl: string;
    }
  | {
      readonly kind: "cli";
      readonly id: LocalCliSpec["id"];
      readonly label: string;
      readonly command: string;
      readonly providerAlias: string;
    };

/** Injectable I/O so detection is unit-testable with zero network/process (and provably creds-free). */
export interface DetectionDeps {
  /** Probe a URL; resolve true iff a live local server answered ok. Default: a timed `fetch`. */
  readonly probe?: (url: string, timeoutMs: number) => Promise<boolean>;
  /** Look up an executable on PATH; resolve true iff present. Default: `spawnSync` of `--version`. */
  readonly hasCommand?: (command: string) => boolean;
  /** Per-probe timeout (ms). Short so a cold box never stalls the prompt. */
  readonly timeoutMs?: number;
}

/** Default per-probe timeout — short enough that probing three dead ports is imperceptible. */
export const DEFAULT_PROBE_TIMEOUT_MS = 400;

/**
 * Default server probe: a GET with an abort timeout. ANY thrown error (port closed, DNS, abort) →
 * `false` (fail-safe). A 2xx-4xx response counts as "a server is listening" (some servers 404 the
 * exact path but are clearly up); only a network-level failure means "nothing there".
 */
const defaultProbe = async (url: string, timeoutMs: number): Promise<boolean> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: "GET", signal: controller.signal });
    // A real HTTP response (even a 404) means something is listening on that loopback port.
    return res.status > 0;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Default PATH lookup: run `<command> --version` with output ignored. Exit 0 OR a non-ENOENT error
 * means the binary exists (some CLIs exit non-zero on `--version` but are still present). Only a
 * spawn `ENOENT` (not found) means "not installed". Cross-platform: `spawnSync` resolves PATH +
 * PATHEXT on Windows.
 */
const defaultHasCommand = (command: string): boolean => {
  try {
    const result = spawnSync(command, ["--version"], {
      stdio: "ignore",
      timeout: 2000,
      windowsHide: true,
    });
    // `error.code === "ENOENT"` ⇒ not on PATH. Any other outcome (exit code, timeout) ⇒ it exists.
    if (result.error && (result.error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    return true;
  } catch {
    return false;
  }
};

/**
 * Detect every RUNNING local OpenAI-compatible server, probed concurrently. Returns the matching
 * {@link LocalServerSpec}s in preference order (Ollama first). Pure detection — never wires anything.
 */
export const detectLocalServers = async (
  deps: DetectionDeps = {},
): Promise<LocalServerSpec[]> => {
  const probe = deps.probe ?? defaultProbe;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const results = await Promise.all(
    LOCAL_SERVERS.map(async (server) => {
      // FAIL-SAFE per probe: ANY thrown error (a rejected probe, including an INJECTED one) is treated
      // as "nothing listening" — never propagated. This honors the module's "Never throws" contract so a
      // single dead/erroring port can never sink the whole detection (or block the console launch).
      try {
        return (await probe(server.probePath, timeoutMs)) ? server : null;
      } catch {
        return null;
      }
    }),
  );
  return results.filter((s): s is LocalServerSpec => s !== null);
};

/** Detect every INSTALLED local agent CLI on PATH, in preference order (Claude Code first). */
export const detectLocalClis = (deps: DetectionDeps = {}): LocalCliSpec[] => {
  const hasCommand = deps.hasCommand ?? defaultHasCommand;
  // FAIL-SAFE per lookup: a `hasCommand` that throws (an injected fake, or a sandbox that rejects spawn)
  // is treated as "not installed" — never propagated (the module's "Never throws" contract).
  return LOCAL_CLIS.filter((cli) => {
    try {
      return hasCommand(cli.command);
    } catch {
      return false;
    }
  });
};

/**
 * Probe for BOTH local servers and installed agent CLIs, returning a single preference-ordered list of
 * {@link LocalProviderCandidate}s. Servers rank before CLIs (a running model server is the lower-latency,
 * fully-local default); within each class the built-in order wins. Returns `[]` when nothing local is
 * available (the genuine offline case — `bare.ts` then shows the go-live hint). Never throws.
 */
export const detectLocalProviders = async (
  deps: DetectionDeps = {},
): Promise<LocalProviderCandidate[]> => {
  const [servers, clis] = await Promise.all([
    detectLocalServers(deps),
    Promise.resolve(detectLocalClis(deps)),
  ]);
  const candidates: LocalProviderCandidate[] = [
    ...servers.map(
      (s): LocalProviderCandidate => ({ kind: "server", id: s.id, label: s.label, baseUrl: s.baseUrl }),
    ),
    ...clis.map(
      (c): LocalProviderCandidate => ({
        kind: "cli",
        id: c.id,
        label: c.label,
        command: c.command,
        providerAlias: c.providerAlias,
      }),
    ),
  ];
  return candidates;
};
