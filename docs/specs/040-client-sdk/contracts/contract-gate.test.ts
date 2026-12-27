/**
 * U1 gate — contract verification + reconciliation gate for spec 040-client-sdk.
 *
 * Role: this is the UNIT-1 gate test. It does NOT implement the SDK (that is U2+, in
 *   `packages/client`). It pins the VENDORED-AND-AUTHORITATIVE contract surface so that every
 *   later unit can copy `client-sdk.ts` into the package verbatim and re-state it with real
 *   implementations. It also enforces the RECONCILIATION decision: the contract surface
 *   (`createEverClient` / `fetch` / `send` / `EverResponse` / `Provenance` / `ClientTransportRef`
 *   / `authTokenRef`) is the single source of truth and SUPERSEDES the older
 *   `createClient` / `turn()` / `TurnResult` / `StreamEvent` / `EverErrorKind` / `AuthDescriptor`
 *   vocabulary still present in spec.md / plan.md / tasks.md (FR-014; house rule "spec contracts
 *   are vendored and authoritative").
 *
 * Constitution: Principle 7 (one source, every audience), Principle 12 (one typed surface).
 * Creds-free / offline / deterministic — reads files only; no network, no model, no secret.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const specRoot = resolve(here, "..");
const read = (rel: string): string => readFileSync(resolve(specRoot, rel), "utf8");

const contractTs = read("contracts/client-sdk.ts");
const schemaText = read("contracts/client-sdk.schema.json");

/** The exact AUTHORITATIVE public surface the contract must declare (per the design decision set). */
const REQUIRED_TYPES = [
  "Audience",
  "ResourceRef",
  "EverClientConfig",
  "Provenance",
  "EverResponse",
  "TurnOptions",
  "EverSession",
  "EverClient",
  "DeploymentInfo",
  "ClientTransport",
  "TransportRequest",
  "TransportResponse",
  "TransportEvent",
  "EverClientError",
] as const;

/** The authoritative VALUE/factory exports of the contract. */
const REQUIRED_VALUES = ["createEverClient", "ClientTransportRef"] as const;

describe("U1: client-sdk.ts is the authoritative, intact contract surface", () => {
  it("declares every required type of the authoritative surface", () => {
    for (const name of REQUIRED_TYPES) {
      expect(
        new RegExp(`(export (?:interface|type) ${name}\\b)`).test(contractTs),
        `contract must export type \`${name}\``,
      ).toBe(true);
    }
  });

  it("declares the authoritative factory + transport token", () => {
    expect(/export declare function createEverClient\(/.test(contractTs)).toBe(true);
    expect(/export const ClientTransportRef\b/.test(contractTs)).toBe(true);
    // the transport seam is minted with the dotted-lowercase id convention.
    expect(contractTs).toContain('"ever.client.transport"');
  });

  it("imports the core wire types as TYPES ONLY (never redefines them)", () => {
    expect(
      /import type \{[^}]*\bOutput\b[^}]*\bDelta\b[^}]*\bUntrusted\b[^}]*\}\s*from\s*"@ever-zero\/core"/s.test(
        contractTs,
      ),
    ).toBe(true);
    // it must NOT re-declare the core-owned brands.
    expect(/export (interface|type) Output\b/.test(contractTs)).toBe(false);
    expect(/export (interface|type) Untrusted\b/.test(contractTs)).toBe(false);
  });

  it("the Audience union is exactly the four bi-modal surfaces", () => {
    for (const a of ['"html"', '"markdown"', '"json"', '"mcp"']) {
      expect(contractTs).toContain(a);
    }
  });

  it("carries the LOAD-BEARING INVARIANT and the 'spec copy is authoritative' note", () => {
    expect(contractTs).toContain("LOAD-BEARING INVARIANT");
    // U1 deliverable: the note that THIS docs/specs copy is the authoritative source.
    expect(
      /this (docs\/specs )?spec copy is authoritative/i.test(contractTs),
      "contract header must state that this spec copy is authoritative",
    ).toBe(true);
  });

  it("records the reconciliation: contract surface supersedes the older spec/plan/tasks vocabulary", () => {
    // The superseded names must be named explicitly so the decision is auditable in-file.
    expect(contractTs).toContain("createClient");
    expect(contractTs).toContain("turn()");
    expect(contractTs).toContain("TurnResult");
    expect(/supersede|superseded/i.test(contractTs)).toBe(true);
  });
});

describe("U1: client-sdk.schema.json is the authoritative, intact config schema", () => {
  const schema = JSON.parse(schemaText) as {
    $id?: string;
    required?: string[];
    additionalProperties?: boolean;
    properties?: Record<string, { pattern?: string; default?: unknown; $ref?: string }>;
    $defs?: { audience?: { enum?: string[] } };
  };

  it("is valid JSON with the pinned $id", () => {
    expect(schema.$id).toBe("https://zero.ever.co/schemas/040/client-sdk.schema.json");
  });

  it("requires baseUrl and forbids unknown keys", () => {
    expect(schema.required).toContain("baseUrl");
    expect(schema.additionalProperties).toBe(false);
  });

  it("authTokenRef is a NAME-only pattern (a literal secret value is rejected, P9)", () => {
    expect(schema.properties?.authTokenRef?.pattern).toBe("^[A-Za-z_][A-Za-z0-9_]*$");
  });

  it("defaultAudience defaults to 'json' and timeoutMs defaults to 30000", () => {
    expect(schema.properties?.defaultAudience?.default).toBe("json");
    expect(schema.properties?.timeoutMs?.default).toBe(30000);
  });

  it("the audience enum is exactly the four bi-modal surfaces", () => {
    expect(schema.$defs?.audience?.enum).toEqual(["html", "markdown", "json", "mcp"]);
  });
});
