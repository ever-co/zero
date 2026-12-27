/**
 * @ever-zero/deploy-node — the REAL creds-free LOCAL START seam (re-audit gap #6, §15.3 d, NFR-006).
 *
 * `ship()` used to return a constant URL without ever starting anything. This module is where the
 * baked Nitro `node-server` bundle is GENUINELY started: it spawns the produced
 * `<outputDir>/server/index.mjs` as a real long-running child process, waits until the process is
 * actually LISTENING, and returns the REAL URL it is serving on (the bound host:port — NFR-006).
 *
 * CREDS-FREE: spawning the already-built local bundle reaches NO production DB and NO network egress
 * beyond binding a local loopback port (FR-013, Principle 4). The genuinely-privileged remote launch
 * (operator deploy hook / process supervisor) stays env-gated in `target.ts#ship`.
 *
 * How the baked bundle starts (Nitro `node-server` runtime, `presets/node/runtime/node-server.mjs`):
 *   const port = destr(process.env.NITRO_PORT || process.env.PORT) || 3000;
 *   const host = process.env.NITRO_HOST || process.env.HOST;
 *   server.listen({ port, host }, () => console.log(`Listening on ${url}`));
 * so we hand it a real free `NITRO_PORT` + a loopback `NITRO_HOST`, then read the bound URL it logs.
 *
 * Trace: FR-006, NFR-006, §15.3 d, §N.2.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { createServer } from "node:net";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from "node:http";

import { NODE_REVALIDATE_ROUTE } from "./watch-edge.js";
import {
  createNodeRevalidateReceiver,
  type NodeRevalidateReceiver,
  type NodeRevalidateReceiverDeps,
} from "./revalidate-receiver.js";

/** A live, locally-started Nitro server: a REAL process actually serving the baked bundle. */
export interface LocalServerHandle {
  /** The REAL URL the process is listening on (e.g. `http://127.0.0.1:54123`) — NFR-006. */
  readonly url: string;
  /** The bound port the process is actually listening on. */
  readonly port: number;
  /** The loopback host the process bound to. */
  readonly host: string;
  /** The spawned child process id (the long-running server). */
  readonly pid: number | undefined;
  /** The underlying child process (for advanced supervision/tests). */
  readonly process: ChildProcess;
  /** Stop the server and resolve once the process has fully exited. Idempotent. */
  close(): Promise<void>;
}

/** Options for a real local start. All optional; defaults match a loopback dev start. */
export interface StartLocalServerOptions {
  /** Port to bind (default: a free ephemeral port chosen from the OS). `0` also means "pick free". */
  readonly port?: number;
  /** Host to bind (default `127.0.0.1` — loopback only, no external exposure). */
  readonly host?: string;
  /** How long to wait for the process to report it is listening before giving up (default 30s). */
  readonly readyTimeoutMs?: number;
  /** Extra env handed to the spawned process (merged over `process.env`). */
  readonly env?: NodeJS.ProcessEnv;
  /** The node executable to spawn (default `process.execPath`). */
  readonly nodeExecPath?: string;
}

/** Ask the OS for a currently-free TCP port on `host` by binding `:0` and reading it back. */
export async function findFreePort(host = "127.0.0.1"): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen({ port: 0, host }, () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else if (port > 0) resolve(port);
        // Defense-in-depth: inside a successful listen({port:0}) callback the OS has already assigned
        // an ephemeral port, so srv.address() is always an object with port > 0; this reject (and the
        // `: 0` fallback above) is unreachable with any real OS input and cannot be exercised
        // deterministically in a creds-free runtime.
        /* v8 ignore next */
        else reject(new Error("Could not determine a free port from the OS."));
      });
    });
  });
}

/** Parse the `Listening on <url>` line the Nitro node-server runtime prints once bound. */
export function parseListeningUrl(output: string): string | undefined {
  const m = output.match(/Listening on (https?:\/\/\S+)/);
  return m?.[1];
}

/**
 * Start the baked Nitro `node-server` bundle as a REAL local process and return a handle once it is
 * genuinely listening. Spawns `node <serverEntry>` with a real free `NITRO_PORT` + a loopback
 * `NITRO_HOST`, waits for the process's "Listening on …" line (the actual bound URL), and resolves
 * with that REAL url + port. Rejects (and tears the process down) if the process exits early or
 * never reports ready within `readyTimeoutMs`.
 *
 * @param serverEntry absolute path of the baked `<outputDir>/server/index.mjs` (a real Nitro build).
 */
