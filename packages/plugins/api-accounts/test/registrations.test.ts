import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { registrationRecords } from "./registration-records.js";
import { bindRegistration, type RegistrationOptions, type RegistrationRecords } from "../src/index.js";

const { saved, steps } = JSON.parse(readFileSync(
  new URL("../../../../docs/specs/065-api-connections/registrations-v1.json", import.meta.url), "utf8",
)) as { saved: Record<"application" | "tenant" | "principal" | "name" | "account" | "generation" |
  "consumer" | "source" | "subscription" | "topic" | "binding", string> & { expiresAt: number };
  steps: [string, string][] };

function fixture() {
  const { application, tenant, principal, account, generation, name, ...route } = saved;
  const owner = { mode: "caller" as const, subject: { application, tenant, principal }, account, generation, name };
  const { rows, records } = registrationRecords();
  const options: RegistrationOptions = { ...route, owner, records, now: () => 1, authorize: async () => true };
  const active = { subscription: saved.subscription, state: "active" as const };
  return { rows, options, active, registration: bindRegistration(options) };
}

it("follows the same recovery and revocation sequence as Rust", async () => {
  const { options, active, rows } = fixture();
  let first = "", version = "";
  for (const [step, expected] of steps) {
    const route = bindRegistration({
      ...options, now: () => step === "expire" ? saved.expiresAt : 100,
      authorize: async () => step !== "revoke",
      ...(step === "rebind" ? { binding: "new" } : {}),
      ...(step === "redirect" ? { consumer: "new" } : {}),
    });
    const result = await (step === "activate" ? route.activate(active) :
      step === "wrong" ? route.activate({ ...active, subscription: "other" }) :
      step === "pause" ? route.pause() : step === "stop" ? route.stop() :
      step === "stale" ? route.resume(first) : step === "resume" ? route.resume(version) : route.inspect());
    expect(result.state, step).toBe(expected);
    if (step === "pause" && result.version) {
      first ||= result.version;
      version = result.version;
    }
  }
  expect(first).not.toBe(version);
  expect([...rows.keys()]).toEqual([expect.stringMatching(/^registration\/[0-9a-f]{64}$/)]);
  expect([...rows.values()][0]?.value).toMatch(/^[0-9a-f]{64}:stopped$/);
});

it("fences an early stop and rejects an unconfirmed start", async () => {
  const { registration, active } = fixture();
  expect(await registration.activate({ ...active, state: "pending" })).toEqual({ state: "denied" });
  expect(await registration.stop()).toEqual({ state: "stopped" });
  expect(await registration.activate(active)).toEqual({ state: "stopped" });
});

it("does not grant authority across owners, failed stores or stale writes", async () => {
  const { options, registration, active } = fixture();
  expect(await registration.activate(active)).toEqual({ state: "active" });
  expect(await registration.active(options)).toBe(true);
  for (const owner of [
    { ...options.owner, generation: "two" },
    { ...options.owner, subject: { ...options.owner.subject, tenant: "other" } },
    { ...options.owner, mode: "application" as const, subject: { application: "desk", tenant: "north" } },
  ]) {
    expect(await registration.active({ ...options, owner })).toBe(false);
    expect(await bindRegistration({ ...options, owner }).stop()).toEqual({ state: "conflict" });
  }
  const fail = bindRegistration({ ...options, authorize: async () => { throw new Error("offline"); } });
  expect(await fail.active(options)).toBe(false);
  const cas = vi.fn<RegistrationRecords["cas"]>(async () => ({ ok: false as const }));
  const stale = bindRegistration({ ...options, records: { get: options.records.get, cas } });
  expect(await stale.pause()).toEqual({ state: "conflict" });
  expect(cas).toHaveBeenCalledOnce();
  const broken = bindRegistration({ ...options, records: {
    async get() { throw new Error("private diagnostic"); }, cas,
  } });
  expect(await broken.inspect()).toEqual({ state: "unavailable" });
  expect(await broken.active(options)).toBe(false);
});
