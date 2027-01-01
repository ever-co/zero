/** 056 FR-001–004. Use the actual installed client against a deterministic wire transport. */
import { describe, expect, it } from "vitest";
import { pageLayoutSchema, SessionRecoveryRequiredError, unwrap, type RuntimeCtx } from "@ever-zero/core";
import type { ClientSession } from "eve/client";
import { adaptSession } from "../src/service/delivery.js";
import { createEveRuntime, loadEveClient } from "../src/index.js";
import type { EveClientOptions } from "../src/index.js";

const origin = "https://agent.example.org/proxy/eve/v1";
const plan = { type: "article", props: { title: "Test" } };

function scenario(outcome = "handled", value: unknown = { plan }, extra: unknown[] = []) {
  const calls: { path: string; body: Record<string, unknown>; start: string | null }[] = [];
  let ended = false;
  let index = 0;
  let stored = "";
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture");
    expect(url.pathname.startsWith("/proxy/eve/v1/")).toBe(true);
    const path = url.pathname.slice("/proxy/eve/v1/".length);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ path, body, start: url.searchParams.get("startIndex") });
    if (path === "health") return Response.json({ ok: true, status: "ready", workflowId: "w" });
    if (path === "session") return Response.json({ sessionId: "s1" });
    if (path === "session/s1/end") {
      ended = true;
      return Response.json({ ok: true, sessionId: "s1", deliveryId: "close" });
    }
    if (ended && outcome.startsWith("expire:") && path.endsWith("/stream")) {
      return Response.json({ code: outcome.slice(7), error: "Journal retired" }, { status: 410 });
    }
    if (!ended && outcome === "interactive" && path.endsWith("/stream")) {
      const commits = stored.trimEnd().split("\n").filter(Boolean);
      const start = Number(url.searchParams.get("startIndex") ?? 0);
      return new Response(commits.slice(start).map(line => line + "\n").join(""), { headers: {
        "content-type": "application/x-ndjson", "x-eve-session-id": "s1",
        "x-eve-stream-version": "27", "x-eve-stream-tail-index": String(commits.length - 1),
      } });
    }
    if (outcome === "replay" && stored && body.idempotencyKey === "first") {
      // The old admission is visible only to a reader starting before the original turn.
      if (url.searchParams.get("startIndex") !== "0") return Response.json({}, { status: 409 });
      return new Response(stored, { headers: {
        "content-type": "application/x-ndjson", "x-eve-session-id": "s1",
        "x-eve-delivery-id": "d1", "x-eve-stream-version": "27", "x-eve-stream-tail-index": "1",
      } });
    }
    const turnId = outcome === "interactive" ? "question-turn" : "t" + index;
    index++;
    const deliveryId = ended ? "close" : "d" + index;
    const scope = { turnId };
    const chat = outcome === "interactive" || outcome === "replay";
    const pause = chat && !body.answers;
    const interactionId = "review";
    const facts = [
      { type: "delivery.admitted", data: { deliveryId, source: { channel: "http" } } },
      ...(!ended && !body.answers ? [
        { type: "turn.started", data: { turnId, cause: { deliveryId }, follows: null } },
      ] : []),
      ...(ended ? [] : pause ? [
        { type: "delivery.consumed", data: { deliveryId, turnId, parts: [
          { kind: "text", text: "Read" },
          { kind: "file", filename: "review.txt", mediaType: "text/plain", size: 3, url: "https://internal", ref: "internal" },
        ] } },
        { type: "interaction.opened", scope, data: { interactionId, subject: { turnId },
          request: { kind: "question", prompt: "Approve?", allowFreeform: true } } },
        ...extra,
        { type: "turn.paused", data: { turnId, awaiting: [{ interactionId }] } },
      ] : [
        { type: "delivery.consumed", data: { deliveryId, turnId, parts: [] } },
        ...(chat ? [
          { type: "interaction.settled", scope, data: { interactionId, outcome: "accepted" } },
        ] : []),
        { type: "call.requested", scope, data: { callId: "c", owner: scope, capability: { kind: "tool", name: "lookup" } } },
        { type: "content.completed", scope, data: { kind: chat ? "text" : "result", partId: "p", phase: "reply", value: chat ? "Done" : value } },
        { type: "content.completed", scope: { turnId: "foreign" }, data: { kind: "result", partId: "other", phase: "reply", value: { plan: { type: "foreign", props: {} } } } },
        { type: "turn.settled", data: { turnId, outcome: "completed", reply: ["p"] } },
      ]),
      { type: "delivery.settled", data: ended ? { deliveryId, outcome: "applied" } : { deliveryId, turnId, outcome: pause ? "awaiting-input" : chat ? "handled" : outcome } },
    ];
    const line = JSON.stringify({ at: "2026-01-01T00:00:00Z", facts });
    if (chat && (body.message || body.answers)) stored += line + "\n";
    return new Response(line + "\n", { headers: {
      "content-type": "application/x-ndjson",
      "x-eve-session-id": "s1",
      "x-eve-delivery-id": deliveryId,
      "x-eve-stream-version": "27",
      "x-eve-stream-tail-index": String(Number(url.searchParams.get("startIndex") ?? 0) + (outcome === "interactive" ? 0 : 1)),
    } });
  };
  const ctx: RuntimeCtx = {
    options: { mode: "attach", makeClient: (opts: EveClientOptions) => loadEveClient({ ...opts, fetch: transport }) },
    secret: (key) => key === "EVE_BASE_URL" ? origin : "fixture",
  };
  return { calls, runtime: createEveRuntime(ctx), ctx, transport };
}

