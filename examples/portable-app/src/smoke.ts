import assert from "node:assert/strict";
import { request } from "node:http";
import { exportGuide } from "./app.js";
import { listen } from "./server.js";

const server = await listen();
const { origin } = server;
const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(origin + path, { headers, redirect: "manual" });
const post = (path: string, cookie: string, data: Record<string, string> | URLSearchParams, site = origin) =>
  fetch(origin + path, {
    method: "POST", headers: { origin: site, cookie }, body: new URLSearchParams(data), redirect: "manual",
  });
function privatePage(response: Response, expected: number) {
  assert.equal(response.status, expected);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
}
function readCookie(response: Response) {
  const value = response.headers.get("set-cookie") ?? "";
  assert.ok(value.includes("HttpOnly") && value.includes("SameSite=Strict"));
  return value.split(";")[0]!;
}
function field(html: string, name: string) {
  const value = html.match(new RegExp(`name="${name}" value="([^"]+)"`))?.[1];
  assert.ok(value, "Missing form field " + name);
  return value;
}
async function guest() {
  const login = await get("/start");
  privatePage(login, 200);
  const challenge = readCookie(login), proof = { csrf: field(await login.text(), "csrf") };
  privatePage(await post("/start", challenge, proof, "https://other.invalid"), 403);
  privatePage(await post("/start", challenge, { csrf: "invalid" }), 403);
  const authorized = await post("/start", challenge, proof);
  privatePage(authorized, 303);
  privatePage(await post("/start", challenge, proof), 403);
  const cookie = readCookie(authorized);
  assert.ok(cookie !== challenge);
  const response = await get("/app", { cookie });
  privatePage(response, 200);
  const page = await response.text();
  assert.ok(page.includes('action="/ask"') && page.includes('name="message"'));
  return { cookie, csrf: field(page, "csrf"), key: field(page, "key") };
}

try {
  const before = await exportGuide();
  assert.deepEqual(before.tier0Routes.map(r => r.route), ["/", "/walks/juniper", "/walks/willow"]);
  const home = await get("/");
  assert.equal(home.status, 200);
  assert.equal(home.headers.get("cache-control"), "no-cache");
  assert.equal(await home.text(), before.tier0Routes[0]!.html);
  assert.equal((await get("/walks/unknown")).status, 404);
  assert.equal((await get("/walks/%2F")).status, 400);
  const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
    request(origin, { headers: { Host: "other.invalid" } }, res => { res.resume(); resolve(res.statusCode); })
      .on("error", reject).end();
  });
  assert.equal(wrongHost, 400);
  for (const [media, format] of [["application/json", "json"], ["text/markdown", "markdown"]] as const) {
    const response = await get("/walks/willow", { accept: media });
    assert.equal(response.headers.get("content-type"), media + "; charset=utf-8");
    const key = before.routeAudiences["/walks/willow"]![format];
    assert.equal(await response.text(), before.surfaces[key]!.body);
  }
  privatePage(await get("/app", { "x-ever-role": "owner" }), 403);
  privatePage(await post("/ask", "", { message: "no", key: "missing", csrf: "no" }), 401);
  const [a, b] = await Promise.all([guest(), guest()]);
  const message = "Short walk? <script>red-note</script>";
  const first = { message, key: a.key, csrf: a.csrf };
  privatePage(await post("/ask", a.cookie, { ...first, message: "  " }), 422);
  privatePage(await post("/ask", a.cookie, { ...first, message: "a".repeat(8193) }), 422);
  privatePage(await post("/ask", a.cookie, first, "https://other.invalid"), 403);
  privatePage(await post("/ask", b.cookie, first), 403);
  privatePage(await post("/ask", a.cookie, { ...first, provider: "unknown" }), 400);
  const duplicate = new URLSearchParams(first);
  duplicate.append("message", "another");
  privatePage(await post("/ask", a.cookie, duplicate), 400);
  privatePage(await post("/ask", a.cookie, { ...first, message: "a".repeat(34_000) }), 413);

  const retries = await Promise.all([post("/ask", a.cookie, first), post("/ask", a.cookie, first)]);
  for (const result of retries) privatePage(result, 303);
  privatePage(await post("/ask", a.cookie, { ...first, message: "other" }), 409);
  privatePage(await post("/ask", b.cookie, { ...first, csrf: b.csrf, message: "Long walk? blue-note" }), 303);
  const [one, two] = await Promise.all([a, b].map(async actor => (await get("/app", { cookie: actor.cookie })).text()));
  assert.ok(one && two);
  assert.equal(one.split("red-note").length, 2);
  assert.ok(one.includes("&lt;script&gt;") && one.includes("Willow bend") && !one.includes("blue-note"));
  assert.ok(two.includes("blue-note") && two.includes("Juniper ridge") && !two.includes("red-note"));
  assert.ok(!one.includes("<script>") && !one.includes("receipt") && !one.includes("principalId"));
  const second = { message: "How high is Juniper ridge?", key: field(one, "key"), csrf: a.csrf };
  privatePage(await post("/ask", a.cookie, second), 303);
  const followup = await (await get("/app", { cookie: a.cookie })).text();
  assert.ok(followup.includes("red-note") && followup.includes("159 m") && !followup.includes("blue-note"));
  const json = await get("/app", { cookie: a.cookie, accept: "application/json" });
  privatePage(json, 200);
  const structured = await json.text();
  assert.ok(!structured.includes(a.csrf) && !structured.includes("red-note"));
  privatePage(await get("/", { cookie: a.cookie }), 200);
  assert.deepEqual(await exportGuide(), before);
  privatePage(await post("/logout", a.cookie, { csrf: b.csrf }), 403);
  privatePage(await post("/logout", a.cookie, { csrf: a.csrf }), 303);
  privatePage(await get("/app", { cookie: a.cookie }), 403);
  privatePage(await post("/ask", a.cookie, first), 401);
  privatePage(await get("/app", { cookie: b.cookie }), 200);
  console.log("Passed local HTTP checks for pages, export, guest admission, actions, replay, isolation and sign-out");
} finally {
  await server.close();
}
