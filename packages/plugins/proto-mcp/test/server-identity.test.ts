/**
 * @ever-zero/proto-mcp — the configurable handshake identity (additive `BuildMcpServerOptions.serverInfo`).
 *
 * `buildMcpServer` advertises `{ name, version }` on the MCP handshake; by default it uses the
 * package identity (asserted in server-pipeline.test.ts), and now it honours an injected
 * `serverInfo`. We mock ONLY the external SDK to capture the ctor info — generation is the real thing.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StandardSchemaV1 } from "@ever-zero/core";

interface Captured {
  ctor: { name: string; version: string } | undefined;
}
const captured: Captured = { ctor: undefined };

vi.mock("@modelcontextprotocol/sdk/server/mcp.js", () => {
  class FakeMcpServer {
    constructor(info: { name: string; version: string }) {
      captured.ctor = info;
    }
    registerTool() {
      return {};
    }
    registerResource() {
      return {};
    }
    registerPrompt() {
      return {};
    }
  }
  return { McpServer: FakeMcpServer };
});

const { buildMcpServer, SERVER_NAME, SERVER_VERSION } = await import("../src/server.js");
import type { DataDefinition } from "../src/data-definition.js";

const str: StandardSchemaV1 = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (v: unknown) => ({ value: v }),
  },
};

const jobs: DataDefinition = {
  collections: [{ name: "jobs", fields: [{ name: "team", schema: str, filterable: true }] }],
  get types() {
    return this.collections;
  },
};

beforeEach(() => {
  captured.ctor = undefined;
});

describe("buildMcpServer — handshake identity", () => {
  it("defaults to the package name/version", () => {
    buildMcpServer(jobs);
    expect(captured.ctor).toEqual({ name: SERVER_NAME, version: SERVER_VERSION });
  });

  it("honours an injected serverInfo (additive option)", () => {
    buildMcpServer(jobs, { serverInfo: { name: "acme", version: "2.1.0" } });
    expect(captured.ctor).toEqual({ name: "acme", version: "2.1.0" });
  });

  it("exposes the package identity constants", () => {
    expect(SERVER_NAME).toBe("@ever-zero/proto-mcp");
    expect(SERVER_VERSION).toBe("0.0.0");
  });
});
