/**
 * @ever-zero/proto-mcp — build the MCP server from the one data definition (FR-002), wiring each
 * generated tool/resource/prompt to the SHARED pipeline. This is where the official MCP TypeScript
 * SDK (`@modelcontextprotocol/sdk`) is the ONLY vendor this package touches — Fetch-native, it slots
 * into the same h3 server the other protocol surfaces mount on (§36 Table 18, §72.5, impl ref 18).
 *
 * The SDK's `McpServer` API (verified against modelcontextprotocol.io, June 2026):
 *   import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
 *   server.registerTool(name, { description, inputSchema }, async (args) => ({ content: [...] }))
 *   server.registerResource(name, uri, { description }, async (uri) => ({ contents: [...] }))
 *   server.registerPrompt(name, { description }, async () => ({ messages: [...] }))
 * `inputSchema` is a Zod raw shape (record of Zod schemas), not pre-converted JSON Schema.
 *
 * We keep the SDK usage minimal and route the AUTHORITATIVE arg validation through our own
 * Standard-Schema (`mapCallToIntent`), so a wrong guess about the SDK's deep types cannot weaken
 * FR-013. The handler resolves the call to the shared Intent, asks the runtime to produce/serve the
 * plan ONCE, then lowers it to `agent-json` (FR-005, FR-010, FR-011).
 *
 * Spec: FR-002, FR-005, FR-010, FR-011, FR-013, FR-014.
 */

import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { filterableFields, findCollection, type DataDefinition } from "./data-definition.js";

/**
 * A minimal structural facade over the SDK's `McpServer` covering ONLY the three registration
 * methods we use, in their documented shapes (verified June 2026). We drive the real `McpServer`
 * through this facade so our call sites are checked against the documented API rather than the SDK's
 * churning internal generics (the instruction: keep usage minimal/correct for libs whose typings may
 * have moved). `skipLibCheck` keeps the SDK's own `.d.ts` from erroring; this keeps OUR calls honest.
 *
 * TODO(M4): drop this facade and rely on the SDK's exported types once the version is pinned and its
 *   `registerTool`/`registerResource`/`registerPrompt` signatures are verified against the lockfile.
 */
interface McpServerFacade {
  registerTool(
    name: string,
    config: { description?: string; inputSchema?: Record<string, unknown> },
    handler: (args: Record<string, unknown>) => Promise<McpToolResult>,
  ): unknown;
  registerResource(
    name: string,
    uri: string,
    config: { description?: string },
    handler: (uri: URL) => Promise<{
      contents: { uri: string; mimeType?: string; text: string }[];
    }>,
  ): unknown;
  registerPrompt(
    name: string,
    config: { description?: string },
    handler: () => Promise<{
      messages: { role: "user" | "assistant"; content: { type: "text"; text: string } }[];
    }>,
  ): unknown;
}
import { localDataRepoResolver, type LocalDataRepoOptions } from "./local-data-repo.js";
import { McpCallError, mapCallToIntent } from "./map-call-to-intent.js";
import { mcpErrorResult, projectToMcpResult, type RenderEngineLike } from "./project-result.js";
import { defaultProvenanceGuard, type ProvenanceGuard } from "./provenance.js";
import { mcpSurfaceFromSchema } from "./surface.js";
import type { Intent, McpToolResult, ResponsePlan } from "./types.js";

/** Package metadata advertised on the MCP handshake (the defaults; overridable via options). */
export const SERVER_NAME = "@ever-zero/proto-mcp";
export const SERVER_VERSION = "0.0.0";

/** The identity a built MCP server advertises on the handshake. */
export interface McpServerInfo {
  readonly name: string;
  readonly version: string;
}

/**
 * The runtime seam the MCP surface resolves an Intent through. The plan is produced ONCE (cache HIT
 * or Agent) — the MCP surface never re-plans (§65.1). Structural so this package does not import the
 * full runtime; the kernel injects the real resolver at build time.
 *
 * TODO(M4): wire to `@ever-zero/runtime`'s `Runtime.render(request)` and pass the resolved `RenderEngine`
 *   as `engine`; the `Intent -> ResponsePlan` contract already matches the runtime's RenderPlan.
 */
export interface PlanResolver {
  /** Resolve a typed intent to the shared response plan (cache-first; Agent only on a miss). */
  resolve(intent: Intent): Promise<ResponsePlan> | ResponsePlan;
}

/** Options for building the MCP server — all optional so the plugin works standalone (degraded). */
export interface BuildMcpServerOptions {
  /**
   * Resolves an Intent to the shared plan. Omitted -> the creds-free DEFAULT resolver that reads
   * GROUNDED facts from the local data repo over `node:fs` ({@link localDataRepoResolver}); the live
   * runtime resolver (cache-first, Agent on miss) overrides it whenever the kernel supplies one.
   */
  readonly resolver?: PlanResolver;
  /**
   * Tunables for the creds-free DEFAULT resolver (data-repo `root`/`cwd`). Ignored when an explicit
   * `resolver` is supplied. When omitted the default reads from `./data` relative to `process.cwd()`,
   * and is given the resolved `dataSchema` so it rejects an unknown collection (FR-013).
   */
  readonly localDataRepo?: Omit<LocalDataRepoOptions, "dataSchema">;
  /** The resolved 004 render engine; omitted -> the JSON fallback projection (project-result.ts). */
  readonly engine?: RenderEngineLike;
  /** The provenance/injection guard; omitted -> the default (provenance.ts). */
  readonly guard?: ProvenanceGuard;
  /**
   * Identity advertised on the MCP handshake. Omitted -> `{ name: '@ever-zero/proto-mcp', version }`.
   * Lets an embedder badge the server (e.g. with the site name) without forking generation.
   */
  readonly serverInfo?: McpServerInfo;
}

