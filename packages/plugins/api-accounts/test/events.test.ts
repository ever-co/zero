/** 065 FR-006. A signed subscription with host-owned account and topic, backed by SQLite across restarts. */
import { registrationRecords } from "./registration-records.js";
import { bindRegistration } from "../src/index.js";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { SecretName } from "@ever-zero/core";
import { createMemoryActionLedger, createSqliteActionLedger } from "@ever-zero/runtime";
import { createSubscriptionReceiver, signedEvents, type ReceiverOptions } from "../src/index.js";

const key = randomUUID();
const instant = 1800000000;
const url = "https://desk.example.org/events";
const owner = {
  account: "team", generation: "one", mode: "caller" as const, name: "INBOX",
  subject: { application: "desk", tenant: "north", principal: "reader" },
};
const address = { source: "issue", subscription: "sub-1" };
const input = { ...address, delivery: "d1", kind: "event", event: "e1", topic: "updated", data: { principal: "guest" } };
function signed(event: unknown = input, stamp = instant, signing: string = key) {
  const body = typeof event === "string" ? event : JSON.stringify(event);
  const mac = createHmac("sha256", signing).update(stamp + "." + body).digest("hex");
  return new Request(url, { method: "POST", body, headers: {
    "content-type": "application/json", "x-timestamp": String(stamp), "x-signature": mac,
  } });
}
function fixture(extra: Partial<ReceiverOptions> = {}) {
  const accept = vi.fn<ReceiverOptions["accept"]>(async () => {});
  const active = vi.fn<ReceiverOptions["active"]>(async () => true);
  const verify = signedEvents({ secretName: "EVENTS" as SecretName, secrets: () => key, now: () => instant });
  const options = { ...address, url, owner, topic: "updated", accept, active, verify, ledger: createMemoryActionLedger(), ...extra };
  return { accept, active, options, deliver: createSubscriptionReceiver(options) };
}

it("resolves the destination from the saved account and deduplicates after a host restart", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-events-"));
  const filename = join(dir.path, "actions.db");
  const ledger = await createSqliteActionLedger({ filename });
  const { accept, deliver, options } = fixture({ ledger });
  try {
    expect((await deliver(signed())).status).toBe(204);
    const [subscription, id, body] = accept.mock.calls[0]!;
    expect(subscription.owner).toEqual(owner);
    expect(id).toMatch(/^[a-f0-9]{64}$/);
    expect(body).toMatchObject({ kind: "event", data: { principal: "guest" } });
  } finally { ledger.close(); }
  const next = await createSqliteActionLedger({ filename });
  try {
    const replay = createSubscriptionReceiver({ ...options, ledger: next });
    expect((await replay(signed())).status).toBe(204);
    expect((await replay(signed({ ...input, data: {} }))).status).toBe(409);
    const rebound = createSubscriptionReceiver({ ...options, ledger: next, owner: { ...owner, generation: "two" } });
    expect((await rebound(signed())).status).toBe(409);
    expect(accept).toHaveBeenCalledTimes(1);
  } finally { next.close(); }
  expect(readFileSync(filename, "utf8")).not.toMatch(/reader|guest|sub-1/);
});

it("refuses invalid signature, timestamp, shape, owner injection, other topic, oversized input and stale membership", async () => {
  const { deliver, active, accept } = fixture();
  for (const request of [
    signed(input, instant - 301), signed(input, instant + 301), signed(input, instant, randomUUID()),
    signed({ ...input, owner }), signed({ ...input, subscription: "sub-2" }),
    signed({ ...input, source: "other" }), signed({ ...input, topic: "different" }),
    signed({ ...input, data: [] }), signed("x".repeat(65_537)),
  ]) expect((await deliver(request)).status).toBeGreaterThanOrEqual(400);
  expect(active).not.toHaveBeenCalled();
  active.mockResolvedValue(false);
  expect((await deliver(signed())).status).toBe(410);
  expect(accept).not.toHaveBeenCalled();
});

it("rechecks active registration at dispatch and on replay", async () => {
  const { deliver, active, accept } = fixture();
  active.mockResolvedValueOnce(true).mockResolvedValue(false);
  expect((await deliver(signed())).status).toBe(503);
  expect(accept).not.toHaveBeenCalled();
  active.mockResolvedValue(true);
  const event = { ...input, delivery: "d2" };
  expect((await deliver(signed(event))).status).toBe(204);
  active.mockResolvedValue(false);
  expect((await deliver(signed(event))).status).toBe(410);
  expect(accept).toHaveBeenCalledTimes(1);
});

it("dispatches gaps and termination separately without accepting arbitrary diagnostics", async () => {
  const { deliver, accept } = fixture();
  for (const kind of ["gap", "terminated"]) {
    const event = { ...address, kind, delivery: kind };
    expect((await deliver(signed({ ...event, error: "private" }))).status).toBe(401);
    expect((await deliver(signed(event))).status).toBe(204);
    expect(accept.mock.calls.at(-1)![2]).toEqual({ kind });
  }
});

it("never acknowledges a queue failure or repeats an ambiguous acceptance", async () => {
  const { deliver, accept } = fixture();
  accept.mockRejectedValue(new Error("queue diagnostic"));
  for (let n = 0; n < 2; n++) {
    const response = await deliver(signed());
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
  }
  expect(accept).toHaveBeenCalledTimes(1);
});

it("checks local registration on signed deliveries and after recovery", async () => {
  const local = bindRegistration({
    ...address, topic: input.topic, owner, consumer: "inbox", binding: "one", expiresAt: 200,
    now: () => 100, authorize: async () => true, records: registrationRecords().records,
  });
  const { deliver, accept } = fixture({ active: local.active });
  expect((await deliver(signed())).status).toBe(410);
  await local.activate({ subscription: address.subscription, state: "active" });
  expect((await deliver(signed())).status).toBe(204);
  const gap = await local.pause();
  const next = { ...input, delivery: "d2" };
  expect((await deliver(signed(next))).status).toBe(410);
  await local.resume(gap.version!);
  expect((await deliver(signed(next))).status).toBe(204);
  await local.stop();
  expect((await deliver(signed(next))).status).toBe(410);
  expect(accept).toHaveBeenCalledTimes(2);
});
