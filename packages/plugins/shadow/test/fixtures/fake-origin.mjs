/**
 * @ever-zero/shadow · test/fixtures/fake-origin.mjs — T008.
 *
 * A throwaway origin standing in for "a closed PHP monolith you cannot see inside" (quickstart §0):
 * Ever Zero reads NONE of its source, only its traffic. Serves the four routes the suite exercises:
 *   GET  /products      -> product list (deterministic JSON body)
 *   GET  /product/:id   -> product detail
 *   GET  /search?q=...  -> noisy results (scores LOW on purpose — below the cut-over bar)
 *   POST /cart          -> the MUTATION (side-effecting; must NEVER be replayed — FR-013)
 *
 * Bodies are DETERMINISTIC (no clock, no randomness, no per-request entropy) so the byte-faithful
 * pass-through test (FR-002/AS-1) and the parity scorer (NFR-003) compare stable output. `/search`
 * is intentionally seeded so its body diverges from any plausible shadow render → low parity.
 *
 * Importable: `startFakeOrigin()` returns `{ url, port, server, close }` for in-process tests
 * (no port collisions — binds port 0). Also runnable standalone (`node fake-origin.mjs [port]`)
 * for the quickstart walkthrough, defaulting to :8787.
 */

import { createServer } from "node:http";

/** A small, fixed product catalog — the ground truth the shadow copy is scored against. */
const PRODUCTS = [
  { id: "1", name: "Aeron Chair", price: 1395, sku: "AER-001" },
  { id: "2", name: "Jarvis Desk", price: 599, sku: "JAR-002" },
  { id: "3", name: "Roam Lamp", price: 129, sku: "ROA-003" },
];

/** Deterministic JSON serialization (sorted, no whitespace drift) so bodies are byte-stable. */
function json(value) {
  return JSON.stringify(value);
}

/** Build the response body + content-type for a parsed request. Pure — no side effects, no clock. */
function route(method, pathname, query) {
  if (method === "GET" && pathname === "/products") {
    return { status: 200, type: "application/json", body: json({ products: PRODUCTS }) };
  }
  const detail = /^\/product\/([^/]+)$/.exec(pathname);
  if (method === "GET" && detail) {
    const id = decodeURIComponent(detail[1]);
    const product = PRODUCTS.find((p) => p.id === id);
    if (!product) return { status: 404, type: "application/json", body: json({ error: "not_found", id }) };
    return { status: 200, type: "application/json", body: json({ product }) };
  }
  if (method === "GET" && pathname === "/search") {
    const q = query.get("q") ?? "";
    // Intentionally noisy: echoes the query + a fixed-but-unhelpful result set so a learned shadow
    // render cannot easily match it → parity stays below the cut-over bar (quickstart §4).
    const results = PRODUCTS.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
    return {
      status: 200,
      type: "application/json",
      body: json({ query: q, noisy: true, count: results.length, results }),
    };
  }
  if (method === "POST" && pathname === "/cart") {
    // The MUTATION. Returns a deterministic ack; it must NEVER be replayed by the loop (FR-013).
    return { status: 201, type: "application/json", body: json({ added: true, cart: { items: 1 } }) };
  }
  return { status: 404, type: "application/json", body: json({ error: "no_route", method, pathname }) };
}

/**
 * Start the fake origin on an ephemeral port (0) unless an explicit port is given. Resolves once it
 * is listening. The returned `close()` resolves when the server has fully shut down (used by the
 * origin-down test, T023, to simulate an unreachable origin).
 */
export function startFakeOrigin(port = 0) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    // Drain any request body (the POST /cart payload) so the socket frees, then answer.
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const { status, type, body } = route(req.method ?? "GET", url.pathname, url.searchParams);
      res.writeHead(status, {
        "content-type": type,
        // A stable, declared length so the proxy can stream a byte-faithful copy.
        "content-length": Buffer.byteLength(body),
        // A marker header the proxy MUST pass through unchanged (byte-faithful headers, AS-1).
        "x-origin-fixture": "fake-origin",
      });
      res.end(body);
    });
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        server,
        port: boundPort,
        url: `http://127.0.0.1:${boundPort}`,
        close: () =>
          new Promise((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}

// Standalone mode for the quickstart (`node fake-origin.mjs 8787`).
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("fake-origin.mjs")) {
  const explicit = Number.parseInt(process.argv[2] ?? "8787", 10);
  startFakeOrigin(Number.isFinite(explicit) ? explicit : 8787).then(({ url }) => {
    // eslint-disable-next-line no-console
    console.log(`fake-origin listening on ${url}`);
  });
}
