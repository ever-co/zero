import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseActionForm, type DocumentArtifact } from "@ever-zero/runtime";
import { guide, publicPaths } from "./guide.js";
import { openNotebook, secret } from "./guest.js";
import { start, type Notebook } from "./view.js";

const css = readFileSync(new URL("./guide.css", import.meta.url), "utf8");

export async function exportGuide(): Promise<DocumentArtifact> {
  const artifact = await guide(() => undefined).exportStatic(publicPaths);
  return {
    ...artifact,
    surfaces: { ...artifact.surfaces, "/guide.css": { body: css, contentType: "text/css; charset=utf-8" } },
  };
}

export function reply(status: number, message: string, extra?: Record<string, string>): Response {
  return new Response(message, { status, headers: { "cache-control": "private, no-store", ...extra } });
}

function cookie(request: Request, name: string) {
  const values = request.headers.get("cookie")?.split(";").map(v => v.trim())
    .filter(v => v.startsWith(name + "=")) ?? [];
  return values.length === 1 ? values[0]!.slice(name.length + 1) : "";
}

export function application(origin: string): {
  handle(request: Request): Promise<Response>;
  close(): Promise<void>;
} {
  const active = new AsyncLocalStorage<Notebook>();
  const app = guide(() => active.getStore());
  const sessions = new Map<string, Awaited<ReturnType<typeof openNotebook>>>();
  const challenges = new Map<string, { csrf: string; expires: number }>();
  const name = "lake_" + randomUUID();
  const setCookie = (key: string, seconds: number) =>
    `${name}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${seconds}`;
  const redirect = (location: string, token?: string) =>
    reply(303, "", { location, ...(token !== undefined ? { "set-cookie": setCookie(token, token ? 900 : 0) } : {}) });

  async function revoke(id: string) {
    const visitor = sessions.get(id);
    sessions.delete(id);
    await visitor?.close();
  }

  async function handle(request: Request) {
    const { pathname: path, search } = new URL(request.url);
    const id = cookie(request, name);
    const visitor = sessions.get(id);
    if (visitor && visitor.expires <= Date.now()) {
      await revoke(id);
      return redirect("/start", "");
    }

    if (path === "/guide.css" && ["GET", "HEAD"].includes(request.method)) {
      return new Response(request.method === "HEAD" ? null : css, { headers: { "content-type": "text/css; charset=utf-8" } });
    }
    if (!["/start", "/ask", "/logout"].includes(path)) {
      if (path.startsWith("/walks/") && !publicPaths.includes(path) && app.resolve(path).status === 200) {
        return reply(404, "Walk not found");
      }
      return visitor && path === "/app" ? active.run(visitor, () => app.handle(request)) : app.handle(request);
    }
    if (search) return reply(400, "Invalid form URL");
    if (path === "/start" && request.method === "GET") {
      if (visitor) return redirect("/app");
      if (challenges.size >= 128) return reply(503, "Please try again later");
      const key = secret(), csrf = secret();
      challenges.set(key, { csrf, expires: Date.now() + 120_000 });
      return reply(200, start(csrf), { "set-cookie": setCookie(key, 120), "content-type": "text/html; charset=utf-8" });
    }
    if (request.method !== "POST") return reply(405, "Form submission required", { allow: path === "/start" ? "GET, POST" : "POST" });
    if (request.headers.get("origin") !== origin) return reply(403, "Invalid form origin");
    if (path === "/ask" && /^multipart\/form-data;/i.test(request.headers.get("content-type") ?? "")) {
      if (!visitor) return reply(401, "Please open a notebook");
      return afterQuestion(await visitor.send(request));
    }
    if (!/^application\/x-www-form-urlencoded(?:; *charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "") ||
      request.headers.has("content-encoding")) return reply(415, "Expected a form");
    const names = path === "/ask" ? ["message", "csrf", "key"] : ["csrf"];
    const fields = parseActionForm(new Uint8Array(await request.arrayBuffer()), names);
    if (!fields) return reply(400, "Unexpected form fields");
    const csrf = fields.csrf!;
    if (path === "/start") {
      const challenge = challenges.get(id);
      if (!challenge || challenge.expires <= Date.now() || challenge.csrf !== csrf) return reply(403, "Reopen the guest form");
      challenges.delete(id);
      if (sessions.size >= 64) return reply(503, "Please try again later");
      const key = secret();
      const session = await openNotebook(origin, request => {
        const actor = sessions.get(key);
        return cookie(request, name) === key && !!actor && actor.expires > Date.now();
      }, async () => { await app.invalidate({ cause: "data", routes: ["/app"] }); });
      sessions.set(key, session);
      return redirect("/app", key);
    }
    if (!visitor) return reply(401, "Please open a notebook");
    if (visitor.csrf !== csrf) return reply(403, "Reopen the notebook");
    if (path === "/logout") {
      await revoke(id);
      return redirect("/", "");
    }
    const key = fields.key!;
    if (!/^[\da-f-]{36}$/.test(key)) return reply(400, "Invalid retry key");
    const result = await visitor.send(new Request(origin + "/ask", {
      method: "POST",
      headers: {
        origin, "content-type": "application/json", cookie: request.headers.get("cookie")!,
        "x-csrf-token": csrf, "idempotency-key": key,
      },
      body: JSON.stringify({ message: fields.message }),
    }));
    return afterQuestion(result);
  }

  async function afterQuestion(result: Response) {
    await result.body?.cancel();
    if (!result.ok) {
      if (result.status === 409) return reply(409, "That form was already sent. Reopen the notebook to ask another question.");
      if (result.status === 422) return reply(422, "Enter a question of up to 8,192 bytes and use plain text notes up to 64 KiB total.");
      return reply(result.status, "The guide could not accept this question.");
    }
    return redirect("/app");
  }

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [id, entry] of challenges) if (entry.expires <= now) challenges.delete(id);
    for (const [id, entry] of sessions) if (entry.expires <= now) void revoke(id).catch(() => {});
  }, 30_000).unref();
  return {
    handle,
    async close() {
      clearInterval(cleanup);
      challenges.clear();
      await Promise.all([...sessions.keys()].map(revoke));
    },
  };
}
