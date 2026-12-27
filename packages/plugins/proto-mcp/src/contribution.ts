/**
 * @ever-zero/proto-mcp — the ProtocolContribution this plugin adds via `reg.get(ProtocolPoint).add(...)`.
 *
 * Per the contract, a `proto-*` plugin contributes `{ path, capabilities, needs?, build(dataSchema) }`
 * where `build` GENERATES a Fetch handler FROM the one data definition — nothing hand-written
 * (FR-002, §74.1). The MCP server is Fetch-native, so it mounts on the same h3 server as REST/llms.txt
 * (§36). The kernel's `ProtocolContribution` type is looser (`{ path, build }`), so this richer object
 * structurally satisfies it while carrying the declared `capabilities`/`needs` the conflict resolver
 * and grant enforcer read (FR-016, FR-017).
 *
 * Spec: FR-002, FR-005, FR-016, FR-017; NFR-006.
 */

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import type { Capability, DataDefinition } from "./data-definition.js";
import {
  buildMcpServer,
  SERVER_NAME,
  SERVER_VERSION,
  type BuildMcpServerOptions,
} from "./server.js";
import { mcpSurfaceFromSchema } from "./surface.js";

/** Stable, addressable mount path for the MCP endpoint (NFR-006). */
export const MCP_PATH = "/mcp";

/** A Fetch handler — h3/Yoga/MCP are all Fetch-native (§36). */
export type FetchHandler = (req: Request) => Response | Promise<Response>;

/** Least-privilege resources this plugin declares; the kernel grants ONLY these (FR-016, NFR-009). */
export interface ResourceNeeds {
  readonly network?: readonly string[];
  readonly secrets?: readonly string[];
  readonly fs?: readonly string[];
}

/**
 * The MCP protocol contribution. Mirrors the spec's `ProtocolContribution` (richer than the kernel's
 * structural `{ path, build }`) so it accumulates on `ProtocolPoint` AND carries the declared
 * capability/needs metadata the conflict resolver + grant enforcer consume.
 */
export interface McpProtocolContribution {
  readonly path: string;
  readonly capabilities: readonly Capability[];
  readonly needs?: ResourceNeeds;
  /** Build the Fetch handler FROM the one data definition (FR-002). h3 mounts it (§74.1). */
  build(dataSchema: DataDefinition): FetchHandler;
}

/**
 * The MCP Streamable-HTTP transport is REAL here. The bundled `@modelcontextprotocol/sdk` ships a
 * Web-standard transport (`WebStandardStreamableHTTPServerTransport`, verified against the installed
 * SDK 1.29 in node_modules) whose `handleRequest(req: Request): Promise<Response>` IS a Fetch bridge —
 * exactly what h3/Yoga/Workers mount (§36). We run it STATELESS (no `sessionIdGenerator`) with
 * `enableJsonResponse: true`, the documented pattern for single-shot request/response MCP-over-HTTP:
 *   - a JSON-RPC `tools/call` / `tools/list` / `resources/*` / `prompts/*` POST reaches the generated
 *     surface and returns a real JSON-RPC result (NOT a 501), and
 *   - the surface is still advertised on GET (capability discovery — stable, crawlable, NFR-006).
 *
 * Stateless mode REQUIRES a fresh transport (and a freshly-`connect`ed `McpServer`) per request — the
 * SDK throws if a stateless transport is reused, to prevent JSON-RPC id collisions across callers. So
 * we build the canonical generated server (deterministic for a fixed data definition) per JSON-RPC
 * request and connect it to a per-request transport. No generated tool/resource/prompt changes; only
 * the transport attachment moved from "pending" to real.
 */
function mcpFetchHandler(
  dataSchema: DataDefinition,
  options: BuildMcpServerOptions,
): FetchHandler {
  // Pre-compute the discovery payload ONCE (it is a pure function of the fixed data definition), so
  // every GET answers from a cached object rather than re-deriving the surface counts per request.
  const identity = options.serverInfo ?? { name: SERVER_NAME, version: SERVER_VERSION };
  const surface = mcpSurfaceFromSchema(dataSchema);
  const discoveryBody = JSON.stringify({
    protocol: "mcp",
    transport: "streamable-http",
    server: { name: identity.name, version: identity.version },
    // Crawlable capability summary (NFR-006): the generated surface shape, derived deterministically.
    capabilities: {
      tools: surface.tools.length,
      resources: surface.resources.length,
      prompts: surface.prompts.length,
    },
  });

  return async (req: Request): Promise<Response> => {
    if (req.method === "GET") {
      // Discovery: list the server identity + the generated surface counts + that it speaks MCP over
      // Streamable HTTP here. Crawlable, deterministic, derived from the fixed data definition.
      return new Response(discoveryBody, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (req.method === "POST" || req.method === "DELETE") {
      // REAL transport binding. Build the canonical generated MCP server and bind it to the SDK's
      // Web-standard Streamable-HTTP transport. Stateless + JSON response mode -> a single self-
      // contained `tools/call` POST resolves to a real JSON-RPC result without a prior `initialize`.
      const server = buildMcpServer(dataSchema, options);
      const transport = new WebStandardStreamableHTTPServerTransport({
        // Stateless: no session id. A fresh transport is created per request (see doc block above).
        sessionIdGenerator: undefined,
        // Return a plain JSON-RPC response rather than opening an SSE stream — correct for the
        // request/response shape h3 mounts and for crawler-friendly single-shot calls.
        enableJsonResponse: true,
      });
      // `connect` registers the server's request handlers (tools/list, tools/call, resources/*,
      // prompts/*, ...) onto the transport so `handleRequest` routes a JSON-RPC message to them.
      await server.connect(transport);
      try {
        return await transport.handleRequest(req);
      } finally {
        // Release the per-request transport + server (stateless: nothing is retained between calls).
        await transport.close();
        await server.close();
      }
    }

    return new Response("Method Not Allowed", { status: 405 });
  };
}

/**
 * The contribution this plugin registers. `build(dataSchema)` returns the MCP Fetch handler generated
 * from the one data definition (FR-002). Read-first (no act capability) until D5/D11 are ratified.
 */
export function mcpContribution(
  options: BuildMcpServerOptions = {},
): McpProtocolContribution {
  return {
    path: MCP_PATH,
    capabilities: ["read"],
    needs: {
      // MCP reads live data through the resolved providers — it declares NO direct network/fs/secret
      // access of its own (the runtime/grounding providers hold those grants). Empty = least privilege.
      // The creds-free DEFAULT resolver's data-repo read is an embedder convenience an explicit
      // `localDataRepo`/`resolver` opts into; the contribution's declared surface stays minimal.
    },
    build(dataSchema: DataDefinition): FetchHandler {
      return mcpFetchHandler(dataSchema, options);
    },
  };
}
