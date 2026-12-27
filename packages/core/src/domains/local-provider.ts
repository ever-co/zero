/**
 * @ever-zero/core — the creds-free LOCAL `DomainsProvider` (052-domains, FR-018 — the OSS default).
 *
 * An in-memory (optionally local-file-persisted) `Domain` store over the injectable
 * {@link DnsResolver} — the reference implementation `@ever-zero/plugin-ui` binds as
 * `provides[DomainsProviderRef]` and the `0 domains` verbs fall back to, so a single project can
 * `add` → `verify` → `attach` with ZERO cloud credentials (OSS-only defaults). Honesty is intact:
 * `verify` stays gated on a REAL resolver match ({@link checkChallenge}) — creds-free is NOT
 * fabricated (FR-006, NFR-002, Constitution Principle 5) — and a resolver FAULT propagates
 * untouched (FR-014). Persistence (when a `file` is given) is a plain JSON metadata file
 * (`.ever/domains.json` by convention) — domain names + statuses + challenges are metadata, never
 * content and never a credential (Principle 1/9; the challenge token is a public proof artifact).
 *
 * The optional {@link DomainAttachmentMirror} seam is how a host (the dashboard's workspace
 * registry writer) lands the verified NAME in each project's `deploy.domains` as a reviewable Git
 * diff (FR-008, NFR-007) — the provider itself stays registry-agnostic.
 */

import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { Domain, DomainAddOptions, DomainVerificationChallenge } from "./domain.js";
import type {
  DomainAttachmentMirror,
  DomainsProvider,
  DomainsProviderOptions,
} from "./domains-provider.js";
import type { DnsResolver } from "./dns-resolver.js";
import { nodeDnsResolver } from "./dns-resolver.js";
import { DomainOperationError } from "./errors.js";
import { normalizeDomainName } from "./normalize.js";
import { checkChallenge } from "./verify.js";

/** Options for the local creds-free provider (additive over the contract's options). */
export interface LocalDomainsProviderOptions extends DomainsProviderOptions {
  /**
   * Optional JSON persistence path (e.g. `<cwd>/.ever/domains.json`). Present ⇒ the pool survives
   * process restarts so the one-shot `0 domains add` → `verify` → `attach` CLI flow works across
   * invocations. Absent ⇒ pure in-memory (the dashboard's per-boot default).
   */
  readonly file?: string;
  /** Injectable clock (tests); defaults to `Date.now`-backed ISO timestamps. */
  readonly now?: () => Date;
  /** The optional registry mirroring seam (FR-008) — wired by the dashboard/workspace host. */
  readonly mirror?: DomainAttachmentMirror;
}

/**
 * The local provider's ADDITIVE surface: `DomainsProvider` plus a SYNCHRONOUS `listSnapshot()`.
 * The 048 dashboard request path projects pages synchronously (`projectPageView` isolates an async
 * projector into a degraded view), so the Domains page reads this sync snapshot when the resolved
 * provider offers one — a documented seam a future async page dispatch can widen (052 FR-020).
 */
export interface LocalDomainsProvider extends DomainsProvider {
  /** A synchronous snapshot of the tracked pool (same data `list()` resolves). */
  listSnapshot(): ReadonlyArray<Domain>;
}

/** True iff `provider` offers the sync snapshot the dashboard's synchronous render path needs. */
export function hasDomainsSnapshot(provider: unknown): provider is LocalDomainsProvider {
  return (
    typeof provider === "object" &&
    provider !== null &&
    typeof (provider as LocalDomainsProvider).listSnapshot === "function" &&
    typeof (provider as LocalDomainsProvider).list === "function"
  );
}

/** The mutable row the store holds; frozen copies cross the API boundary. */
interface DomainRow {
  id: string;
  name: string;
  status: Domain["status"];
  challenge: DomainVerificationChallenge;
  verifiedAt?: string;
  attachedProjectIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** Freeze a row into the read-only `Domain` handed to callers. */
function toDomain(row: DomainRow): Domain {
  return Object.freeze({
    id: row.id,
    name: row.name,
    status: row.status,
    challenge: Object.freeze({ ...row.challenge }),
    ...(row.verifiedAt !== undefined ? { verifiedAt: row.verifiedAt } : {}),
    attachedProjectIds: Object.freeze([...row.attachedProjectIds]),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }) as Domain;
}

/** Parse a persisted pool file defensively (a corrupt file degrades to an empty pool, never a crash). */
function loadRows(file: string): Map<string, DomainRow> {
  const rows = new Map<string, DomainRow>();
  if (!existsSync(file)) return rows;
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const row = item as DomainRow;
        if (
          row !== null &&
          typeof row === "object" &&
          typeof row.name === "string" &&
          typeof row.id === "string" &&
          row.challenge !== null &&
          typeof row.challenge === "object"
        ) {
          rows.set(row.name, {
            ...row,
            attachedProjectIds: Array.isArray(row.attachedProjectIds)
              ? row.attachedProjectIds.filter((p): p is string => typeof p === "string")
              : [],
          });
        }
      }
    }
  } catch {
    // Corrupt metadata file: degrade to an empty pool (re-adding re-mints challenges) rather than
    // crashing the verb/page — honest degradation, no fabricated state.
  }
  return rows;
}

