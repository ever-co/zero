/**
 * @ever-zero/proto-graphql — the ProtocolContribution: `build(dataSchema)` returns a Fetch handler that
 * serves GraphQL at `/graphql` via graphql-yoga, wrapping the Pothos schema generated from the one
 * data definition (FR-007; design doc §74.1; impl ref 16 = graphql-yoga).
 *
 *     build(dataSchema) => createYoga({ schema: schemaToPothos(dataSchema) })  // a Fetch handler
 *
 * h3/Yoga/MCP are all Fetch-native (§36), so this handler slots into the same Nitro/h3 server the
 * other protocol surfaces mount on, and adding it leaves REST/MCP/llms.txt unchanged (FR-009).
 *
 * Shipping note: GraphQL is post-MVP (§36 Table 18 "later"); this is scaffolded so coexistence is
 * provable now (plan "GraphQL deferral discipline").
 */

import { createYoga } from "graphql-yoga";

import type { DataDefinition } from "./data-definition.js";
import { localDataRepoReader, type LocalDataRepoOptions } from "./local-data-repo.js";
import { schemaToPothos, type CollectionReader } from "./schema-to-pothos.js";

/** Capabilities a contribution declares so duplicate path/capability claims are surfaced (FR-017). */
export type Capability = "read" | "act";

/** Least-privilege resources a plugin declares; the kernel grants ONLY these (§9, FR-016). */
export interface ResourceNeeds {
  network?: string[];
  /** Referenced BY NAME, never inline (NFR-009). */
  secrets?: string[];
  fs?: string[];
}

/** Every protocol surface is a Fetch handler (§36). */
export type FetchHandler = (req: Request) => Response | Promise<Response>;

/**
 * The 009-feature's richer ProtocolContribution view (see
 * `docs/specs/009-interface-protocols/contracts/protocol-contribution.contract.ts`). The kernel's
 * `ProtocolPoint` accumulates the minimal `@ever-zero/plugin` shape `{ path, build }`; `index.ts`
 * adapts this richer record onto it at registration so the extra metadata (capabilities/needs)
 * is preserved for conflict surfacing without forking the kernel contract.
 */
export interface GraphQLContribution {
  /** Stable, addressable mount path (NFR-006). */
  readonly path: "/graphql";
  /** GraphQL is a READ surface in the MVP; act (mutations) gated on the auth decision (D11). */
  readonly capabilities: readonly Capability[];
  /** Declared least-privilege needs (FR-016, NFR-009). */
  readonly needs?: ResourceNeeds;
  /**
   * Build the Fetch handler FROM the one data definition (FR-002, §74.1).
   *
   * By default this grounds on the creds-free fs-backed {@link localDataRepoReader} — the SAME
   * reader REST/MCP/llms-txt default to — so the registered GraphQL surface serves REAL grounded
   * rows out of the box (degrading to no rows, fail-closed, when no data repo is present). The
   * optional {@link BuildOptions} is purely additive: a host (or the runtime) may inject its own
   * grounded `reader`, retune the default data-repo `root`, or pass Yoga overrides without changing
   * the single-argument call site.
   */
  build(dataSchema: DataDefinition, opts?: BuildOptions): FetchHandler;
}

/** Options the host passes when building the surface (the grounded reader the runtime supplies). */
export interface BuildOptions {
  /**
   * The grounded collection reader the resolvers read through. The runtime owns
   * resolution/grounding/cache (§42 p. 106); GraphQL only lowers the rows. Defaults to the creds-free
   * {@link localDataRepoReader}, which reads GROUNDED rows from the local data repo over `node:fs`
   * and serves them out of the box, degrading to NO rows (fail-closed) when no repo is present — so
   * the schema is still introspectable before the runtime wires real data.
   */
  reader?: CollectionReader;
  /**
   * Tunables for the creds-free DEFAULT reader (data-repo `root`/`cwd`). Ignored when an explicit
   * `reader` is supplied. When omitted the default reads from `./data` relative to `process.cwd()`.
   */
  localDataRepo?: LocalDataRepoOptions;
  /**
   * The stable, crawlable mount path Yoga serves GraphQL at. Defaults to `'/graphql'` (NFR-006).
   * Additive — unset keeps the canonical mount exactly as before.
   */
  graphqlEndpoint?: string;
  /**
   * Opt INTO the GraphiQL in-browser explorer (off by default — a machine surface emits data, not
   * client UI, Principle 6). Additive: unset keeps the landing/GraphiQL pages disabled.
   */
  graphiql?: boolean;
  /**
   * Extra `createYoga` configuration merged UNDER the hardened defaults (`schema`,
   * `graphqlEndpoint`, `landingPage`/`graphiql`). This is the escape hatch for CORS, health checks,
   * plugins, masked-error policy, etc. It can NEVER override the generated `schema` or the resolved
   * endpoint — those are spread last so the surface stays grounded and addressable.
   */
  yoga?: Record<string, unknown>;
}

