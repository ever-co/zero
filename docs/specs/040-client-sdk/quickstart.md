# Quickstart — Ever Zero client SDK

**Feature**: `040-client-sdk` · **Plan**: ./plan.md

How a developer or an agent **consumes an Ever Zero deployment** from TypeScript: open a client
against a running deployment, fetch a stable URL as a chosen audience, stream a turn, and run a
durable session — all **creds-free** against a local `0 dev` deployment. Everything here maps to
an acceptance scenario in `./spec.md`. The SDK is transport-only: it addresses the deployment's
stable bi-modal surfaces and surfaces typed responses + provenance — it renders, grounds, and
generates nothing locally (the LOAD-BEARING INVARIANT, Principle 7/11).

---

## 0. Prerequisites

- Node ≥ 24.
- An Ever Zero data repo you can serve locally (`ever.yml` + content) — e.g. a code-free jobs site.
- **No credential required.** With no `AI_GATEWAY_API_KEY`, the deployment's offline provider
  answers deterministically, so the whole walkthrough runs with **no secret** (creds-free by
  design).

Serve a deployment locally in one terminal:

```bash
0 dev               # serve the data repo at http://localhost:3000 (creds-free; offline provider)
```

---

## 1. Open a client (creds-free default)

The creds-free default targets the local `0 dev` deployment — no token, no inline secret.

```ts
import { createEverClient } from "@ever-zero/client";

const ever = createEverClient({
  baseUrl: "http://localhost:3000",   // the running deployment (creds-free local default)
  defaultAudience: "json",            // typed structured projection by default
});
```

Against a deployed, protected instance the credential is referenced **by name** — never inlined
(Principle 9). Equivalently, declare it in `ever.yml`:

```yaml
# ever.yml — the client block is declarative; the credential is a NAME, never a value (Principle 9)
client:
  baseUrl: https://example.sites.example
  defaultAudience: json
  authTokenRef: EVER_API_TOKEN     # the NAME of an env credential; a literal token here is rejected
```

**Verify by-name secrets (FR-005, Principle 9).** A literal token in `authTokenRef` is rejected
by the config schema.

```ts
// contract: client-sdk.schema.json — authTokenRef is a NAME, not a value
expect(() => createEverClient({ baseUrl: "http://localhost:3000", authTokenRef: "sk-" + "x".repeat(40) }))
  .toThrow(/by name|secret/i);
```

---

## 2. Fetch one stable URL as different audiences — same URL, chosen projection (FR-002, FR-003)

The bi-modal contract: one stable, crawlable URL; the **deployment** renders the projection you
ask for (Principle 7/11).

```ts
const human = await ever.fetch({ path: "/careers" }, { audience: "html" });     // inert HTML
const agent = await ever.fetch({ path: "/careers" }, { audience: "markdown" }); // agent Markdown
const data  = await ever.fetch({ path: "/api/jobs", query: { team: "eng" } });  // typed JSON (default)

// Same address, three projections — the SDK changed the audience, never the URL.
expect(human.resource.path).toBe(agent.resource.path);
```

**Verify the structured response is Untrusted (FR-004, Principle 6).** The SDK marks; it never
auto-trusts/embeds.

```ts
// contract: client-sdk.ts — EverResponse.data is the branded core Output for audience 'json'
// data.data is Untrusted<...> — clear the policy gate before trusting/executing it.
expect(data.audience).toBe("json");
// (the html projection is inert text — NEVER embed it in an iframe, Principle 6)
```

**Verify provenance rides along (FR-009, Principle 5).**

```ts
expect(data.provenance).toMatchObject({ /* model?, dataVersion?, seed?, cacheHit?, sources? */ });
```

---

## 3. Stream a turn — incremental `Delta`s, parse-and-heal (FR-013)

`stream(...)` yields the **core `Delta`** union — the same shape the server side uses.

```ts
for await (const delta of ever.stream({ path: "/careers" }, { audience: "json", seed: 7 })) {
  if (delta.kind === "partial") applyPatch(delta.patch);     // parse-and-heal the partial
  if (delta.kind === "final")  gateThenRender(delta.output); // final.output is Untrusted (P6)
}
```

**Verify it streams (NFR-004).** The client forwards `Delta`s as they arrive — it does not
buffer the whole turn into one response.

---

## 4. A durable session — runtime-owned, referenced by id (FR-011, FR-012)

A session is durable and **runtime-owned**; the SDK holds only the `id` and does not orchestrate
the turn (Principle 12).

```ts
const session = await ever.session();           // open a durable session
const a = await session.send("show me remote roles");
const b = await session.send("only the senior ones");   // multi-turn — the runtime owns continuity

// resume later by id (the SDK kept no conversation buffer of its own):
const resumed = await ever.session({ resume: session.id });

await session.close();   // releases the local handle — does NOT delete the server's session state
```

**Verify resume-by-id (FR-011, Principle 12).** Re-opening with `{ resume: id }` continues the
same runtime-owned session; the client stored only the id.

---

## 5. Discover what the deployment projects (FR-003, FR-010)

Ask the deployment what it actually exposes, so you never request an absent surface (Principle 5
— never assume a capability that isn't there).

```ts
const info = await ever.info();
expect(info.audiences).toEqual(expect.arrayContaining(["html", "markdown", "json"]));
if (info.mcp) {
  const mcp = await ever.fetch({ path: "/mcp" }, { audience: "mcp" });   // MCP projection (009)
}
```

**Verify a missing audience fails typed, not fabricated (FR-010, Principle 5).**

```ts
// contract: client-sdk.ts — EverClientError
try {
  await ever.fetch({ path: "/careers" }, { audience: "mcp" });  // if the deployment lacks MCP
} catch (e) {
  expect((e as { code: string }).code).toBe("audience-unsupported");  // never a fake empty result
}
```

---

## 6. Swap the transport for a creds-free in-process test (FR-006, Principle 8)

The wire transport is a swappable seam — substitute an in-process transport to test consumer
code with **no network and no creds**, without changing call sites.

```ts
import { createEverClient, type ClientTransport } from "@ever-zero/client";

const inProcess: ClientTransport = {
  async request(req) {
    return { status: 200, headers: {}, body: fixtureFor(req.path, req.audience) };
  },
  async *open(req) {
    yield { kind: "final", value: fixtureFor(req.path, req.audience) };
  },
};

const ever = createEverClient({ baseUrl: "http://localhost", transport: inProcess });
const data = await ever.fetch({ path: "/careers" });   // same call site; no network, no creds
```

---

## Done — what you have proven

- A client opens against a running deployment **creds-free** (local `0 dev`), and a protected
  deployment's credential is referenced **by name**, never inlined (§1; FR-005, FR-008, P9).
- One **stable URL** yields HTML / Markdown / JSON / MCP — the SDK changes the **audience**,
  never the address (§2, §5; FR-002, FR-003, P7/P11).
- A structured response is branded **`Untrusted`** and carries **provenance** — the SDK marks,
  it never auto-trusts/embeds or fabricates (§2; FR-004, FR-009, P5/P6).
- Turns **stream** as the core `Delta` union for parse-and-heal (§3; FR-013).
- Sessions are **durable and runtime-owned**, referenced by id — the SDK does not orchestrate
  (§4; FR-011, FR-012, P12).
- The **transport is swappable** behind a token, so consumer code tests creds-free in-process
  (§6; FR-006, P8).

These collectively satisfy the spec's Review & Acceptance Checklist for `040-client-sdk`.
