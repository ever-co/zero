/**
 * @ever-zero/shadow · schemas.ts — the Zod VALIDATION sketches for the shadow contract (014-shadow-mode).
 *
 * `@ever-zero/core/shadow` ships the contract as PURE TYPES (the @ever-zero/core vendor-free invariant forbids
 * a `zod` value import — D4s / FR-016 / Constitution Principle 8). The runtime Zod sketches therefore
 * live HERE, in the plugin, where zod is a legitimate dependency. They mirror the core types 1:1, so
 * `z.infer<typeof zRequestResponsePair>` is assignable to `@ever-zero/core`'s `RequestResponsePair` (the
 * `satisfies` checks below pin that). These are used (a) by the contract-shape test (T009) and (b) by
 * the real persistence path to validate a pair carries `piiStripped: true` BEFORE it is stored
 * (FR-015): a pair is only persisted after the privacy gate, and this schema rejects any other shape.
 */

import { z } from "zod";
import { ROUTE_KINDS, ROUTE_STATES, BODY_KINDS } from "@ever-zero/core/shadow";
import type {
  RouteKind,
  RouteState,
  BodyKind,
  VisitorClassRef,
  RequestResponsePair,
  UpstreamCall,
  ParityScore,
  CutoverBar,
  Cutover,
} from "@ever-zero/core/shadow";

/** Build a Zod enum from a core member-list constant so the two can never drift. */
const enumOf = <T extends string>(members: readonly T[]) => z.enum(members as [T, ...T[]]);

export const zRouteKind = enumOf<RouteKind>(ROUTE_KINDS);
export const zRouteState = enumOf<RouteState>(ROUTE_STATES);
export const zBodyKind = enumOf<BodyKind>(BODY_KINDS);

export const zVisitorClassRef = z.object({
  id: z.string(),
  authenticated: z.boolean(),
  tenantId: z.string(),
});

export const zRequestResponsePair = z.object({
  id: z.string(),
  tenantId: z.string(),
  routePattern: z.string(),
  request: z.object({
    url: z.string().url(),
    params: z.record(z.string(), z.string()),
    headers: z.record(z.string(), z.string()), // already PII/secret-stripped (FR-015)
    method: z.string(),
    visitorClass: zVisitorClassRef,
  }),
  response: z.object({
    status: z.number().int(),
    bodyKind: zBodyKind,
    body: z.string(), // already PII/secret-stripped
  }),
  upstreamCallIds: z.array(z.string()),
  observedAt: z.string(),
  /** Invariant: only persisted AFTER the privacy gate (R9). A `false`/absent flag is rejected. */
  piiStripped: z.literal(true),
});

export const zUpstreamCall = z.object({
  id: z.string(),
  tenantId: z.string(),
  servesRequestId: z.string(),
  endpoint: z.string(),
  method: z.string(),
  observable: z.boolean(),
});

export const zParityScore = z.object({
  routePattern: z.string(),
  tenantId: z.string(),
  contentParity: z.number().min(0).max(1), // content diff + coverage (§24.2)
  latencyVsOrigin: z.number().min(0), // warm latency relative to origin
  scoredAt: z.string(),
});

export const zCutoverBar = z.object({
  routePattern: z.string().optional(),
  minContentParity: z.number().min(0).max(1), // [NEEDS CLARIFICATION: default — R2]
  maxLatencyVsOrigin: z.number().min(0).optional(),
  requireBoundDataSource: z.boolean(), // bind-before-promote (R3)
});

export const zCutover = z.object({
  routePattern: z.string(),
  tenantId: z.string(),
  promotedAt: z.string(),
  promotedBy: z.string(),
  originFallback: z.literal(true),
  reversible: z.literal(true),
});

// --- 1:1 mirror checks: each inferred schema type lines up with the core contract type ------------
// These assignment checks fail `tsc` the moment a sketch drifts from the core contract it mirrors.
// NOTE: `Required<…>` is applied to the core side before the check so this package's
// `exactOptionalPropertyTypes: true` does not flag a benign `optional?: T` vs `optional?: T |
// undefined` difference (zod always OMITS an absent optional at runtime, so a validated value is a
// valid core object) — the check still catches a missing/renamed/retyped REQUIRED field.
export type ZRequestResponsePair = z.infer<typeof zRequestResponsePair>;
export type ZUpstreamCall = z.infer<typeof zUpstreamCall>;
export type ZParityScore = z.infer<typeof zParityScore>;
export type ZCutoverBar = z.infer<typeof zCutoverBar>;
export type ZCutover = z.infer<typeof zCutover>;
export type ZVisitorClassRef = z.infer<typeof zVisitorClassRef>;

/** Compile-time assertion that the schema-inferred type `A` mirrors the core contract `B`, ignoring
 *  the exactOptional `| undefined` nuance on optional fields. */
type MirrorsContract<A, B> = A extends Required<B> ? true : (Required<A> extends Required<B> ? true : never);

const _mirrorPair: MirrorsContract<ZRequestResponsePair, RequestResponsePair> = true;
const _mirrorUpstream: MirrorsContract<ZUpstreamCall, UpstreamCall> = true;
const _mirrorParity: MirrorsContract<ZParityScore, ParityScore> = true;
const _mirrorBar: MirrorsContract<ZCutoverBar, CutoverBar> = true;
const _mirrorCutover: MirrorsContract<ZCutover, Cutover> = true;
const _mirrorVc: MirrorsContract<ZVisitorClassRef, VisitorClassRef> = true;
void [_mirrorPair, _mirrorUpstream, _mirrorParity, _mirrorBar, _mirrorCutover, _mirrorVc];
