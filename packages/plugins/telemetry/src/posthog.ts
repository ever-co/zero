/** 071 FR-004. Server statistics without a reader identity. */
import type { PostHog } from "posthog-node";
import { observation, type Writer } from "./index.js";

export function postHogAnalytics(client: Pick<PostHog, "captureImmediate">): Writer {
  return async event => {
    const { operation, outcome, latency } = observation(event);
    await client.captureImmediate({
      distinctId: "ever-zero-server", event: "zero.operation", disableGeoip: true,
      options: { process_person_profile: false },
      properties: { operation, outcome, latency },
    });
  };
}
