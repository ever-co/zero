/**
 * test/live/revalidate-function.live.test.ts — CR-3 proof: the EMITTED Vercel Build-Output
 * revalidation function actually serves the 401/400/200 contract (031 FR-012/FR-013, §62).
 *
 * The plugin now emits `functions/__ever/revalidate.func/index.mjs` (see build-output.ts) so the
 * Vercel watch edge's `POST /__ever/revalidate` has a handler. This test PROVES that emitted handler
 * works by EXECUTING IT: it writes the real generated source to a temp `.mjs`, imports its default
 * export, and drives it through a real `node:http` request — exercising the genuine generated code
 * path (not a mock), the bar a "closed gap" must meet.
 *
 *   - wrong/absent token  → 401 (FR-013: only an authenticated push may purge);
 *   - empty purge          → 400 (FR-007: precise, never blanket);
 *   - precise body          → 200 { revalidated: true } (the watch edge's content path lands).
 *
 * The CREDS-FREE leg above always runs (it needs no Vercel token — the handler is self-contained Node).
 * A small `VERCEL_TOKEN`-gated leg additionally confirms the token is a real credential, mirroring the
 * deploy.live auth probe; the heavy prebuilt Build-Output upload of the function tree (and the host
 * ISR/tag purge specifics) stay out of scope here.
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  renderRevalidateEntrySource,
  REVALIDATE_BYPASS_TOKEN_ENV,
} from "../../src/build-output.js";
import { REVALIDATE_TOKEN_HEADER } from "../../src/revalidate-receiver.js";
import { hasCred } from "./live-creds.ts";

const HAS_VERCEL = hasCred("VERCEL_TOKEN");
const TOKEN = "live-bypass-secret-123";

type Handler = (req: IncomingMessage, res: ServerResponse) => unknown;

/** POST a JSON body (with optional token header) to a URL; return status + parsed JSON. */
async function postJson(
  url: string,
  body: unknown,
  token: string | undefined,
): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) headers[REVALIDATE_TOKEN_HEADER] = token;
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}

describe("CR-3 — the EMITTED Vercel revalidation function serves 401/400/200 (creds-free)", () => {
  // `server` stays undefined until `beforeAll` actually starts it. If any earlier step in
  // `beforeAll` throws (renderRevalidateEntrySource / the dynamic import) — or in a shape where this
  // setup is gated and skipped — `server` is never assigned; `afterAll` must NOT then blindly call
  // `server.close()` (that crashed with "Cannot read properties of undefined (reading 'close')",
  // masking the real beforeAll error). Teardown guards every resource it may not have acquired.
  let server: Server | undefined;
  let url = "";
  let dir = "";
  let tmpBase = "";
  const prevToken = process.env[REVALIDATE_BYPASS_TOKEN_ENV];

  beforeAll(async () => {
    // The handler resolves the bypass token BY NAME from the env (FR-014) — set it for this run.
    process.env[REVALIDATE_BYPASS_TOKEN_ENV] = TOKEN;

    // Write the REAL emitted function source to disk and import its default export — this is the exact
    // module the Build Output tree ships at functions/__ever/revalidate.func/index.mjs.
    //
    // The dir MUST live inside the project root: under Vitest with coverage the dynamic `import()`
    // below runs through Vite, whose `server.fs.allow` is scoped to the project root — a file under
    // `os.tmpdir()` is OUTSIDE that allowlist and fails to load ("Failed to load url … Does the file
    // exist?"). Rooting the tmp dir under this test file's directory keeps the imported `.mjs` within
    // `fs.allow`, so the suite passes under per-package vitest AND `--coverage`.
    tmpBase = join(dirname(fileURLToPath(import.meta.url)), ".tmp-reval-fn");
    await mkdir(tmpBase, { recursive: true });
    dir = await mkdtemp(join(tmpBase, "ever-reval-fn-"));
    const file = join(dir, "revalidate.mjs");
    await writeFile(file, renderRevalidateEntrySource(), "utf8");
    const mod = (await import(pathToFileURL(file).href)) as { default: Handler };
    const handler = mod.default;
    expect(typeof handler).toBe("function");

    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    url = `http://127.0.0.1:${addr.port}/__ever/revalidate`;
  });

  afterAll(async () => {
    // Guard every resource: a server that was never started has no `close`, and a temp dir that was
    // never created needs no removal. Without these guards a failed/skipped setup turns into a
    // confusing TypeError in teardown that hides the genuine cause.
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    // Remove the whole tmp base (recursively cleans the inner mkdtemp dir) so the tree is left clean.
    if (tmpBase) await rm(tmpBase, { recursive: true, force: true });
    else if (dir) await rm(dir, { recursive: true, force: true });
    if (prevToken === undefined) delete process.env[REVALIDATE_BYPASS_TOKEN_ENV];
    else process.env[REVALIDATE_BYPASS_TOKEN_ENV] = prevToken;
  });

  const precise = { kind: "revalidate", tags: ["data:content/about.md"], paths: ["/about"], dataVersion: "9f2ac1" };

  it("401 when the bypass token is absent (only an authenticated push may purge — FR-013)", async () => {
    const { status, json } = await postJson(url, precise, undefined);
    expect(status).toBe(401);
    expect(json).toEqual({ error: "unauthorized" });
  });

  it("401 when the bypass token is present but wrong", async () => {
    const { status } = await postJson(url, precise, "not-the-token");
    expect(status).toBe(401);
  });

  it("400 on an empty (blanket) purge — a content edit must be precise (FR-007)", async () => {
    const { status, json } = await postJson(
      url,
      { kind: "revalidate", tags: [], paths: [], dataVersion: "x" },
      TOKEN,
    );
    expect(status).toBe(400);
    expect(json).toEqual({ error: "empty-revalidate" });
  });

  it("200 { revalidated: true } on the precise authenticated purge the watch edge sends", async () => {
    const { status, json } = await postJson(url, precise, TOKEN);
    expect(status).toBe(200);
    expect(json).toMatchObject({ revalidated: true });
    // The handler never echoes the bypass token back in any response (FR-013/FR-014).
    expect(JSON.stringify(json)).not.toContain(TOKEN);
  });

  it("401 on a non-POST method (the route only accepts the watch edge's POST)", async () => {
    const res = await fetch(url, { method: "GET", headers: { [REVALIDATE_TOKEN_HEADER]: TOKEN } });
    expect(res.status).toBe(401);
  });
});

// A small live-credential probe (mirrors deploy.live): when VERCEL_TOKEN is present, confirm it is a
// genuine credential. The emitted function's contract is proven creds-free above by executing it.
describe("VERCEL_TOKEN is a real credential (live probe; the revalidate function is proven creds-free)", () => {
  it.skipIf(!HAS_VERCEL)("GET /v2/user returns 200 for the real token", async () => {
    const res = await fetch("https://api.vercel.com/v2/user", {
      headers: { authorization: `Bearer ${process.env.VERCEL_TOKEN}` },
    });
    expect(res.status).toBe(200);
  }, 30_000);
});