export async function startLocalNitroServer(
  serverEntry: string,
  opts: StartLocalServerOptions = {},
): Promise<LocalServerHandle> {
  const host = opts.host ?? "127.0.0.1";
  const port = opts.port && opts.port > 0 ? opts.port : await findFreePort(host);
  const readyTimeoutMs = opts.readyTimeoutMs ?? 30_000;
  const nodeExecPath = opts.nodeExecPath ?? process.execPath;

  const child = spawn(nodeExecPath, [serverEntry], {
    env: {
      ...process.env,
      ...opts.env,
      // The Nitro node-server runtime reads these to choose where to bind (see module doc above).
      NITRO_PORT: String(port),
      NITRO_HOST: host,
      PORT: String(port),
      HOST: host,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let output = "";
  let settled = false;

  const close = (): Promise<void> =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve();
        return;
      }
      child.once("exit", () => resolve());
      // SIGTERM lets the Nitro graceful-shutdown handler run; the close still resolves on exit.
      child.kill("SIGTERM");
    });

  try {
    const url = await new Promise<string>((resolve, reject) => {
      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };

      const timer = setTimeout(() => {
        finish(() =>
          reject(
            new Error(
              `Local Nitro server did not report listening within ${readyTimeoutMs}ms.\n` +
                `Captured output:\n${output}`,
            ),
          ),
        );
      }, readyTimeoutMs);

      const onChunk = (chunk: Buffer | string): void => {
        output += chunk.toString();
        const parsed = parseListeningUrl(output);
        if (parsed) finish(() => resolve(parsed));
      };

      child.stdout?.on("data", onChunk);
      child.stderr?.on("data", onChunk);
      child.once("error", (err) => finish(() => reject(err)));
      child.once("exit", (code, signal) =>
        finish(() =>
          reject(
            new Error(
              `Local Nitro server process exited before listening ` +
                `(code=${String(code)}, signal=${String(signal)}).\nCaptured output:\n${output}`,
            ),
          ),
        ),
      );
    });

    return {
      url,
      port,
      host,
      pid: child.pid,
      process: child,
      close,
    };
  } catch (err) {
    // Tear the half-started process down so a failed start never leaks a child.
    await close();
    throw err;
  }
}

// ---------------------------------------------------------------------------
// The data-repo revalidation RECEIVER server (CR-4, OPT-IN) — §15.3 d, FR-011
// ---------------------------------------------------------------------------

/** A live revalidation-receiver HTTP server: a real `node:http` listener mounting the receiver. */
export interface RevalidateReceiverServerHandle {
  /** The REAL URL the receiver is listening on (e.g. `http://127.0.0.1:54123`). */
  readonly url: string;
  /** The full URL of the mounted revalidation route (`<url>/__ever/revalidate`). */
  readonly routeUrl: string;
  /** The bound port the receiver is actually listening on. */
  readonly port: number;
  /** The loopback host the receiver bound to. */
  readonly host: string;
  /** Stop the receiver and resolve once the listener has fully closed. Idempotent. */
  close(): Promise<void>;
}

/** Options for the opt-in revalidation receiver server. All optional; defaults match a loopback start. */
export interface StartRevalidateReceiverOptions extends NodeRevalidateReceiverDeps {
  /** Port to bind (default: a free ephemeral port). `0` also means "pick free". */
  readonly port?: number;
  /** Host to bind (default `127.0.0.1` — loopback only, no external exposure). */
  readonly host?: string;
  /** The mounted route path (default {@link NODE_REVALIDATE_ROUTE} — `/__ever/revalidate`). */
  readonly route?: string;
}

/**
 * Start an OPT-IN revalidation receiver as a real `node:http` server (CR-4, §15.3 d). The booted
 * standalone Node deploy (`startLocalNitroServer`) serves the app; THIS sidecar mounts the
 * framework-owned receiver so an inbound `POST /__ever/revalidate` (from ever's own watch transport)
 * actually reaches `edge.invalidateKeys` and purges the precise Redis/disk keys IN PLACE — closing the
 * "no HTTP endpoint calls invalidateKeys on a standalone VPS" hole. It is ADDITIVE and DEFAULT-OFF:
 * nothing starts it unless the operator opts in, so the E-F9 deploy lifecycle is byte-unchanged.
 *
 * CREDS-FREE: binding a loopback port reaches no production DB and no network egress; the bypass
 * token is resolved BY NAME through the injected secrets seam (Principle 9). A non-POST or a request
 * to any other path is a `404`; the mounted route returns the framework 401/400/200 contract.
 */
export async function startRevalidateReceiverServer(
  opts: StartRevalidateReceiverOptions,
): Promise<RevalidateReceiverServerHandle> {
  const host = opts.host ?? "127.0.0.1";
  const port = opts.port && opts.port > 0 ? opts.port : await findFreePort(host);
  const route = opts.route ?? NODE_REVALIDATE_ROUTE;
  const receiver: NodeRevalidateReceiver = createNodeRevalidateReceiver(opts);

  const server: HttpServer = createHttpServer((req, res) => {
    void handleReceiverRequest(req, res, route, receiver);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  const url = `http://${host}:${port}`;
  return {
    url,
    routeUrl: `${url}${route}`,
    port,
    host,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

/** Route + drive one inbound receiver request: only `POST <route>` is handled; everything else 404s. */
async function handleReceiverRequest(
  req: IncomingMessage,
  res: ServerResponse,
  route: string,
  receiver: NodeRevalidateReceiver,
): Promise<void> {
  try {
    const path = (req.url ?? "").split("?")[0];
    if (req.method !== "POST" || path !== route) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not-found" }));
      return;
    }
    const body = await readBody(req);
    const headers = req.headers as Record<string, string | string[] | undefined>;
    const result = await receiver.handle(headers, body);
    res.writeHead(result.status, { "content-type": "application/json" });
    res.end(JSON.stringify(result.body));
  } catch {
    // The receiver itself never throws for a bad token/body (those are 401/400); a thrown error here
    // is an unexpected transport fault. Fail closed with a 500 rather than leaking a stack trace.
    if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "internal" }));
  }
}

/** Read a request body into a single buffer (bounded by the inbound stream; no framework dep). */
function readBody(req: IncomingMessage): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
    req.on("error", reject);
  });
}
