/**
 * Contract invariants of the 055 durable-execution seam (contracts/durable-execution-seam.ts
 * I1..I9 where unit-testable; FR-001/FR-002/FR-003/FR-004/FR-006/FR-009; NFR-001/NFR-005/NFR-006).
 * @ever-zero/core · packages/core/test/durable-contract.test.ts
 *
 * Covers: a value structurally satisfies `DurableExecutionProvider` (T007); kinds honesty — an
 * unsupported kind is REPORTED, never silently no-oped (T010); the creds-free default + the
 * product-neutral opt-in rule (I2); the 035-orthogonality shape (T018 — a hosted session/schedule
 * rides ONLY as `kind:'task'` payload; no `sessions`/`schedules` facet on the seam); and the
 * PRODUCT-NAME-FREE guard — no vendor/backend name appears anywhere under src/durable/ (the
 * native-phrasing precedent; opt-in names live ONLY in their scoped integration packages, FR-008).
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  assertSupportedDurableKind,
  createInProcessDurableProvider,
  DEFAULT_DURABLE_RUNNER,
  DURABLE_EXECUTION_TOKEN_ID,
  DurableNotProvisionedError,
  durableRunnerStatusOf,
  IN_PROCESS_DURABLE_KINDS,
  isOptInDurableRunner,
  UnsupportedDurableJobKindError,
  type DurableExecutionProvider,
  type DurableJobHandle,
  type DurableJobSpec,
} from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DURABLE_SRC = join(HERE, "..", "src", "durable");

/** A minimal FAKE provider proving the contract is satisfiable without any backend (T007). */
function makeFakeProvider(kinds: readonly string[] = ["console", "rebake", "task"]): DurableExecutionProvider {
  const handle = (id: string, state: "starting" | "running" | "ended"): DurableJobHandle => ({
    id,
    runner: "fake-backend",
    ready: state === "running",
    state,
  });
  return {
    runner: "fake-backend",
    kinds,
    async start(spec: DurableJobSpec) {
      assertSupportedDurableKind({ runner: "fake-backend", kinds }, spec.kind);
      return handle(`${spec.ref}-1`, "starting");
    },
    async status(id: string) {
      return handle(id, "running");
    },
    async attach(id: string) {
      return {
        id,
        bidirectional: true as const,
        send() {},
        onMessage: () => () => {},
        onClose: () => () => {},
      };
    },
    async end() {},
  };
}

describe("DurableExecutionProvider — the structural contract (FR-001/FR-003, I1)", () => {
  it("a plain value satisfies runner/kinds/start/status/attach/end with no vendor type", async () => {
    const provider = makeFakeProvider();
    expect(provider.runner).toBe("fake-backend");
    expect(provider.kinds).toContain("console");
    const started = await provider.start({ kind: "task", ref: "proj" });
    expect(started.state).toBe("starting");
    expect(started.ready).toBe(false);
    const status = await provider.status(started.id);
    expect(status.state).toBe("running");
    expect(status.ready).toBe(true); // `ready` gates attach (FR-005)
    const channel = await provider.attach(started.id);
    expect(channel.bidirectional).toBe(true);
    expect(channel.publishUrl).toBeUndefined();
    await provider.end(started.id, "closed");
  });

  it("the generalized kind union accepts console/rebake/task AND a custom kind (FR-002)", async () => {
    const provider = makeFakeProvider(["console", "rebake", "task", "custom-sync"]);
    for (const kind of ["console", "rebake", "task", "custom-sync"]) {
      const h = await provider.start({ kind, ref: "p" });
      expect(h.id).toBeTruthy();
    }
  });

  it("the handle is content-free bookkeeping — only id/runner/ready/state(/endedReason) (I5)", async () => {
    const h = await makeFakeProvider().start({ kind: "task", ref: "p" });
    expect(Object.keys(h).sort()).toEqual(["id", "ready", "runner", "state"]);
  });
});

describe("kinds honesty — unsupported kinds are REPORTED, never faked (FR-002, T010)", () => {
  it("a console-only provider rejects a rebake start with the typed error", async () => {
    const consoleOnly = makeFakeProvider(["console"]);
    await expect(consoleOnly.start({ kind: "rebake", ref: "p" })).rejects.toBeInstanceOf(
      UnsupportedDurableJobKindError,
    );
    await expect(consoleOnly.start({ kind: "rebake", ref: "p" })).rejects.toMatchObject({
      reason: "unsupported-kind",
      kind: "rebake",
      runner: "fake-backend",
    });
  });

  it("assertSupportedDurableKind names the runner, the kind, and the advertised kinds", () => {
    expect(() =>
      assertSupportedDurableKind({ runner: "fake-backend", kinds: ["console"] }, "task"),
    ).toThrowError(/fake-backend.*task.*console/s);
  });
});

