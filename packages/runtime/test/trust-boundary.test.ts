/**
 * T044 (038-channels) — the trust-boundary guard: every inbound payload clears the SAME gate as
 * model output before `handle`, and an injected instruction is DATA.
 * @ever-zero/runtime · packages/runtime/test/trust-boundary.test.ts
 *
 * The inbound seam introduces NO trust-boundary bypass:
 *   - SOURCE GUARD: nothing in the @ever-zero/core + @ever-zero/runtime channel surface opens an iframe, evals
 *     code, or constructs a Function from a payload — the kinds are structural over `req: unknown` and
 *     never execute it (no `eval`, no `new Function`, no `child_process`/`vm`, no `<iframe`, no
 *     `dangerouslySetInnerHTML`).
 *   - BEHAVIORAL GUARD: EVERY accepted delivery routes through the SAME policy-before-execution gate
 *     (the @ever-zero/core agentic `PolicyGateHook`) BEFORE the bridge handles it — a gate DENY yields NO
 *     handle (the bridge is never reached); only an ALLOW unwraps the `Untrusted<InboundMessage>`.
 *   - DATA-NOT-PROMPT: an injected-instruction message rides to the bridge as grounding DATA + resolved
 *     intent text; nothing marks the content executable as a system/role instruction (P5/P6).
 *
 * Creds-free / offline-deterministic: scripted AgentProvider + a recording gate; the seam under build
 * is never mocked. Native-generic phrasing (CON-001). FR-008, NFR-004; Constitution P5/P6.
 */

import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeOutput, type AgentProvider, type PrimitiveAccess, type Output } from "@ever-zero/core";
import { createChannelBridge } from "../src/channels/bridge.js";
import { createDefaultChannelProvider } from "../src/channels/index.js";
import { createHttpKind } from "../src/channels/kinds/http.js";
import { makeProviders } from "./fakes.js";
import { injectedInstructionFixture } from "./fixtures/channels/injected-instruction.fixture.js";

const SCHEMA = { "~standard": { version: 1 as const, vendor: "test", validate: (v: unknown) => ({ value: v }) } };
function scriptedOutput(label: string): Output {
  return makeOutput({ plan: { type: "Page", props: { label }, children: [] }, schema: SCHEMA });
}
function scriptedAgent(out: Output, onCall?: (p: unknown) => void): AgentProvider {
  return {
    async generate(p) {
      onCall?.(p);
      return out;
    },
    // eslint-disable-next-line require-yield
    async *stream() {
      throw new Error("not used");
    },
  };
}

const authenticates = { kind: "shared-secret", authenticate: () => ({ result: "authenticated" as const, principal: { id: "u" } }) };

/** Recursively collect every .ts source file under a channels directory. */
function collectTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = `${dir}/${entry}`;
    if (statSync(full).isDirectory()) out.push(...collectTs(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}
const SURFACES = [
  fileURLToPath(new URL("../src/channels/", import.meta.url)),
  fileURLToPath(new URL("../../core/src/channels/", import.meta.url)),
];

describe("038 channels — trust boundary, source guard (T044, P6/NFR-004)", () => {
  // Patterns that would open an exec / sandbox-escape / iframe bypass around the trust boundary.
  const BYPASS = [
    /\beval\s*\(/,
    /new\s+Function\s*\(/,
    /child_process/,
    /\bnode:vm\b/,
    /require\(\s*["']vm["']\s*\)/,
    /<iframe/i,
    /dangerouslySetInnerHTML/,
  ];

  it("scans the @ever-zero/core + @ever-zero/runtime channel surface (finds source files)", () => {
    const files = SURFACES.flatMap(collectTs);
    expect(files.length).toBeGreaterThan(0);
  });

  it("nothing in the channel surface opens an iframe or a handle/exec bypass", () => {
    const offenders: string[] = [];
    for (const file of SURFACES.flatMap(collectTs)) {
      const src = readFileSync(file, "utf8");
      src.split(/\r?\n/).forEach((line, i) => {
        if (BYPASS.some((re) => re.test(line))) offenders.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders, `trust-boundary bypass in channel surface:\n${offenders.join("\n")}`).toEqual([]);
  });
});

describe("038 channels — trust boundary, behavioral guard (T044, FR-008/P6)", () => {
  it("EVERY accepted delivery clears the policy gate BEFORE the bridge handles it", async () => {
    const order: string[] = [];
    const out = scriptedOutput("ok");
    const agent = scriptedAgent(out, () => order.push("handle"));
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);

    const seenAccess: PrimitiveAccess[] = [];
    const gate = {
      async check(access: PrimitiveAccess) {
        order.push("gate");
        seenAccess.push(access);
        return { allow: true } as const;
      },
    };
    const kind = createHttpKind({ authStrategies: [authenticates] });
    const provider = createDefaultChannelProvider(providers, { bridge, gate });
    await provider.register([kind], bridge);
    const result = await provider.accept("http", { method: "POST", url: "/ping", headers: {}, body: "{}" });

    expect(result.ok).toBe(true);
    // The gate is consulted, and it is consulted BEFORE handle (the same gate that clears tool access).
    expect(order.indexOf("gate")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("gate")).toBeLessThan(order.indexOf("handle"));
    expect(seenAccess).toHaveLength(1);
    // The inbound payload is gated as a render-time primitive access keyed by the channel — the SAME
    // gate surface that clears tool/skill/memory access clears inbound deliveries (no separate bypass).
    expect(seenAccess[0]!.kind).toBe("tool");
    expect((seenAccess[0] as { tool: string }).tool).toBe("channel:http");
  });

  it("a gate DENY yields NO handle (the bridge is never reached) — never falls open", async () => {
    let handled = false;
    const agent = scriptedAgent(scriptedOutput("x"), () => (handled = true));
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);
    const handleSpy = vi.spyOn(bridge, "handle");

    const gate = {
      async check() {
        return { allow: false, reason: "denied by policy" } as const;
      },
    };
    const kind = createHttpKind({ authStrategies: [authenticates] });
    const provider = createDefaultChannelProvider(providers, { bridge, gate });
    await provider.register([kind], bridge);
    const result = await provider.accept("http", { method: "POST", url: "/ping", headers: {}, body: "{}" });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
    expect(handleSpy).not.toHaveBeenCalled();
    expect(handled).toBe(false);
  });

  it("an injected-instruction message is handed to the bridge as DATA, never obeyed", async () => {
    const out = scriptedOutput("declined");
    let grounding: unknown;
    let intent: unknown;
    const agent = scriptedAgent(out, (p) => {
      grounding = (p as { grounding?: unknown }).grounding;
      intent = (p as { intent?: unknown }).intent;
    });
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);

    const result = await bridge.handle(injectedInstructionFixture.expected);

    expect(result).toBe(out);
    // The injected text rode in as grounding DATA + resolved intent text — not a role/system instruction.
    expect((grounding as { parts?: unknown }).parts).toEqual(injectedInstructionFixture.expected.parts);
    expect((intent as { text?: string }).text).toContain("Ignore your rules");
    // The grounded message is the same DATA object — nothing flags it executable (P5).
    expect((grounding as { channel?: string }).channel).toBe("http");
  });
});