/**
 * A fail-closed reader: returns no rows rather than inventing facts. Used until the runtime injects
 * the real grounded reader (FR-014, §5 — never present an ungrounded model claim as fact).
 */
export const emptyGroundedReader: CollectionReader = {
  read() {
    return [];
  },
};

/**
 * Build the GraphQL Fetch handler from the one data definition (the ProtocolContribution.build).
 *
 * It lowers `dataSchema.types` to a Pothos schema (`schemaToPothos`) and wraps it in `createYoga`,
 * mounted at `/graphql`. Yoga's instance is itself a Fetch handler `(Request) => Promise<Response>`.
 */
export function buildGraphQLSurface(
  dataSchema: DataDefinition,
  opts: BuildOptions = {},
): FetchHandler {
  // Default to the creds-free local-data-repo reader: it reads GROUNDED rows from `./data` over
  // `node:fs` and serves them out of the box, degrading to NO rows when no repo is present. The
  // runtime-injected grounded reader overrides it whenever supplied (§42 p. 106).
  const reader = opts.reader ?? localDataRepoReader(opts.localDataRepo);
  const schema = schemaToPothos(dataSchema, reader);
  const graphqlEndpoint = opts.graphqlEndpoint ?? "/graphql";
  const graphiql = opts.graphiql ?? false;

  // graphql-yoga: a Fetch-native server. `graphqlEndpoint` keeps the route stable/crawlable (NFR-006).
  // The instance type is inferred from `createYoga` (its generic arity is internal) — we only depend
  // on the documented `.fetch(Request): Promise<Response>` Fetch handler (§74.1).
  //
  // Host overrides (`opts.yoga`) are spread FIRST; the load-bearing fields (`schema`,
  // `graphqlEndpoint`, the disabled landing page, and the explicit `graphiql` choice) are spread
  // LAST so a host can add CORS/health/plugins but can never detach the surface from its generated
  // schema or its stable mount (Principle 6/11).
  const yoga = createYoga({
    ...(opts.yoga ?? {}),
    schema,
    graphqlEndpoint,
    // Landing page off by default: machine surfaces emit data, not client script (Principle 6).
    landingPage: false,
    graphiql,
  });

  // `yoga.fetch` is the Fetch handler h3 mounts (§74.1). Wrap so it can be passed as a bare fn.
  return (req: Request): Response | Promise<Response> => yoga.fetch(req);
}

/**
 * The GraphQL ProtocolContribution mounted at `/graphql`. READ-only in the MVP; mutations (`act`)
 * are deferred until the auth/authorization policy is ratified (D11).
 *
 * `build` defaults to the creds-free fs-grounded {@link localDataRepoReader} — the SAME reader the
 * sibling surfaces (REST/MCP/llms-txt) default to — so the registered GraphQL surface serves REAL
 * grounded rows from the local data repo out of the box (FR-014, §75.3), instead of the empty
 * placeholder that served NOTHING. It still degrades to no rows (fail-closed) when no repo is present,
 * so the schema stays introspectable before the runtime wires real data (FR-007, FR-009). The
 * runtime-injected grounded reader (or any host override) still wins whenever supplied via the
 * additive `opts` (`BuildOptions.reader`), so this is purely a better DEFAULT — no behavior is removed.
 */
export const graphqlContribution: GraphQLContribution = {
  path: "/graphql",
  capabilities: ["read"],
  // No external network/secrets: GraphQL reads through the runtime's already-resolved providers.
  needs: {},
  build(dataSchema: DataDefinition, opts?: BuildOptions): FetchHandler {
    // Forward to the shared builder, whose default reader is the fs-grounded `localDataRepoReader`
    // (same creds-free default the other protocol surfaces use). `opts` is additive: a host or the
    // runtime can inject its own grounded `reader`/`localDataRepo` root without changing the call.
    return buildGraphQLSurface(dataSchema, opts);
  },
};