describe("the creds-free default + the product-neutral opt-in rule (FR-006, NFR-005, I2)", () => {
  it("DEFAULT_DURABLE_RUNNER is `process` and is NEVER opt-in", () => {
    expect(DEFAULT_DURABLE_RUNNER).toBe("process");
    expect(isOptInDurableRunner(DEFAULT_DURABLE_RUNNER)).toBe(false);
  });

  it("EVERY other token is opt-in — structurally, with no product token enumerated in core", () => {
    for (const token of ["some-orchestrator", "another-backend", "hosted-x"]) {
      expect(isOptInDurableRunner(token)).toBe(true);
    }
  });

  it("the token id constant mirrors the minted ref id", () => {
    expect(DURABLE_EXECUTION_TOKEN_ID).toBe("ever.durable-execution");
  });

  it("the in-process floor advertises ALL kinds and runs with zero configuration", async () => {
    const floor = createInProcessDurableProvider();
    expect(floor.runner).toBe("process");
    expect([...floor.kinds]).toEqual([...IN_PROCESS_DURABLE_KINDS]);
    const h = await floor.start({ kind: "rebake", ref: "p" });
    expect(h.runner).toBe("process");
  });
});

describe("the value-free runner status (FR-013, NFR-006)", () => {
  it("carries token + kinds + creds-free flag; the local default labels itself in-process", () => {
    const status = durableRunnerStatusOf(createInProcessDurableProvider());
    expect(status).toEqual({
      runner: "process",
      credsFree: true,
      kinds: [...IN_PROCESS_DURABLE_KINDS],
      endpointLabel: "in-process",
    });
  });

  it("an opt-in provider reports credsFree false and only a NON-SECRET endpoint label", () => {
    const status = durableRunnerStatusOf(makeFakeProvider(), "backend.example.com");
    expect(status.credsFree).toBe(false);
    expect(status.endpointLabel).toBe("backend.example.com");
    // No credential-shaped field exists on the model at all (NFR-006).
    expect(Object.keys(status).sort()).toEqual(["credsFree", "endpointLabel", "kinds", "runner"]);
  });
});

describe("typed not-provisioned (NFR-006 — blank credential ⇒ ABSENT, distinct from boot errors)", () => {
  it("DurableNotProvisionedError names the runner and carries the stable reason tag", () => {
    const err = new DurableNotProvisionedError("fake-backend", "the FAKE_TOKEN secret is absent");
    expect(err.reason).toBe("not-provisioned");
    expect(err.runner).toBe("fake-backend");
    expect(err.message).toMatch(/fake-backend.*FAKE_TOKEN/s);
  });
});

describe("035 orthogonality — no facet duplication (FR-009, I8, T018)", () => {
  it("the seam exposes NO sessions/schedules facet; a hosted session rides as kind:'task' payload", async () => {
    const provider = makeFakeProvider();
    expect((provider as Record<string, unknown>)["sessions"]).toBeUndefined();
    expect((provider as Record<string, unknown>)["schedules"]).toBeUndefined();
    // The 035 composition shape: the session/schedule REF rides the content-free payload of a task.
    const spec: DurableJobSpec = {
      kind: "task",
      ref: "proj",
      payload: { sessionRef: "session-abc123" },
    };
    const h = await provider.start(spec);
    expect(h.id).toBeTruthy();
  });

  it("src/durable never declares a sessions/schedules facet of its own", () => {
    for (const file of readdirSync(DURABLE_SRC)) {
      const source = readFileSync(join(DURABLE_SRC, file), "utf8");
      expect(source, `${file} must not re-declare 035 facets`).not.toMatch(
        /\b(sessions|schedules)\s*[:(]/,
      );
    }
  });
});

describe("the product-name-free core seam (FR-008, NFR-001 — the native-phrasing guard)", () => {
  // Opt-in backend/product names may appear ONLY in their scoped integration packages
  // (packages/plugins/runner-*); the core seam stays vendor-neutral. Checked case-insensitively
  // over every src/durable/ file. (The names below are the guard's DENY list — listing them in a
  // TEST is the precedent the repo's other no-vendor-leak guards follow.)
  const FORBIDDEN = [/rivet/i, /temporal/i, /trigger\s*\.?\s*dev/i, /triggerdev/i, /iframe/i, /relayUrl/];

  it("no vendor/backend name (and no iframe, no relayUrl field) under src/durable/", () => {
    const files = readdirSync(DURABLE_SRC).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const file of files) {
      const source = readFileSync(join(DURABLE_SRC, file), "utf8");
      for (const pattern of FORBIDDEN) {
        expect(source, `${file} must not match ${pattern}`).not.toMatch(pattern);
      }
    }
  });

  it("the seam exposes no trust-marking API — nothing named trust/markTrusted (I7)", () => {
    for (const file of readdirSync(DURABLE_SRC).filter((f) => f.endsWith(".ts"))) {
      const source = readFileSync(join(DURABLE_SRC, file), "utf8");
      expect(source, `${file} must not mark output trusted`).not.toMatch(/markTrusted|asTrusted\(/);
    }
  });
});