describe("installed service transport", () => {
  it("reconciles by id within a single scope and checks for revocation after I/O", async () => {
    const row = (value: string, scope?: object, kind = "report") =>
      ({ type: "data.emitted", scope, data: { kind, id: "index", value } });
    const turn = { turnId: "question-turn" };
    const { ctx, transport } = scenario("interactive", null, [
      row("old"), row("turn", turn), { type: "data.emitted", data: { kind: "report", value: null } },
      row("new"), row("other", undefined, "private"), row("child", { changeId: "change" }),
      row("task", { ...turn, taskId: "task" }),
    ]);
    const scope = { tenant: "t", principal: "owner", application: "site" };
    let caller = scope;
    let allowed = true, revoke = false;
    const runtime = createEveRuntime(ctx, {
      scope: () => caller, authorize: async () => "fixture",
      async fetch(input, init) {
        const response = await transport(input, init);
        if (revoke) allowed = false;
        return response;
      },
    });
    const handle = await runtime.boot(ctx);
    try {
      const session = await runtime.sessions.openSession(handle);
      await session.conversation!.send("Read");
      const policy = { kind: "report", authorize: () => allowed, validate: () => true };
      const feed = runtime.applicationData(session, policy);
      expect(() => runtime.applicationData({ ...session }, policy)).toThrow("Caller-bound");
      expect(await feed.items()).toEqual([{ value: null }, { id: "index", value: "new" }]);
      expect(await feed.latest()).toEqual({ id: "index", value: "new" });
      expect(await runtime.applicationData(session, { ...policy, ...turn }).latest("index"))
        .toEqual({ id: "index", value: "turn" });
      await expect(runtime.applicationData(session, { ...policy, turnId: "unknown" }).items())
        .rejects.toMatchObject({ code: "unavailable" });
      caller = { ...scope, principal: "stranger" };
      await expect(feed.items()).rejects.toMatchObject({ code: "unavailable" });
      caller = scope;
      revoke = true;
      await expect(feed.latest()).rejects.toMatchObject({ code: "unavailable" });
      expect(allowed).toBe(false);
    } finally { await runtime.teardown(handle); }
  });

  it("isolates boot credentials, rotates callers and denies access before network dispatch", async () => {
    const { ctx, transport } = scenario();
    const scope = { tenant: "t", principal: "owner", application: "site" };
    let caller = scope;
    let token: string | undefined = "first-user";
    let changeOwner = false;
    const userRequests: string[] = [];
    const grantedSessions: Array<string | undefined> = [];
    const runtime = createEveRuntime(ctx, {
      scope: () => caller,
      async authorize(subject, sessionId) {
        expect(subject).toEqual(scope);
        grantedSessions.push(sessionId);
        if (changeOwner) caller = { ...scope, principal: "different" };
        if (token === "throw") throw new Error("private diagnostic");
        return token;
      },
      async fetch(input, init) {
        const headers = new Headers(init?.headers);
        userRequests.push(headers.get("authorization")!);
        expect(init?.redirect).toBe("error");
        expect(init?.credentials).toBe("omit");
        headers.set("authorization", "Bearer fixture");
        return transport(input, { ...init, headers });
      },
    });
    const h = await runtime.boot(ctx);
    expect(grantedSessions).toEqual([]);
    const session = await runtime.sessions.openSession(h);
    expect(userRequests).toEqual(["Bearer first-user"]);
    expect(grantedSessions).toEqual([undefined]);
    token = "rotated";
    const bound = await runtime.sessions.resumeSession(h, session.id);
    expect(unwrap(await bound.facet.generate("Read")).plan).toEqual(plan);
    expect(new Set(userRequests.slice(1))).toEqual(new Set(["Bearer rotated"]));
    const beforeDenials = userRequests.length;
    expect(grantedSessions.at(-1)).toBe(session.id);

    for (const field of ["tenant", "application", "principal"]) {
      caller = { ...scope, [field]: "changed" };
      await expect(bound.conversation!.inspect!()).rejects.toThrow();
    }
    caller = scope;
    for (token of [undefined, "throw", "not a credential\n"]) {
      await expect(bound.conversation!.inspect!()).rejects.toThrow(/^(?!.*private diagnostic)/);
    }
    token = "late";
    changeOwner = true;
    await expect(bound.conversation!.inspect!()).rejects.toThrow();
    expect(userRequests).toHaveLength(beforeDenials);
    caller = scope;
    changeOwner = false;
    await runtime.sessions.closeSession(bound);
    expect(new Set(userRequests.slice(beforeDenials))).toEqual(new Set(["Bearer late"]));
    await runtime.teardown(h);
  });

  it("rejects a nonlocal cleartext origin before a credentialed probe", async () => {
    const { ctx, calls } = scenario();
    const invalid: RuntimeCtx = { ...ctx, secret: key => key === "EVE_BASE_URL" ? "http://agent.example.org/" : "fixture" };
    const runtime = createEveRuntime(invalid, {
      scope: () => ({ principal: "p", tenant: "t", application: "a" }), authorize: async () => "unused",
    });
    await expect(runtime.boot(invalid)).rejects.toThrow(/HTTPS/);
    expect(calls).toEqual([]);
  });

  it("binds two renders, attaches by ID, scopes results and closes once", async () => {
    const { runtime, ctx, calls } = scenario();
    const h = await runtime.boot(ctx);
    const opened = await runtime.sessions.openSession(h);
    expect(opened.id).toBe("s1");
    expect(unwrap(await opened.facet.generate("First")).plan).toEqual(plan);
    const deltas = await Array.fromAsync(opened.facet.stream("Second"));
    expect(deltas.map((d) => d.kind)).toEqual(["tool-call", "final"]);
    const resumed = await runtime.sessions.resumeSession(h, opened.id);
    expect(unwrap(await resumed.facet.generate("Third")).plan).toEqual(plan);
    expect(calls.filter((c) => c.path === "session")).toHaveLength(1);
    expect(calls.filter((c) => c.body.outputSchema)).toHaveLength(3);
    await runtime.sessions.closeSession(resumed);
    await runtime.sessions.closeSession(resumed);
    expect(calls.filter((c) => c.path.endsWith("/end"))).toHaveLength(1);
    await expect(resumed.facet.generate("Closed")).rejects.toThrow("no longer open");
    await runtime.teardown(h);
  });

  it("replays an earlier keyed admission without rewinding the live reader or posting twice", async () => {
    const { runtime, ctx, calls } = scenario("replay");
    const handle = await runtime.boot(ctx);
    try {
      const session = await runtime.sessions.openSession(handle);
      const controls = session.conversation!;
      const send = () => controls.send("Review this", { idempotencyKey: "first" });
      const first = await send();
      expect(first.status).toBe("awaiting-input");
      expect(await send()).toEqual(first);
      await controls.send("Next");
      const messages = calls.filter(c => c.body.message);
      expect(messages.map(c => c.start)).toEqual(["0", "0", "1"]);
      expect(messages.map(c => c.body.idempotencyKey)).toEqual(["first", "first", undefined]);
    } finally { await runtime.teardown(handle); }
  });

  it("sends inline files and inspects a paused turn without exposing file references", async () => {
    const { runtime, ctx, calls } = scenario("interactive");
    const h = await runtime.boot(ctx);
    const session = await runtime.sessions.openSession(h);
    const controls = session.conversation!;
    const file = { filename: "review.txt", mediaType: "text/plain", data: Buffer.from("doc") };
    await expect(controls.attachments!.send("Read", [{ ...file, filename: "../review" }])).rejects.toThrow();
    await expect(controls.attachments!.send("Read", [{ ...file, mediaType: "text/html" }])).rejects.toThrow();
    expect(calls.some(c => c.body.message)).toBe(false);
    const paused = await controls.attachments!.send("Read", [file]);
    expect(JSON.stringify(calls.find(c => c.body.message)?.body.message)).toContain("data:text/plain;base64,ZG9j");
    const view = await controls.inspect!();
    expect(view.turns).toMatchObject([{
      status: "awaiting-input", receipts: [paused.receipt], pending: ["review"], message: "Read",
      prompts: [{ id: "review", kind: "question", prompt: "Approve?", allowFreeform: true, options: [] }],
      files: [{ filename: "review.txt", mediaType: "text/plain", size: 3 }],
    }]);
    expect(JSON.stringify(view)).not.toContain("internal");
    const reopened = await runtime.sessions.resumeSession(h, session.id);
    const fresh = await reopened.conversation!.inspect!();
    const [question] = fresh.turns[0]!.prompts!;
    expect(question).toEqual(view.turns[0]!.prompts![0]);
    await reopened.conversation!.respond([{ interactionId: question!.id, text: "OK" }]);
    const settled = await controls.inspect!();
    expect(settled.turns).toMatchObject([{ status: "completed", pending: [], text: "Done" }]);
    expect(settled.turns[0]!.prompts).toBeUndefined();
    await runtime.teardown(h);
    await expect(controls.inspect!()).rejects.toThrow();
  });

  it("carries interactive receipts, answers a pause and preserves turn policy", async () => {
    const { runtime, ctx, calls } = scenario("interactive");
    const h = await runtime.boot(ctx);
    const session = await runtime.sessions.openSession(h);
    const controls = session.conversation!;
    let accepted = "";
    const paused = await controls.send("Review this", {
      policy: "queue", idempotencyKey: "once", onAccepted(id) { accepted = id; },
    });
    expect(accepted).toBe(paused.receipt);
    expect(paused.status).toBe("awaiting-input");
    expect(paused.interactions[0]).toMatchObject({ id: "review", request: { kind: "question" } });
    expect(calls.find(c => c.body.idempotencyKey)?.body).toMatchObject({ turnPolicy: "queue", idempotencyKey: "once" });
    await expect(controls.cancel(" ")).rejects.toThrow("turn ID");
    await expect(controls.respond([])).rejects.toThrow("answer");
    const answers = [{ interactionId: paused.interactions[0]!.id, text: "Approved" }];
    const before = calls.length;
    for (const invalid of [[...answers, ...answers], [{ ...answers[0]!, optionId: "approve" }],
      [{ interactionId: "review", text: " " }], [{ interactionId: "review", text: "x".repeat(8193) }]]) {
      await expect(controls.respond(invalid)).rejects.toThrow("answer");
    }
    expect(calls).toHaveLength(before);
    const resumed = await controls.respond(answers);
    expect(resumed.receipt).not.toBe(paused.receipt);
    expect(resumed).toMatchObject({ status: "completed", text: "Done" });
    expect(calls.find(c => c.body.answers)?.body.answers).toEqual(answers);
    const reattached = (await runtime.sessions.resumeSession(h, "s1")).conversation!;
    expect(await reattached.recover!(resumed.receipt)).toMatchObject({ status: "completed", text: "Done" });
    expect(await reattached.recover!(paused.receipt)).toBeUndefined();
    expect(await reattached.recover!("unknown")).toBeUndefined();
    expect(calls.filter(c => c.body.message || c.body.answers)).toHaveLength(2);
    await runtime.teardown(h);
    await expect(controls.send("Closed")).rejects.toThrow();
  });

  it.each(["session_expired", "other_failure"])("only accepts journal expiry after an admitted end (%s)", async code => {
    const { runtime, ctx } = scenario("expire:" + code);
    const h = await runtime.boot(ctx);
    const s = await runtime.sessions.openSession(h);
    const result = runtime.sessions.closeSession(s);
    if (code === "session_expired") await expect(result).resolves.toBeUndefined();
    else await expect(result).rejects.toMatchObject({ status: 410, code });
    await runtime.teardown(h);
  });

  it.each(["failed", "refused", "awaiting-input"])("rejects %s deliveries", async (outcome) => {
    const { runtime, ctx } = scenario(outcome);
    const h = await runtime.boot(ctx);
    const session = await runtime.sessions.resumeSession(h, "s1");
    await expect(session.facet.generate("Test")).rejects.toThrow("structured reply");
    await runtime.teardown(h);
  });

  it("rejects invalid nested nodes before projection", async () => {
    const { runtime, ctx } = scenario("handled", { plan: { ...plan, children: [{}] } });
    const h = await runtime.boot(ctx);
    const session = await runtime.sessions.resumeSession(h, "s1");
    await expect(session.facet.generate("Test")).rejects.toThrow("invalid structured plan");
    await runtime.teardown(h);
  });
});

