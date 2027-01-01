/** Installed public SDK with a real Local World and no worker or external queue. */
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createWorkflowDurableProvider, WORKFLOW_INPUT, WORKFLOW_OUTPUT } from "../src/index.js";

it("persists, reopens, exchanges messages and cancels in a local world", async () => {
  const local = await mkdtemp(join(tmpdir(), "zero-workflow-"));
  vi.stubEnv("WORKFLOW_TARGET_WORLD", "local");
  vi.stubEnv("WORKFLOW_LOCAL_DATA_DIR", local);
  const { createWorld, setWorld } = await import("workflow/runtime");
  const { getRun } = await import("workflow/api");
  const world = await createWorld();
  // Only dispatch is intercepted. No remote queue and no worker effects in the offline suite.
  type MessageId = Awaited<ReturnType<typeof world.queue>>["messageId"];
  const queue = vi.spyOn(world, "queue").mockResolvedValue({ messageId: "msg_local" as MessageId });
  setWorld(world);
  try {
    const provider = createWorkflowDurableProvider({
      entry: { workflowId: "workflow//host/test//worker" },
      channel: { pollMs: 50 },
    });
    const { id } = await provider.start({ kind: "task", ref: "fixture" });
    expect(queue).toHaveBeenCalledOnce();
    expect((await provider.status(id)).state).toBe("starting");
    await world.events.create(id, { eventType: "run_started", specVersion: world.specVersion });
    const run = getRun(id);
    expect(await run.status).toBe("running");
    const channel = await provider.attach(id);
    try {
      const incoming = new Promise((resolve) => channel.onMessage(resolve));
      const event = { kind: "event", name: "ready" } as const;
      const writer = run.getWritable({ namespace: WORKFLOW_OUTPUT }).getWriter();
      await writer.write(event);
      writer.releaseLock();
      await expect(incoming).resolves.toEqual(event);
      expect(channel.cursor).toBe(1);

      const bytes = { kind: "bytes", data: Uint8Array.of(0, 3, 255) } as const;
      await channel.sendAsync(bytes);
      const reader = run.getReadable({ namespace: WORKFLOW_INPUT }).getReader();
      expect((await reader.read()).value).toEqual(bytes);
      await reader.cancel();
      const closed = new Promise((resolve) => channel.onClose(resolve));
      await provider.end(id, "closed");
      expect(await run.status).toBe("cancelled");
      await expect(closed).resolves.toBe("closed");
    } finally {
      channel.dispose();
    }
  } finally {
    await world.close?.();
    setWorld(undefined);
    vi.unstubAllEnvs();
  }
}, 30_000);
