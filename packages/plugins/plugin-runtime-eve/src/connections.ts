/**
 * @ever-zero/plugin-runtime-eve · connections.ts — map Ever Zero MCP/OpenAPI facts to Eve connections (043).
 *
 * Role: map Ever Zero MCP/OpenAPI connection facts to Eve connections, bridging through `@ever-zero/proto-mcp`
 *   / `0 connect` or Eve's own connections. The sandbox host stays an `ever.yml` choice (Ever Zero `node:vm`
 *   default or an Eve backend) — the OSS default avoids any commercial sandbox (NFR-004).
 *
 * FR/CON: FR-011 (map connections), NFR-004 (OSS default; commercial opt-in only).
 *
 * THIS UNIT (U6 — channels/schedules/connections): `eveConnectionDescriptors` maps the declared
 *   MCP/OpenAPI connection facts to {@link EveConnectionDescriptor}s. MCP connections bridge through
 *   Ever Zero's MCP surface (`@ever-zero/proto-mcp` / `0 connect`) or Eve's own connections; OpenAPI specs map to
 *   Eve's OpenAPI connection. The executing SANDBOX stays an `ever.yml` choice (Ever Zero `node:vm` default
 *   or an Eve backend) — the OSS-default path needs NO commercial backend (NFR-004). An unknown kind
 *   fails LOUD (never faked). Pure over the resolved {@link EveConfig} (creds-free, deterministic).
 *
 * NOTE: this maps the DECLARED connection shapes only (presence/kind) — it never opens a connection,
 *   resolves a secret, or touches the network here; the actual wiring is materialized by 037 into
 *   `agent/connections/<n>.ts` (deterministic config wiring) and driven by the running Eve service.
 */

import type { EveConfig } from "./config.js";
import { EveConfigError } from "./config.js";

/** A mapped Eve connection descriptor (the narrow shape the materialization manifest consumes). */
export interface EveConnectionDescriptor {
  /** The connection name (e.g. an MCP server or OpenAPI spec id). */
  readonly name: string;
  /** The connection kind. */
  readonly kind: "mcp" | "openapi";
}

/** The recognized connection kinds (MCP client / OpenAPI spec). */
const CONNECTION_KINDS: ReadonlySet<EveConnectionDescriptor["kind"]> = new Set([
  "mcp",
  "openapi",
] as const);

/**
 * The Eve connection descriptors for the connections declared in config. No connections declared ⇒
 * an empty list (the OSS default needs no backend; NFR-004). An unknown kind fails LOUD via
 * {@link EveConfigError} (never faked). Returns a frozen array, deterministic for identical config.
 */
export function eveConnectionDescriptors(config: EveConfig): readonly EveConnectionDescriptor[] {
  // TODO(CL-2, docs/specs/043-plugin-runtime-eve/research.md "Sandbox default" / Decision 7):
  //   the sandbox host stays an `ever.yml` choice (`runtime.eve.sandbox`, default OSS `just-bash`;
  //   `vercel` is opt-in-within-opt-in). The OSS default path drives NO commercial sandbox/backend
  //   and no connection opens a network here (presence/kind only). Resolved into FR-010/NFR-004.
  const declared = config.connections ?? [];
  const descriptors = declared.map((c) => {
    if (!CONNECTION_KINDS.has(c.kind)) {
      throw new EveConfigError(
        `connection "${c.name}" has kind "${String(c.kind)}" which is not a valid Eve connection ` +
          `kind (expected mcp | openapi).`,
      );
    }
    return Object.freeze({ name: c.name, kind: c.kind } satisfies EveConnectionDescriptor);
  });
  return Object.freeze(descriptors);
}
