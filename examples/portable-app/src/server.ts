import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { writeNodeResponse } from "@ever-zero/runtime/node";
import { application, reply } from "./app.js";

async function dispatch(input: IncomingMessage, origin: string, app: ReturnType<typeof application>, signal: AbortSignal) {
  const { method, url } = input;
  if (input.headersDistinct.host?.length !== 1 || input.headers.host !== new URL(origin).host ||
    !url || !url.startsWith("/") || url.startsWith("//") || url.includes("\\") ||
    url.includes("#") || new URL(url, origin).pathname !== url.split("?")[0]) {
    return reply(400, "Invalid request target");
  }
  if (!method || !["POST", "HEAD", "GET"].includes(method)) return reply(405, "Unsupported method");
  const headers = new Headers();
  for (const [name, values] of Object.entries(input.headersDistinct)) {
    for (const value of values ?? []) headers.append(name, value);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  if (method === "POST") {
    const limit = url === "/ask" && /^multipart\/form-data;/i.test(headers.get("content-type") ?? "") ? 98_304 : 32_768;
    for await (const chunk of input.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > limit) return reply(413, "Request too large", { connection: "close" });
      chunks.push(chunk);
    }
  }
  const body = method === "POST" ? Buffer.concat(chunks) : undefined;
  return app.handle(new Request(origin + url, { method, headers, body, signal }));
}

export async function listen(port = 0) {
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 10_000 });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing local address");
  const origin = "http://127.0.0.1:" + address.port;
  const app = application(origin);

  server.on("request", async (input, output) => {
    try {
      await writeNodeResponse(output, async signal => {
        const result = await dispatch(input, origin, app, signal);
        result.headers.append("content-security-policy",
          "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
        result.headers.set("x-content-type-options", "nosniff");
        result.headers.set("referrer-policy", "same-origin");
        return result;
      });
    } catch {
      if (output.headersSent || output.destroyed) return;
      output.writeHead(500, { "cache-control": "private, no-store" }).end("Guide unavailable");
    }
  });
  return {
    origin,
    async close() {
      server.close();
      await once(server, "close");
      await app.close();
    },
  };
}