/**
 * A genuinely-fail-closed resolver: returns an empty, UNGROUNDED plan so the ProvenanceGuard refuses
 * to project it (FR-014) — failing safe rather than fabricating records. Retained as the explicit
 * floor for an embedder that wants NO data source at all; the build default is now the creds-free
 * {@link localDataRepoResolver}, which serves REAL grounded facts when a data repo is present and
 * degrades to exactly this empty plan when it is not. Exported so callers/tests can opt into it.
 */
export const EMPTY_RESOLVER: PlanResolver = {
  resolve(intent: Intent): ResponsePlan {
    return { meta: { intent: JSON.stringify(intent) } };
  },
};

/** Build the Zod raw shape the SDK wants for a `list_<collection>` tool's filterable args. */
function listShape(dataSchema: DataDefinition, collection: string): Record<string, z.ZodTypeAny> {
  const def = findCollection(dataSchema, collection);
  if (!def) return {};
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const field of filterableFields(def)) {
    // Every filter is optional; the AUTHORITATIVE per-field validation runs in mapCallToIntent
    // against the field's own Standard-Schema, so we keep the SDK shape permissive-but-typed.
    shape[field.name] = z.unknown().optional();
  }
  return shape;
}

/** The Zod raw shape for a `get_<collection>` tool: a required string id. */
function getShape(): Record<string, z.ZodTypeAny> {
  return { id: z.string().min(1) };
}

/**
 * Build a fully-wired MCP server from ONE data definition. Every tool/resource/prompt is GENERATED
 * (FR-002); none is hand-written. The returned object is the SDK `McpServer` instance — Fetch-native
 * transport is attached by the contribution layer (contribution.ts).
 */
export function buildMcpServer(
  dataSchema: DataDefinition,
  options: BuildMcpServerOptions = {},
): McpServer {
  // Default to the creds-free local-data-repo resolver: it reads GROUNDED facts from `./data` over
  // `node:fs` and serves them out of the box, while degrading to an empty (fail-closed) plan when no
  // repo is present. The kernel-injected runtime resolver overrides it whenever supplied (§65.1).
  const resolver =
    options.resolver ?? localDataRepoResolver({ ...options.localDataRepo, dataSchema });
  const guard = options.guard ?? defaultProvenanceGuard;
  const surface = mcpSurfaceFromSchema(dataSchema);
  const info: McpServerInfo = options.serverInfo ?? { name: SERVER_NAME, version: SERVER_VERSION };

  const server = new McpServer({ name: info.name, version: info.version });
  // Drive registration through the minimal documented-shape facade (see McpServerFacade above).
  const reg = server as unknown as McpServerFacade;

  // --- tools (read-first: list_/get_) ---------------------------------------------------------
  for (const tool of surface.tools) {
    const inputSchema =
      tool.kind === "list" ? listShape(dataSchema, tool.collection) : getShape();

    reg.registerTool(
      tool.name,
      {
        description: tool.description ?? `${tool.kind} ${tool.collection}`,
        inputSchema,
      },
      async (args: Record<string, unknown>): Promise<McpToolResult> => {
        try {
          // 1. sanitize inbound (never execute data-injected instructions — FR-014/§5)
          const sanitized = guard.sanitizeInbound(args ?? {}) as Record<string, unknown>;
          // 2. validate + normalize to the SAME intent a human request resolves to (FR-010, FR-013)
          const intent = await mapCallToIntent(tool.name, sanitized, surface);
          // 3. resolve the plan ONCE (cache HIT or Agent) — the surface never re-plans (§65.1)
          const plan = await resolver.resolve(intent);
          // 4. lower the shared plan to agent-json; guard rejects ungrounded output (FR-011, FR-014)
          return await projectToMcpResult(plan, { engine: options.engine, guard });
        } catch (err) {
          if (err instanceof McpCallError) {
            return mcpErrorResult(`${err.code}: ${err.message}`);
          }
          // Ungrounded/other failures surface as a clean MCP error, never a thrown crash.
          return mcpErrorResult(err instanceof Error ? err.message : String(err));
        }
      },
    );
  }

  // --- resources (one read resource per collection) -------------------------------------------
  for (const resource of surface.resources) {
    reg.registerResource(
      resource.name,
      resource.uri,
      { description: resource.description ?? `The ${resource.collection} collection.` },
      async (uri: URL) => {
        const intent: Intent = { collection: resource.collection };
        const plan = await resolver.resolve(intent);
        const result = await projectToMcpResult(plan, { engine: options.engine, guard }).catch(
          (err: unknown) => mcpErrorResult(err instanceof Error ? err.message : String(err)),
        );
        const text = result.content[0]?.text ?? "";
        return {
          contents: [{ uri: uri.href, mimeType: "application/json", text }],
        };
      },
    );
  }

  // --- prompts (from collection.guidance) -----------------------------------------------------
  for (const prompt of surface.prompts) {
    reg.registerPrompt(
      prompt.name,
      { description: `Authored content guidance for ${prompt.collection}.` },
      async () => ({
        messages: [
          {
            role: "user" as const,
            content: { type: "text" as const, text: prompt.from },
          },
        ],
      }),
    );
  }

  return server;
}
