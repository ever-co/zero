/**
 * @ever-zero/plugin-runtime-eve · test/config-parse-arms.test.ts — the `parseEveConfig` VALIDATION arms that
 * the happy-path config.test.ts (defaults + mode/sandbox/eveVersion/codegen) and channels.test.ts (which
 * builds an `EveConfig` object DIRECTLY via its own `configFor`, never through the parser) leave uncovered.
 *
 * Role under test (config.ts U2): `parseEveConfig` is the ONLY ingress that turns the untrusted, merged
 *   `runtime.eve` ever.yml block into a typed {@link EveConfig}. Its nested parsers —
 *   `parseChannels` / `parseSchedules` / `parseConnections` / `parseCodegen` / `optionalString` — own
 *   REAL input validation: each either FAILS LOUD with a typed, actionable {@link EveConfigError}
 *   (a malformed array, a non-object entry, a blank name/cron, an unknown channel/connection kind, a
 *   non-string scalar) or returns a FROZEN, normalized value. None of these arms is reached when a test
 *   constructs the resolved config object by hand, so this guard drives every one through the real parser.
 *
 * Each assertion pins an OBSERVABLE behavior difference (throw-vs-accept, or the exact normalized shape),
 * never an equivalent mutant. Creds-free + offline + deterministic (pure parsing; no eve, no network).
 *
 * FR/CON: FR-008/FR-016 (run-mode + declarative options), NFR-002 (secrets by NAME; never a value),
 *   Constitution P1 (codegen.outDir never under .ever/). Acceptance #5/#10.
 */

import { describe, expect, it } from "vitest";

import { parseEveConfig, EveConfigError } from "../src/config.js";

// ---------------------------------------------------------------------------
// channels: parseChannels — array shape + per-entry allow-list validation.
// ---------------------------------------------------------------------------

describe("parseEveConfig — channels allow-list validation (parseChannels)", () => {
  it("accepts a valid subset of Eve's supported inbound channel (frozen, normalized)", () => {
    const config = parseEveConfig({ channels: ["slack", "github", "http"] });
    expect(config.channels).toEqual(["slack", "github", "http"]);
    expect(Object.isFrozen(config.channels)).toBe(true);
  });

  it("accepts every one of Eve's eight channel names", () => {
    const all = ["http", "slack", "discord", "telegram", "twilio", "teams", "linear", "github"];
    const config = parseEveConfig({ channels: all });
    expect(config.channels).toEqual(all);
  });

  it("omits the key entirely when channels is absent (ALL eight enabled downstream — never []) ", () => {
    expect(parseEveConfig({}).channels).toBeUndefined();
  });

  it("FAILS LOUD when channels is not an array (a typed config error, not a silent coerce)", () => {
    expect(() => parseEveConfig({ channels: "slack" })).toThrow(EveConfigError);
    expect(() => parseEveConfig({ channels: "slack" })).toThrow(/channels must be an array/i);
  });

  it("FAILS LOUD on a channel absent from the supported transports (names the offending entry; never faked)", () => {
    expect(() => parseEveConfig({ channels: ["slack", "email"] })).toThrow(EveConfigError);
    expect(() => parseEveConfig({ channels: ["email"] })).toThrow(/email.*supported inbound channel/i);
  });

  it("FAILS LOUD on a non-string channel entry (the String(entry) diagnostic arm)", () => {
    expect(() => parseEveConfig({ channels: [42] })).toThrow(/42.*supported inbound channel/i);
  });
});

// ---------------------------------------------------------------------------
// schedules: parseSchedules — array shape + per-entry { name, cron } validation.
// ---------------------------------------------------------------------------

describe("parseEveConfig — schedules validation (parseSchedules)", () => {
  it("accepts a list of { name, cron } (each entry frozen; the list frozen)", () => {
    const config = parseEveConfig({
      schedules: [
        { name: "nightly", cron: "0 0 * * *" },
        { name: "hourly", cron: "0 * * * *" },
      ],
    });
    expect(config.schedules).toHaveLength(2);
    expect(config.schedules?.[0]).toEqual({ name: "nightly", cron: "0 0 * * *" });
    expect(Object.isFrozen(config.schedules)).toBe(true);
    expect(Object.isFrozen(config.schedules?.[0])).toBe(true);
  });

  it("FAILS LOUD when schedules is not an array", () => {
    expect(() => parseEveConfig({ schedules: { name: "x", cron: "* * * * *" } })).toThrow(
      /schedules must be an array/i,
    );
  });

  it("FAILS LOUD on a non-object schedule entry (indexed diagnostic)", () => {
    expect(() => parseEveConfig({ schedules: ["nightly"] })).toThrow(EveConfigError);
    expect(() => parseEveConfig({ schedules: [null] })).toThrow(/schedules\[0\] must be a \{ name, cron \}/i);
  });

  it("FAILS LOUD on a missing / blank schedule name", () => {
    expect(() => parseEveConfig({ schedules: [{ cron: "* * * * *" }] })).toThrow(
      /schedules\[0\]\.name must be a non-empty string/i,
    );
    expect(() => parseEveConfig({ schedules: [{ name: "   ", cron: "* * * * *" }] })).toThrow(
      /schedules\[0\]\.name/i,
    );
  });

  it("FAILS LOUD on a missing / blank cron expression (named at its index)", () => {
    expect(() => parseEveConfig({ schedules: [{ name: "nightly" }] })).toThrow(
      /schedules\[0\]\.cron must be a non-empty string/i,
    );
    expect(() =>
      parseEveConfig({ schedules: [{ name: "ok", cron: "0 0 * * *" }, { name: "bad", cron: "" }] }),
    ).toThrow(/schedules\[1\]\.cron/i);
  });
});

