/** 058 FR-023. Opt-in Node transport for trusted application responses. */
import { once } from "node:events";
import type { OutgoingHttpHeaders, ServerResponse } from "node:http";

function headersFor(output: ServerResponse, response: Response): OutgoingHttpHeaders {
  const values: OutgoingHttpHeaders = Object.create(null);
  const connection = response.headers.get("connection")?.toLowerCase().split(",").map(s => s.trim()) ?? [];
  if (connection.includes("close")) output.shouldKeepAlive = false;
  const skip = new Set(["connection", "transfer-encoding", "keep-alive", "trailer", "upgrade",
    "proxy-connection", "te", "set-cookie", ...connection]);
  for (const [key, value] of response.headers) if (!skip.has(key)) values[key] = value;
  const cookies = response.headers.getSetCookie();
  if (cookies.length && !connection.includes("set-cookie")) values["set-cookie"] = cookies;
  if (response.status === 204 || response.status === 205) delete values["content-length"];
  return values;
}

/**
 * Send a Fetch response without buffering. Pass the supplied signal to Request
 * and any pending server work. Before headers the caller owns the error page.
 * After headers a failed source terminates the connection.
 */
export async function writeNodeResponse(
  output: ServerResponse,
  handle: (signal: AbortSignal) => Response | Promise<Response>,
): Promise<void> {
  const controller = new AbortController();
  const { signal } = controller;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const stop = () => {
    if (signal.aborted) return;
    controller.abort();
    void reader?.cancel().catch(() => {});
  };
  if (output.destroyed || output.writableEnded) return;
  // Node also emits close after a successful finish, before a promise
  // continuation necessarily gets to remove the listeners.
  const closed = () => { if (!output.writableFinished) stop(); };
  output.once("close", closed);
  output.once("error", stop);
  try {
    const response = await handle(signal);
    if (signal.aborted || output.req.method === "HEAD" ||
        response.status === 204 || response.status === 205 || response.status === 304) {
      void response.body?.cancel().catch(() => {});
      if (signal.aborted) return;
    } else {
      reader = response.body?.getReader();
    }
    output.writeHead(response.status, headersFor(output, response));
    if (reader) {
      output.flushHeaders();
      while (!signal.aborted) {
        const part = await reader.read();
        if (part.done || signal.aborted) break;
        if (!output.write(part.value)) await once(output, "drain", { signal });
      }
    }
    if (!signal.aborted) {
      const sent = once(output, "finish", { signal });
      output.end();
      await sent;
    }
  } catch (error) {
    if (signal.aborted) return;
    stop();
    if (output.headersSent) output.destroy();
    throw error;
  } finally {
    output.off("close", closed);
    output.off("error", stop);
    reader?.releaseLock();
  }
}
