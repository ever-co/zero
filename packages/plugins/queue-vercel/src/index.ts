/** 061 · A private, unpinned worker polling one regional topic per scope. */
import { BufferTransport, PollingQueueClient } from "@vercel/queue";
import {
  createQueue, QueueError, type DeliveryJournal, type ScopedJobQueue, type QueueGrant,
  type QueueTransport, type Settlement,
} from "@ever-zero/queue";

export interface VercelQueueOptions {
  readonly region: string;
  readonly secret: (name: "VERCEL_OIDC_TOKEN") => string | undefined | Promise<string | undefined>;
  readonly journal: DeliveryJournal;
}

const GROUP = "zero-workers-v1";

async function transportCall<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof QueueError) throw error;
    throw new QueueError("transport");
  }
}

export function vercelQueue(grant: QueueGrant, options: VercelQueueOptions): ScopedJobQueue {
  const { region, secret, journal } = options;
  if (!/^[a-z]{2,5}[0-9]{1,2}$/.test(region) || typeof secret !== "function") {
    throw new QueueError("configuration");
  }

  async function client() {
    // Resolve only after authorization. Do not let a local broker override a managed destination.
    if (process.env.VERCEL_QUEUE_BASE_URL) throw new QueueError("configuration");
    const token = (await secret("VERCEL_OIDC_TOKEN"))?.trim();
    if (!token) throw new QueueError("configuration");
    return new PollingQueueClient({
      region, token, deploymentId: null, telemetry: { isEnabled: false },
      // Decode in the shared contract so invalid JSON can be quarantined and acknowledged.
      transport: new BufferTransport(),
    });
  }

  const transport: QueueTransport = {
    send(partition, operationId, body) {
      return transportCall(async () => {
        await (await client()).send(`zero_${partition}`, Buffer.from(body), {
          idempotencyKey: operationId, retentionSeconds: 604_800,
        });
      });
    },
    receive(partition, retrySeconds, deliver) {
      return transportCall(async () => {
        const topic = `zero_${partition}`;
        const retry = new Error("Retry this delivery");
        let status: Settlement | undefined;
        const result = await (await client()).receive<Buffer>(topic, GROUP, async (body, metadata) => {
          if (metadata.topicName !== topic || metadata.consumerGroup !== GROUP || metadata.region !== region) {
            throw new QueueError("transport");
          }
          status = await deliver(body, metadata.messageId, metadata.deliveryCount);
          if (status === "retry") throw retry;
          // Successful return acknowledges via the SDK. No journal commit means no acknowledgement.
          if (status !== "ack" && status !== "duplicate" && status !== "quarantined") {
            throw new QueueError("transport");
          }
        }, {
          limit: 1, cursorFallback: "earliest", visibilityTimeoutSeconds: 300,
          retry: error => error === retry ? { afterSeconds: retrySeconds } : undefined,
        });
        if (!result.ok && result.reason === "empty") return "idle";
        if (!result.ok || !status) throw new QueueError("transport");
        return status;
      });
    },
  };
  return createQueue(grant, transport, journal);
}