it("advertises steering, preserves the default policy and rejects unknown intent before submission", async () => {
  const { runtime, ctx, calls } = scenario("interactive");
  const handle = await runtime.boot(ctx);
  try {
    const session = await runtime.sessions.openSession(handle);
    const controls = session.conversation!;
    expect(controls.behavior).toEqual({
      queue: "provider", steer: true, defaultPolicy: "steer", detach: true, interrupt: "turn", withdrawal: "turn",
    });
    expect(controls.withdraw).toBeUndefined();
    await expect(controls.send("reject", { policy: "replace" as "queue" })).rejects.toThrow("policy");
    expect(calls.some(c => c.body.message)).toBe(false);
    await controls.send("accepted");
    expect(calls.find(c => c.body.message)?.body.turnPolicy).toBe("steer");
  } finally { await runtime.teardown(handle); }
});

describe("sessions owned by an earlier release", () => {
  const refusal = (status = 409, code = "session_stranded") => Response.json({
    code, error: "private diagnostic", eveVersion: "private build",
  }, { status, headers: { "x-private": "sensitive" } });

  it("reports a refused operation once and still reads the original recorded history", async () => {
    const { transport } = scenario("interactive");
    let upgraded = false;
    const rejected: string[] = [];
    const client = await loadEveClient({
      baseUrl: origin, authHeaders: { authorization: "Bearer fixture" },
      async fetch(input, init) {
        const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
        if (!upgraded || path.endsWith("/stream")) return transport(input, init);
        rejected.push(path);
        return refusal();
      },
    });
    const first = await client.createSession();
    const paused = await first.controls!.send("Read");
    upgraded = true;
    const session = await client.createSession(first.id);
    const controls = session.controls!;
    const accepted: string[] = [];
    const attempts = [
      () => controls.send("Continue", { onAccepted: id => { accepted.push(id); } }),
      () => controls.respond([{ interactionId: "review", text: "OK" }]),
      () => controls.clear!(),
      async () => { for await (const _event of session.stream({ message: "Read" })) throw new Error("unexpected plan"); },
    ];
    for (const [index, run] of attempts.entries()) {
      const error = await run().then(() => undefined, cause => cause);
      expect(error).toBeInstanceOf(SessionRecoveryRequiredError);
      expect(error).toMatchObject({ code: "session-recovery-required", phase: "submission", retryable: false });
      expect(error.cause).toBeUndefined();
      expect(String(error) + JSON.stringify(error)).not.toMatch(/sensitive|private|s1|session_stranded/);
      expect(rejected).toHaveLength(index + 1);
    }
    expect(accepted).toEqual([]);
    const path = "/proxy/eve/v1/session/s1";
    expect(rejected).toEqual([path, path, path + "/clear", path]);
    const history = await controls.inspect!();
    expect(history.turns).toMatchObject([{ receipts: [paused.receipt], pending: ["review"] }]);
  });

  it("keeps the accepted receipt when a result cannot be followed and preserves host errors", async () => {
    const failed = () => Object.assign(new Error("provider text"), { status: 409, code: "session_stranded" });
    const session = adaptSession({
      id: "s1",
      async send() {
        return {
          deliveryId: "accepted",
          async result() { throw failed(); },
          async *stream() { throw failed(); },
        };
      },
      async snapshot() { throw failed(); },
    } as unknown as ClientSession, "tenant");
    const received: string[] = [];
    await expect(session.controls!.send("Read", {
      onAccepted: id => { received.push(id); },
    })).rejects.toMatchObject({ phase: "delivery", retryable: false });
    expect(received).toEqual(["accepted"]);
    await expect(session.stream({ message: "Read" })[Symbol.asyncIterator]().next())
      .rejects.toMatchObject({ phase: "delivery" });
    await expect(session.controls!.inspect!()).rejects.toMatchObject({ phase: "inspection" });
    const hostError = failed();
    await expect(session.controls!.send("Read", { onAccepted: () => { throw hostError; } })).rejects.toBe(hostError);
  });

  it.each([[409, "conflict"], [403, "session_stranded"]] as const)(
    "preserves other provider errors (%s %s)", async (status, code) => {
      const client = await loadEveClient({ baseUrl: origin, fetch: async () => refusal(status, code) });
      const session = await client.createSession("s1");
      await expect(session.controls!.send("Read")).rejects.toMatchObject({ status, code });
    },
  );
});

it.each(["handled", "interactive"])("settles an isolated layout session on %s", async outcome => {
  const layout = { sections: [{ id: "pickup", format: "steps" }] };
  const { runtime, ctx, calls } = scenario(outcome, layout);
  const handle = await runtime.boot(ctx);
  try {
    const schema = pageLayoutSchema(["pickup"]);
    const plan = runtime.pagePlanner();
    await expect(plan({ prompt: "Arrange", schema }, AbortSignal.abort())).rejects.toThrow("Page service unavailable");
    expect(calls.filter(c => c.path === "session")).toHaveLength(0);
    const result = plan({ prompt: "Arrange", schema });
    if (outcome === "handled") await expect(result).resolves.toEqual(layout);
    else await expect(result).rejects.toThrow("Page service unavailable");
    expect(calls.filter(c => c.path === "session")).toHaveLength(1);
    expect(calls.find(c => c.body.outputSchema)?.body.outputSchema).toEqual(schema);
    expect(calls.filter(c => c.path.endsWith("/end"))).toHaveLength(1);
  } finally {
    await runtime.teardown(handle);
  }
});