// ---------------------------------------------------------------------------
// connections: parseConnections — array shape + per-entry { name, kind } validation.
// ---------------------------------------------------------------------------

describe("parseEveConfig — connections validation (parseConnections)", () => {
  it("accepts MCP + OpenAPI connections (each entry + the list frozen)", () => {
    const config = parseEveConfig({
      connections: [
        { name: "github", kind: "mcp" },
        { name: "petstore", kind: "openapi" },
      ],
    });
    expect(config.connections).toHaveLength(2);
    expect(config.connections?.[0]).toEqual({ name: "github", kind: "mcp" });
    expect(Object.isFrozen(config.connections)).toBe(true);
    expect(Object.isFrozen(config.connections?.[1])).toBe(true);
  });

  it("FAILS LOUD when connections is not an array", () => {
    expect(() => parseEveConfig({ connections: "github" })).toThrow(/connections must be an array/i);
  });

  it("FAILS LOUD on a non-object connection entry (indexed diagnostic)", () => {
    expect(() => parseEveConfig({ connections: [123] })).toThrow(
      /connections\[0\] must be a \{ name, kind \}/i,
    );
  });

  it("FAILS LOUD on a missing / blank connection name", () => {
    expect(() => parseEveConfig({ connections: [{ kind: "mcp" }] })).toThrow(
      /connections\[0\]\.name must be a non-empty string/i,
    );
  });

  it("FAILS LOUD on an unknown connection kind (only mcp | openapi; never faked)", () => {
    expect(() => parseEveConfig({ connections: [{ name: "x", kind: "ftp" }] })).toThrow(
      /connections\[0\]\.kind "ftp" is not a valid connection kind/i,
    );
    // A non-string kind takes the same loud arm (String(kind) diagnostic).
    expect(() => parseEveConfig({ connections: [{ name: "x", kind: 7 }] })).toThrow(
      /connections\[0\]\.kind/i,
    );
  });
});

// ---------------------------------------------------------------------------
// codegen: parseCodegen — non-object + outDir-undefined (frozen {}) arms.
// ---------------------------------------------------------------------------

describe("parseEveConfig — codegen object validation (parseCodegen)", () => {
  it("FAILS LOUD when codegen is present but not an object", () => {
    expect(() => parseEveConfig({ codegen: "ever.output/eve" })).toThrow(
      /codegen must be an object/i,
    );
  });

  it("a codegen object with NO outDir resolves to a frozen empty object (outDir undefined)", () => {
    const config = parseEveConfig({ codegen: {} });
    expect(config.codegen).toEqual({});
    expect(config.codegen?.outDir).toBeUndefined();
    expect(Object.isFrozen(config.codegen)).toBe(true);
  });

  it("normalizes a Windows-style backslash outDir before the .ever/ guard (still rejected under .ever)", () => {
    // The guard normalizes \ -> / so a back-slashed .ever path is still caught (P1).
    expect(() => parseEveConfig({ codegen: { outDir: ".ever\\eve" } })).toThrow(/\.ever/);
  });
});

// ---------------------------------------------------------------------------
// optionalString: present-but-not-a-string arm (reached via baseUrlSecretName / eveVersion).
// ---------------------------------------------------------------------------

describe("parseEveConfig — optionalString non-string arm", () => {
  it("FAILS LOUD when baseUrlSecretName is present but not a string", () => {
    expect(() => parseEveConfig({ baseUrlSecretName: 1234 })).toThrow(EveConfigError);
    expect(() => parseEveConfig({ baseUrlSecretName: 1234 })).toThrow(
      /baseUrlSecretName must be a string when set/i,
    );
  });

  it("FAILS LOUD when eveVersion is present but not a string", () => {
    expect(() => parseEveConfig({ eveVersion: 11 })).toThrow(/eveVersion must be a string when set/i);
  });

  it("a non-NAME baseUrlSecretName value is rejected by assertNoInlineSecret (a value, not a NAME; P9)", () => {
    // A real string that is a VALUE (a URL) — passes optionalString, then fails the by-NAME guard.
    expect(() => parseEveConfig({ baseUrlSecretName: "https://eve.example.com" })).toThrow(
      /must be an ENV-VAR NAME/i,
    );
  });

  it("a valid custom baseUrlSecretName NAME is carried through unchanged", () => {
    expect(parseEveConfig({ baseUrlSecretName: "MY_EVE_URL" }).baseUrlSecretName).toBe("MY_EVE_URL");
  });
});

it("accepts explicitly configured service transports and rejects nested facts output", () => {
  const channels = ["a2a", "mcp", "linq", "photon-imessage", "recall", "chat-sdk-whatsapp"];
  expect(parseEveConfig({ channels }).channels).toEqual(channels);
  expect(() => parseEveConfig({ codegen: { outDir: "build/../.ever/code" } })).toThrow();
});
