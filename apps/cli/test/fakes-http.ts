/**
 * Shared loopback HTTP-server fakes for the `0` CLI LIVE legs (CLI fakes, F6).
 *
 * The LIVE legs of `0 pull` / `0 shadow` / `0 login` reach a hosted endpoint over `fetch`. These tiny
 * `node:http` loopback servers stand in for those endpoints with NO credential and NO network egress:
 * each binds an EPHEMERAL port on `127.0.0.1`, so the SAME production fetch path runs against a real
 * (local) HTTP origin. Each returns a handle with the bound `url` + a `close()` the test calls in
 * `afterEach`. Nothing here is creds-gated — these are the creds-free local loopbacks the task calls for.
 */

import * as http from "node:http";
import type { AddressInfo } from "node:net";

/** A running loopback server handle: its bound origin URL + a close(). */
export interface LoopbackServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

/** Read a request body to a string (best-effort; empty for GET). */
export function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
    req.on("error", () => resolve(data));
  });
}

/** Start a loopback HTTP server with the given request handler on an ephemeral 127.0.0.1 port. */
export async function startLoopback(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void>,
): Promise<LoopbackServer> {
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end("loopback handler error");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Send a JSON response with a status code. */
export function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(json);
}
