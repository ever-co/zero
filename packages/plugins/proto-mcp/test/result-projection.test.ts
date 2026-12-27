/**
 * @ever-zero/proto-mcp — the shared plan -> MCP tool result lowering (FR-011) + the provenance guard
 * (FR-014). Asserts grounded plans project to agent-json and ungrounded plans are refused.
 */

import { describe, expect, it } from "vitest";

import {
  projectToMcpResult,
  mcpErrorResult,
  type RenderEngineLike,
} from "../src/project-result.js";
import { UngroundedOutputError, defaultProvenanceGuard } from "../src/provenance.js";
import type { ResponsePlan } from "../src/types.js";

const groundedPlan: ResponsePlan = {
  catalogId: "jobs",
  records: [{ id: "j-1", title: "Robotics Engineer", team: "robotics", _source: "ever://jobs/j-1" }],
  provenance: [{ uri: "ever://jobs/j-1", dataVersion: "v1" }],
};

describe("projectToMcpResult", () => {
  it("projects a grounded plan to an agent-json text result", async () => {
    const plan: ResponsePlan = {
      catalogId: "jobs",
      records: [{ id: "j-1", title: "Robotics Engineer", team: "robotics" }],
      provenance: [{ uri: "ever://jobs/j-1", dataVersion: "v1" }],
    };
    const result = await projectToMcpResult(plan);
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.type).toBe("text");
    const parsed = JSON.parse(result.content[0]?.text ?? "{}");
    expect(parsed.records[0].title).toBe("Robotics Engineer");
  });

  it("refuses to project an ungrounded plan (FR-014)", async () => {
    const bare: ResponsePlan = { meta: { intent: "{}" } };
    await expect(projectToMcpResult(bare)).rejects.toBeInstanceOf(UngroundedOutputError);
  });

  it("lowers through an injected engine returning a STRING body + explicit contentType", async () => {
    const body = JSON.stringify([
      { id: "j-1", title: "Robotics Engineer", _source: "ever://jobs/j-1" },
    ]);
    const engine: RenderEngineLike = {
      project: () => ({ audience: "agent-json", contentType: "application/json", body }),
    };
    const result = await projectToMcpResult(groundedPlan, { engine });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0]!.text)[0].title).toBe("Robotics Engineer");
  });

  it("lowers through an engine returning a Uint8Array body (bodyToText decode arm)", async () => {
    const body = new TextEncoder().encode(
      JSON.stringify([{ id: "j-1", _source: "ever://jobs/j-1" }]),
    );
    // The bare `{ body, contentType }` engine shape with a NON-string contentType absent -> defaults.
    const engine: RenderEngineLike = { project: () => ({ body, contentType: "text/plain" }) };
    const result = await projectToMcpResult(groundedPlan, { engine });
    expect(JSON.parse(result.content[0]!.text)[0].id).toBe("j-1");
  });

  it("JSON-stringifies a plain-object engine body (bodyToText fallback arm)", async () => {
    // A body that is neither string, Uint8Array, nor a stream -> JSON.stringify fallback (line 58).
    const engine: RenderEngineLike = {
      project: () => ({ body: [{ id: "j-1", _source: "ever://jobs/j-1" }], contentType: "application/json" }),
    };
    const result = await projectToMcpResult(groundedPlan, { engine });
    expect(JSON.parse(result.content[0]!.text)[0].id).toBe("j-1");
  });

  it("drains a ReadableStream body from the engine (bodyToText stream arm)", async () => {
    const enc = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode('[{"id":"j-1",'));
        controller.enqueue(enc.encode('"_source":"ever://jobs/j-1"}]'));
        controller.close();
      },
    });
    // No `contentType` key at all -> the `"contentType" in projected` false arm defaults it.
    const engine: RenderEngineLike = { project: () => ({ body: stream }) as never };
    const result = await projectToMcpResult(groundedPlan, { engine });
    expect(JSON.parse(result.content[0]!.text)[0].id).toBe("j-1");
  });
});

describe("mcpErrorResult", () => {
  it("builds a typed MCP error result the host sees as a clean failure", () => {
    const r = mcpErrorResult("bad args");
    expect(r.isError).toBe(true);
    expect(r.content).toEqual([{ type: "text", text: "bad args" }]);
  });
});

describe("defaultProvenanceGuard.sanitizeInbound", () => {
  it("strips control characters from string args (injection-safety, §5)", () => {
    // NUL (0x00) + BEL (0x07) interleaved — constructed via escapes so this file has no literal
    // control bytes. The guard must remove them, leaving the clean payload.
    const dirty = { team: "robo" + String.fromCharCode(0) + "tics" + String.fromCharCode(7) };
    const clean = defaultProvenanceGuard.sanitizeInbound(dirty) as { team: string };
    expect(clean.team).toBe("robotics");
  });
});
