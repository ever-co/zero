/** 071 FR-004. Off-request statistics worker. Never import in a request handler. */
import { track } from "@vercel/analytics/server";
import { observation, type Writer } from "./index.js";

export const serverAnalytics: Writer = async event => {
  // The SDK can use an ambient URL even with explicit headers. Refuse the entire context.
  if (Symbol.for("@vercel/request-context") in globalThis ||
      (!process.env.VERCEL_WEB_ANALYTICS_ENDPOINT && !process.env.VERCEL_URL))
    throw new Error("Dedicated analytics worker required");
  const { operation, outcome, latency } = observation(event);
  await track("zero.operation", { operation, outcome, latency }, { headers: {} });
};
