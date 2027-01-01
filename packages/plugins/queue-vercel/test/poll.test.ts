/** 061 · Real installed polling SDK. Only the HTTP boundary is intercepted. */
import sqlite from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobHandler, QueueGrant } from "@ever-zero/queue";
import { sqliteJournal } from "@ever-zero/queue/sqlite";
import { vercelQueue } from "../src/index.js";

const { Database } = sqlite as typeof sqlite & { Database: typeof sqlite.DatabaseSync };
const grant: QueueGrant = {
  scope: { application: "site", tenant: "north", principal: "worker", queue: "jobs" },
  allow: () => true, retrySeconds: 37, maxAttempts: 2,
};
const job = { kind: "task", ref: "run:9", key: "request-14" } as const;

const http = vi.fn<typeof fetch>();
const accepted = () => Response.json({ messageId: "fixture" });
const empty = () => new Response(null, { status: 204 });
const secret = vi.fn(() => "offline-fixture");
function message(payload: string, attempt = 1): Response {
  const part = [
    "--test", "Content-Type: application/octet-stream", "Vqs-Message-Id: fixture",
    "Vqs-Delivery-Count: " + attempt, "Vqs-Receipt-Handle: offline",
    "Vqs-Timestamp: 2026-03-26T14:00:00Z", "", payload, "--test--", "",
  ].join("\r\n");
  return new Response(part, { headers: { "Content-Type": "multipart/mixed; boundary=test" } });
}

function setup(db: sqlite.DatabaseSync) {
  return { region: "iad1", secret, journal: sqliteJournal(db) };
}

beforeEach(() => {
  vi.stubGlobal("fetch", http.mockReset().mockRejectedValue(new Error("Unexpected request")));
  vi.stubEnv("VERCEL_QUEUE_BASE_URL", "");
  vi.stubEnv("VERCEL_QUEUE_DEBUG", "");
  secret.mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("managed polling", () => {
  it("uses a private topic, scoped deduplication key and one acknowledged delivery", async () => {
    using db = new Database(":memory:");
    const queue = vercelQueue(grant, setup(db));
    http.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(new Response(null, { status: 202 }));
    const receipt = await queue.publish(job);
    expect(await queue.publish(job)).toEqual(receipt);
    const [url, init] = http.mock.calls[0]!;
    expect(new URL(String(url)).origin).toBe("https://iad1.vercel-queue.com");
    expect(String(url)).toMatch(/\/zero_[a-f0-9]{64}$/);
    const headers = new Headers(init?.headers);
    expect(headers.get("Vqs-Idempotency-Key")).toBe(receipt.operationId);
    expect(headers.get("Vqs-Retention-Seconds")).toBe("604800");
    expect(secret).toHaveBeenCalledWith("VERCEL_OIDC_TOKEN");
    const payload = await new Response(init!.body).text();
    expect(payload).not.toContain(grant.scope.tenant);
    const handle = vi.fn<JobHandler>(async () => "ack");
    for (const attempt of [1, 2]) {
      http.mockResolvedValueOnce(message(payload, attempt)).mockResolvedValueOnce(empty());
      expect(await queue.poll(handle)).toBe(attempt === 1 ? "ack" : "duplicate");
    }
    expect(handle).toHaveBeenCalledOnce();
    expect(handle).toHaveBeenCalledWith({ job, ...receipt, attempt: 1 });
    expect(http.mock.calls.map(([, options]) => options?.method))
      .toEqual(["POST", "POST", "POST", "DELETE", "POST", "DELETE"]);
    expect(new Headers(http.mock.calls[2]![1]?.headers).get("Vqs-Max-Messages")).toBe("1");
    http.mockResolvedValueOnce(empty());
    expect(await queue.poll(handle)).toBe("idle");
  });

  it("suppresses the effect on redelivery after the first transport acknowledgement fails", async () => {
    using db = new Database(":memory:");
    const queue = vercelQueue(grant, setup(db));
    http.mockResolvedValueOnce(accepted());
    await queue.publish(job);
    const payload = await new Response(http.mock.calls[0]![1]!.body).text();
    http.mockResolvedValueOnce(message(payload)).mockResolvedValueOnce(new Response("", { status: 500 }))
      .mockResolvedValueOnce(message(payload, 2)).mockResolvedValueOnce(empty());
    const handle = vi.fn<JobHandler>(async () => "ack");
    await expect(queue.poll(handle)).rejects.toMatchObject({ code: "transport" });
    expect(await queue.poll(handle)).toBe("duplicate");
    expect(handle).toHaveBeenCalledOnce();
  });

  it("reschedules a retry through visibility and quarantines an exhausted message", async () => {
    using db = new Database(":memory:");
    const queue = vercelQueue(grant, setup(db));
    http.mockResolvedValueOnce(accepted());
    await queue.publish(job);
    const payload = await new Response(http.mock.calls[0]![1]!.body).text();
    http.mockResolvedValueOnce(message(payload)).mockResolvedValueOnce(empty())
      .mockResolvedValueOnce(message(payload, 2)).mockResolvedValueOnce(empty());
    expect(await queue.poll(async () => "retry")).toBe("retry");
    const retry = http.mock.calls[2]![1]!;
    expect(retry.method).toBe("PATCH");
    expect(JSON.parse(String(retry.body))).toEqual({ visibilityTimeoutSeconds: 37 });
    expect(await queue.poll(async () => { throw new Error("worker failure"); })).toBe("quarantined");
    expect(http.mock.calls[4]![1]?.method).toBe("DELETE");
    expect(db.prepare("SELECT reason FROM zero_queue_receipts").get()).toEqual({ reason: "exhausted" });
  });

  it("records malformed bytes before allowing SDK acknowledgement", async () => {
    using db = new Database(":memory:");
    const handle = vi.fn<JobHandler>(async () => "ack");
    const queue = vercelQueue(grant, setup(db));
    http.mockResolvedValueOnce(message("{")).mockImplementationOnce(async () => {
      expect(db.prepare("SELECT reason FROM zero_queue_receipts").get()).toEqual({ reason: "malformed" });
      return empty();
    });
    expect(await queue.poll(handle)).toBe("quarantined");
    expect(handle).not.toHaveBeenCalled();
    expect(http.mock.calls[1]![1]?.method).toBe("DELETE");
  });

  it("does not acknowledge an uncommitted dead letter or expose journal errors", async () => {
    const queue = vercelQueue(grant, {
      region: "iad1", secret, journal: { async once() { throw new Error("private journal failure"); } },
    });
    http.mockResolvedValueOnce(message("{}"));
    await expect(queue.poll(async () => "ack")).rejects.toMatchObject({ code: "transport" });
    expect(http).toHaveBeenCalledOnce();
  });

  it("denies missing grants, invalid destinations and blank credentials before transport", async () => {
    using db = new Database(":memory:");
    const options = setup(db);
    const denied = vercelQueue({ ...grant, allow: () => false }, options);
    await expect(denied.publish(job)).rejects.toThrow(/permission/);
    await expect(denied.poll(async () => "ack")).rejects.toThrow(/permission/);
    expect(() => vercelQueue(grant, { ...options, region: "https://example.test" })).toThrow(/configuration/);
    expect(secret).not.toHaveBeenCalled();
    const absent = vercelQueue(grant, { ...options, secret: () => " " });
    await expect(absent.publish(job)).rejects.toThrow(/configuration/);
    vi.stubEnv("VERCEL_QUEUE_BASE_URL", "https://example.invalid");
    await expect(vercelQueue(grant, options).publish(job)).rejects.toThrow(/configuration/);
    expect(http).not.toHaveBeenCalled();
  });
});
