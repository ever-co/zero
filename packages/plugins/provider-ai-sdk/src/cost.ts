/**
 * @ever-zero/provider-ai-sdk · cost.ts — the AT-COST figure behind the `cost.usd` trace attribute
 * (FR-012, §72.2; Ever One parity R110/R124 — Ever One meters the self-reported `cost.usd` at cost,
 * with no markup).
 *
 * `cost.usd` is what a turn really cost: the sum over EVERY billed model call of the turn — each
 * step of the tool loop and each validate-or-repair re-prompt — never only the last call, and never
 * a marked-up figure. Each provider path the Agent runs reports a call's cost its own way:
 *
 *   - Vercel AI Gateway (the default, `createGateway`): `providerMetadata.gateway.cost`, what the
 *     gateway charged (the live gateway sends a full-precision STRING). On a BYOK call the gateway
 *     charges nothing and the provider bills its own key at `marketCost`, so the call costs
 *     `marketCost`: the larger of the two, never their sum, so a gateway fee that ever showed up in
 *     `cost` beside it could not bill one call twice. BYOK is read from the routing's serving attempt (`credentialType:
 *     "byok"`); when the routing does not say, a zero `cost` beside a positive `marketCost` is one.
 *   - OpenRouter (`createOpenAICompatible` at openrouter.ai, usage accounting on): the response's
 *     `usage`, which the SDK keeps whole as `usage.raw`. `cost` is what OpenRouter charged; on a BYOK
 *     call (`is_byok`) that is only OpenRouter's fee, and the inference itself is
 *     `cost_details.upstream_inference_cost`, billed by the provider — both, then (the rule Ever One
 *     applies on its own path, ever-co/one#69). Otherwise the fee already includes the inference and
 *     the upstream figure is never added twice. The camelCase `providerMetadata.openrouter.usage` of
 *     the official OpenRouter AI SDK provider reads the same way, for a host that injects it.
 *   - Anthropic direct (`createAnthropic`) and local OpenAI-compatible servers report tokens, no
 *     price: the call's cost is unknown (`undefined`) and no figure is invented (FR-012). The local
 *     plugin pins `cost.usd` to 0 (local inference is free).
 *
 * Pure + total: an unknown shape yields `undefined`, never a throw.
 */

type Bag = Readonly<Record<string, unknown>>;

/** One model call's cost-bearing fields (an AI SDK step, or a whole single-step result). */
export interface CallCostFields {
  readonly providerMetadata?: unknown;
  /** The SDK's `LanguageModelUsage`; its `raw` is the provider's own usage object. */
  readonly usage?: unknown;
}

function bag(value: unknown): Bag | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Bag) : undefined;
}

/** A finite, non-negative USD amount from a number or a numeric string, else `undefined`. */
function usd(value: unknown): number | undefined {
  const n =
    typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value.trim()) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Sum the known amounts; `undefined` only when none is known. */
export function sumCosts(costs: Iterable<number | undefined>): number | undefined {
  let total: number | undefined;
  for (const c of costs) if (c !== undefined) total = (total ?? 0) + c;
  return total;
}

/** Whether the gateway served the call on a BYOK credential, when its routing says so. */
function gatewayByok(gateway: Bag): boolean | undefined {
  const attempts = bag(gateway["routing"])?.["attempts"];
  if (!Array.isArray(attempts) || attempts.length === 0) return undefined;
  const served = [...attempts].reverse().find((a) => bag(a)?.["success"] === true) ?? attempts[attempts.length - 1];
  const type = bag(served)?.["credentialType"];
  return type === "byok" ? true : type === "system" ? false : undefined;
}

/** Vercel AI Gateway: `providerMetadata.gateway.{cost, marketCost}` (see the module header). */
function gatewayCost(meta: Bag | undefined): number | undefined {
  const gateway = bag(meta?.["gateway"]);
  if (gateway === undefined) return undefined;
  const cost = usd(gateway["cost"]);
  if (cost === undefined) return undefined;
  const market = usd(gateway["marketCost"]);
  const byok = gatewayByok(gateway) ?? (cost === 0 && market !== undefined && market > 0);
  return byok ? Math.max(cost, market ?? 0) : cost;
}

/** OpenRouter usage accounting, snake_case (the HTTP body) or camelCase (the official provider). */
function openRouterCost(usage: Bag | undefined): number | undefined {
  if (usage === undefined) return undefined;
  const fee = usd(usage["cost"]);
  if (fee === undefined) return undefined;
  if (usage["is_byok"] !== true && usage["isByok"] !== true) return fee;
  const details = bag(usage["cost_details"]) ?? bag(usage["costDetails"]);
  const upstream = usd(details?.["upstream_inference_cost"] ?? details?.["upstreamInferenceCost"]);
  return fee + (upstream ?? 0);
}

/** One model call's at-cost spend in USD, or `undefined` when its provider reported no price. */
export function callCostUsd(call: CallCostFields): number | undefined {
  const meta = bag(call.providerMetadata);
  return (
    gatewayCost(meta) ??
    openRouterCost(bag(bag(call.usage)?.["raw"])) ??
    openRouterCost(bag(bag(meta?.["openrouter"])?.["usage"]))
  );
}

/**
 * A `generateText` result's at-cost spend: the sum over `result.steps` (every call of the tool
 * loop) when present, else the result's own (final-call) fields.
 */
export function resultCostUsd(result: unknown): number | undefined {
  const r = bag(result);
  if (r === undefined) return undefined;
  const steps = r["steps"];
  if (Array.isArray(steps) && steps.length > 0) {
    return sumCosts(steps.map((step) => callCostUsd(bag(step) ?? {})));
  }
  return callCostUsd({ providerMetadata: r["providerMetadata"], usage: r["usage"] });
}

/** True for a thenable, narrowing for `await`. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function";
}

/** Await a value that may be a promise; a rejection reads as `undefined` (cost never fails a turn). */
async function settle(value: unknown): Promise<unknown> {
  try {
    return isThenable(value) ? await value : value;
  } catch {
    return undefined;
  }
}

/**
 * A `streamText` result's at-cost spend, once the stream has finished: its `steps` (a promise on
 * the streaming result) summed, else its final `providerMetadata` + `usage` (promises too).
 */
export async function streamResultCostUsd(result: unknown): Promise<number | undefined> {
  const r = bag(result);
  if (r === undefined) return undefined;
  const steps = await settle(r["steps"]);
  if (Array.isArray(steps) && steps.length > 0) {
    return sumCosts(steps.map((step) => callCostUsd(bag(step) ?? {})));
  }
  return callCostUsd({ providerMetadata: await settle(r["providerMetadata"]), usage: await settle(r["usage"]) });
}
