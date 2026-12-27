/**
 * A programmable fake `DnsResolver` — the offline driver for every 052-domains verify test
 * (FR-013/FR-014). Three modes per record name: a MATCHING/mismatching published record, a clean
 * NO-RECORD answer (empty/`null` — a normal "not yet published" state), and a FAULT (throws a
 * `DnsResolutionFault`, as the node default does for network errors/SERVFAIL). The fake reports
 * only what its maps say — it makes no verification decision (invariant I8).
 */

import { DnsResolutionFault } from "../../src/domains/errors.js";
import type { DnsResolver } from "../../src/domains/dns-resolver.js";

export interface FakeDnsResolver extends DnsResolver {
  /** Publish TXT record(s) at `name` (the user "adding the record at their DNS host"). */
  publishTxt(name: string, ...values: string[]): void;
  /** Publish a CNAME target at `name`. */
  publishCname(name: string, target: string): void;
  /** Remove everything published at `name` (the record-later-removed edge case). */
  unpublish(name: string): void;
  /** Make every lookup of `name` FAULT (network error / SERVFAIL) until re-published. */
  fault(name: string): void;
  /** How many lookups ran (idempotence/pollability assertions). */
  readonly lookups: number;
}

/** Create the programmable fake. Starts empty: every lookup is a clean no-record answer. */
export function fakeDnsResolver(): FakeDnsResolver {
  const txt = new Map<string, string[]>();
  const cname = new Map<string, string>();
  const faults = new Set<string>();
  let lookups = 0;

  const guard = (name: string): void => {
    if (faults.has(name)) throw new DnsResolutionFault(name, new Error("SERVFAIL (fake)"));
  };

  return {
    get lookups() {
      return lookups;
    },
    publishTxt(name, ...values) {
      faults.delete(name);
      txt.set(name, values);
    },
    publishCname(name, target) {
      faults.delete(name);
      cname.set(name, target);
    },
    unpublish(name) {
      txt.delete(name);
      cname.delete(name);
      faults.delete(name);
    },
    fault(name) {
      faults.add(name);
    },
    async resolveTxt(name) {
      lookups += 1;
      guard(name);
      return txt.get(name) ?? [];
    },
    async resolveCname(name) {
      lookups += 1;
      guard(name);
      return cname.get(name) ?? null;
    },
  };
}
