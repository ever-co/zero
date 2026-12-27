/**
 * T047 (038-channels) — the same-`Output` / no-free-form-reply guard.
 * @ever-zero/runtime · packages/runtime/test/reply-output.test.ts
 *
 * A channel reply is the SAME structured `Output` the render pipeline produces, projected BI-MODALLY
 * (inline reply or an out-of-band/streamed projection as the kind dictates) — NEVER a free-form,
 * per-channel markup path, and NEVER a second renderer. This guard pins:
 *   - the bridge's `handle` returns the EXACT `Output` instance the agent facet produced (same Agent ⇒
 *     same Output; the handle segment is the UNCHANGED 003 pipeline, no second renderer);
 *   - the kind's `replier(...).reply(output)` is handed that SAME `Output` (no transform to free-form);
 *   - the kind's `stream(output)` yields that SAME `Output` incrementally (bi-modal projection);
 *   - SOURCE GUARD: no kind constructs HTML/JSON reply bytes of its own (no `new Response(`, no
 *     `JSON.stringify(` over a payload, no `text/html`/`renderToString` reply path) — projection is
 *     owned by the render layer, not the channel kind.
 *
 * Creds-free / offline-deterministic: scripted AgentProvider returning a real `Output`; the seam under
 * build is never mocked. FR-006/FR-007, NFR-005; Constitution P3/P7. Native-generic (CON-001).
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeOutput, ALLOW_ALL_GATE, type AgentProvider, type Output } from "@ever-zero/core";
import { createChannelBridge } from "../src/channels/bridge.js";
import { createDefaultChannelProvider } from "../src/channels/index.js";
import { createHttpKind } from "../src/channels/kinds/http.js";
import { makeProviders } from "./fakes.js";

const SCHEMA = { "~standard": { version: 1 as const, vendor: "test", validate: (v: unknown) => ({ value: v }) } };
function scriptedOutput(label: string): Output {
  return makeOutput({ plan: { type: "Page", props: { label }, children: [] }, schema: SCHEMA });
}
function scriptedAgent(out: Output): AgentProvider {
  return {
    async generate() {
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

describe("038 channels — the reply is the SAME structured Output (T047, FR-006/FR-007, P3/P7)", () => {
  it("bridge.handle returns the EXACT Output the agent facet produced (no second renderer)", async () => {
    const out = scriptedOutput("page");
    const providers = makeProviders({ agent: scriptedAgent(out) });
    const bridge = createChannelBridge(providers);
    const result = await bridge.handle({
      channel: "http",
      sender: { verified: true, kind: "human" },
      conversation: "http:turn:1",
      parts: [{ type: "text", text: "hi" }],
      raw: {},
      receivedAt: "2026-06-20T00:00:00.000Z",
    });
    expect(result).toBe(out);
  });

  it("the kind's reply(output) is handed that SAME Output (never transformed to free-form)", async () => {
    const out = scriptedOutput("reply");
    let replied: Output | undefined;
    const providers = makeProviders({ agent: scriptedAgent(out) });
    const bridge = createChannelBridge(providers);
    const kind = createHttpKind({ authStrategies: [authenticates], onReply: (o) => (replied = o) });
    const provider = createDefaultChannelProvider(providers, { bridge, gate: ALLOW_ALL_GATE });
    await provider.register([kind], bridge);
    const result = await provider.accept("http", { method: "POST", url: "/ping", headers: {}, body: "{}" });
    expect(result.ok).toBe(true);
    expect(replied).toBe(out);
  });

  it("the kind's stream(output) yields the SAME Output incrementally (bi-modal projection)", async () => {
    const out = scriptedOutput("streamed");
    const kind = createHttpKind({ authStrategies: [authenticates] });
    const reply = kind.replier({});
    expect(reply.stream).toBeTypeOf("function");
    const chunks: unknown[] = [];
    for await (const chunk of reply.stream!(out)) chunks.push(chunk);
    expect(chunks).toEqual([out]);
  });

  it("SOURCE GUARD: no kind builds free-form reply bytes of its own (projection is the render layer's job)", () => {
    const KINDS_DIR = fileURLToPath(new URL("../src/channels/kinds/", import.meta.url));
    const FREEFORM = [/new\s+Response\s*\(/, /renderToString/, /text\/html/i, /JSON\.stringify\s*\(/];
    const offenders: string[] = [];
    for (const file of collectTs(KINDS_DIR)) {
      const src = readFileSync(file, "utf8");
      src.split(/\r?\n/).forEach((line, i) => {
        if (FREEFORM.some((re) => re.test(line))) offenders.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders, `a kind built a free-form reply path:\n${offenders.join("\n")}`).toEqual([]);
  });
});