/**
 * Create the creds-free local `DomainsProvider` (FR-018): an in-memory (optionally file-persisted)
 * store over the injected {@link DnsResolver} (default `nodeDnsResolver()`), minting `dns-txt`
 * challenges by default (FR-002). Exposes NO register/purchase/transfer — add-existing-only by
 * construction (FR-017).
 */
export function createLocalDomainsProvider(
  options: LocalDomainsProviderOptions = {},
): LocalDomainsProvider {
  const resolver: DnsResolver = options.dnsResolver ?? nodeDnsResolver();
  const defaultMethod = options.defaultMethod ?? "dns-txt";
  const now = options.now ?? ((): Date => new Date());
  const file = options.file;
  const rows: Map<string, DomainRow> = file ? loadRows(file) : new Map();

  const save = (): void => {
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify([...rows.values()], null, 2)}\n`, "utf8");
  };

  const must = (name: string): DomainRow => {
    const normalized = normalizeDomainName(name);
    const row = rows.get(normalized);
    if (!row) {
      throw new DomainOperationError(
        "unknown-domain",
        normalized,
        `"${normalized}" is not tracked — run \`0 domains add ${normalized}\` first.`,
      );
    }
    return row;
  };

  /** Mint the challenge for a fresh claim: an unguessable ≥128-bit token (invariant I4). */
  const mintChallenge = (
    name: string,
    method: Domain["challenge"]["method"],
  ): DomainVerificationChallenge => {
    const token = randomBytes(16).toString("hex"); // 128 bits of entropy
    return method === "dns-cname"
      ? {
          method,
          recordName: `_ever-challenge.${name}`,
          recordValue: `${token}.dcv.ever.internal`,
        }
      : { method, recordName: `_ever-challenge.${name}`, recordValue: `ever-verify=${token}` };
  };

  return {
    async add(name: string, opts?: DomainAddOptions): Promise<Domain> {
      const normalized = normalizeDomainName(name);
      const existing = rows.get(normalized);
      if (existing) return toDomain(existing); // idempotent — the SAME claim, one row (FR-003, I1)
      const stamp = now().toISOString();
      const row: DomainRow = {
        id: randomUUID(),
        name: normalized,
        status: "pending",
        challenge: mintChallenge(normalized, opts?.method ?? defaultMethod),
        attachedProjectIds: [],
        createdAt: stamp,
        updatedAt: stamp,
      };
      rows.set(normalized, row);
      save();
      return toDomain(row);
    },

    async list(): Promise<ReadonlyArray<Domain>> {
      return [...rows.values()].map(toDomain);
    },

    listSnapshot(): ReadonlyArray<Domain> {
      return [...rows.values()].map(toDomain);
    },

    async verify(name: string): Promise<Domain> {
      const row = must(name);
      // A resolver FAULT propagates from checkChallenge — the row is left untouched (FR-014):
      // a fault is neither a match nor a clean no-record, so no status is recorded for it.
      const outcome = await checkChallenge(row.challenge, resolver);
      if (outcome === "match") {
        row.status = "verified";
        row.verifiedAt = row.verifiedAt ?? now().toISOString(); // stable once proven (idempotent, I3)
      } else {
        row.status = "failed"; // clean no-record/mismatch — safely re-checkable (FR-006)
        delete row.verifiedAt; // I2: verifiedAt IFF verified
      }
      row.updatedAt = now().toISOString();
      save();
      return toDomain(row);
    },

    async attach(name: string, projectIds: ReadonlyArray<string>): Promise<Domain> {
      const row = must(name);
      if (row.status !== "verified") {
        throw new DomainOperationError(
          "not-verified",
          row.name,
          `"${row.name}" is ${row.status}, not verified — publish the DNS record and run ` +
            `\`0 domains verify ${row.name}\` before attaching (FR-004).`,
        );
      }
      const added = projectIds.filter((p) => p.length > 0 && !row.attachedProjectIds.includes(p));
      if (added.length > 0) {
        row.attachedProjectIds.push(...added); // fan-out: many projects per domain (FR-011)
        row.updatedAt = now().toISOString();
        save();
        await options.mirror?.onAttach?.(toDomain(row), added); // the registry Git-diff leg (FR-008)
      }
      return toDomain(row);
    },

    async detach(name: string, projectIds: ReadonlyArray<string>): Promise<Domain> {
      const row = must(name);
      const removing = projectIds.filter((p) => row.attachedProjectIds.includes(p));
      if (removing.length > 0) {
        row.attachedProjectIds = row.attachedProjectIds.filter((p) => !removing.includes(p));
        row.updatedAt = now().toISOString();
        save();
        await options.mirror?.onDetach?.(toDomain(row), removing);
      }
      return toDomain(row);
    },

    async remove(name: string): Promise<void> {
      const row = must(name);
      if (row.attachedProjectIds.length > 0) {
        throw new DomainOperationError(
          "still-attached",
          row.name,
          `"${row.name}" is still attached to ${row.attachedProjectIds.join(", ")} — detach it ` +
            `first so no project registry entry is orphaned (FR-007).`,
        );
      }
      rows.delete(row.name);
      save();
    },
  };
}
