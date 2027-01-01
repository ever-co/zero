/**
 * 057 FR-003. Outbound Streamable HTTP client. A trusted host selects the connection,
 * authorizes each exact payload and supplies secrets by name. No ambient credentials.
 */
import { brandUntrusted, type Untrusted } from "@ever-zero/core";
import { integrationEndpoint } from "@ever-zero/catalog";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface ConnectionGrant {
  readonly integration: string;
  readonly shop?: string;
  readonly hosts: readonly string[];
  readonly tools: readonly string[];
  readonly credential?: {
    readonly name: string;
    readonly header?: "Authorization" | "X-API-Key" | "Context7-API-Key";
    readonly scheme?: "Bearer" | "Basic" | "raw";
    resolve(name: string): string | undefined | Promise<string | undefined>;
  };
  authorize(call: { integration: string; host: string; tool: string; input: Record<string, unknown> }): Promise<boolean>;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

/** One call per connection prevents credentials and session IDs crossing principals. */
export async function callIntegration(
  grant: ConnectionGrant,
  tool: string,
  input: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Untrusted<unknown>> {
  const { integration, credential, timeoutMs = 30_000 } = grant;
  const url = integrationEndpoint(integration, grant.shop);
  if (!grant.hosts.includes(url.hostname) || !grant.tools.includes(tool)) {
    throw new Error("Missing host or tool grant.");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
    throw new Error("Invalid connection deadline.");
  }
  signal?.throwIfAborted();
  const payload = JSON.parse(JSON.stringify(input));
  if (!payload || Array.isArray(payload) || typeof payload !== "object") throw new Error("Invalid tool arguments.");
  if (await grant.authorize({ integration, host: url.hostname, tool, input: structuredClone(payload) }) !== true) {
    throw new Error("Connection call denied.");
  }
  signal?.throwIfAborted();
  const headers: Record<string, string> = {};
  if (credential) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(credential.name)) throw new Error("Expected a credential name.");
    const value = await credential.resolve(credential.name);
    if (!value?.trim() || /[\r\n]/.test(value)) throw new Error("Connection credential is unavailable.");
    const header = credential.header ?? "Authorization";
    const scheme = credential.scheme ?? (header === "Authorization" ? "Bearer" : "raw");
    headers[header] = scheme === "raw" ? value : scheme + " " + value;
  }
  const deadline = AbortSignal.timeout(timeoutMs);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers, redirect: "error" },
    fetch: (resource, init) => {
      const target = new URL(resource instanceof Request ? resource.url : String(resource));
      if (target.origin !== url.origin) throw new Error("Connection origin changed.");
      return (grant.fetch ?? fetch)(resource, {
        ...init, redirect: "error",
        signal: init?.signal ? AbortSignal.any([stop, init.signal]) : stop,
      });
    },
  });
  const client = new Client({ name: "ever-zero", version: "1" });
  try {
    await client.connect(transport, { signal: stop, timeout: timeoutMs });
    const result = await client.callTool({ name: tool, arguments: payload }, undefined, {
      signal: stop, timeout: timeoutMs,
    });
    if (result.isError) throw new Error("Remote tool failed.");
    return brandUntrusted(result);
  } catch {
    stop.throwIfAborted();
    throw new Error("Connection request failed.");
  } finally {
    await client.close().catch(() => undefined);
  }
}
