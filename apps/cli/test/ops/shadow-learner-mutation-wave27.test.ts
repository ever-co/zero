/**
 * shadow learner (feature 014, FR-023/FR-024): traffic → learned-copy decisioning.
 * Closes a mutant that SURVIVED the existing F6 learner suite:
 *
 *  - S1: `learnFromTraffic` content-type DEFAULT. The existing suite only fetches origin routes that
 *        SET a `content-type` header, so the `?? "application/octet-stream"` fallback was untested. A
 *        mutant that changed the default (e.g. to `"text/plain"`) survived. A byte-faithful copy of a
 *        header-LESS origin response must default to `application/octet-stream`.
 *
 * Also asserts the learner MIRRORS the origin response STATUS verbatim (a non-200 origin response is
 * copied with its real status), the byte-faithful learned-copy invariant the proxy cut-over relies on.
 */

import { describe, it, expect, afterEach } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import { startLoopback, type LoopbackServer } from "../fakes-http.js";
import { learnFromTraffic } from "../../src/ops/shadow-learner.js";

const servers: LoopbackServer[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.close();
});
async function loopback(
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>,
): Promise<LoopbackServer> {
  const s = await startLoopback(handler);
  servers.push(s);
  return s;
}

describe("shadow learner content-type default + status mirroring", () => {
  it("defaults a header-LESS origin response to application/octet-stream (S1)", async () => {
    // The origin sends a 200 with a body but NO content-type header at all.
    const origin = await loopback((_req, res) => {
      res.writeHead(200); // intentionally no content-type
      res.end("raw-bytes-body");
    });

    const result = await learnFromTraffic({ origin: origin.url, routes: ["/raw"] });

    const copy = result.learned.find((l) => l.route === "/raw")!;
    expect(copy.body).toBe("raw-bytes-body"); // byte-faithful
    expect(copy.contentType).toBe("application/octet-stream"); // the exact default, not text/plain
  });

  it("mirrors the origin response STATUS verbatim (a non-200 read is copied with its real status)", async () => {
    const origin = await loopback((req, res) => {
      const p = new URL(req.url ?? "", "http://x").pathname;
      if (p === "/gone") {
        res.writeHead(410, { "content-type": "text/html" });
        res.end("<h1>Gone</h1>");
      } else {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("<h1>OK</h1>");
      }
    });

    const result = await learnFromTraffic({ origin: origin.url, routes: ["/ok", "/gone"] });

    expect(result.learned.find((l) => l.route === "/ok")!.status).toBe(200);
    expect(result.learned.find((l) => l.route === "/gone")!.status).toBe(410);
    // both are READ routes → both cut over (status is mirrored, not gated on 200 here).
    expect(result.cutover.sort()).toEqual(["/gone", "/ok"]);
  });
});
