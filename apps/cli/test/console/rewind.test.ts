/**
 * `/rewind` rolls the data repo + conversation back together to a Checkpoint (not conversation-only);
 * it does NOT touch a deployed production alias (the `0 rollback` boundary) (T020, FR-023).
 */

import { describe, expect, it, vi } from "vitest";
import { CheckpointStore } from "../../src/console/session/rewind.js";

function makeStore() {
  const restoreDataRepo = vi.fn(async (_ref: string) => {});
  const restoreConversation = vi.fn(async (_ref: string) => {});
  const data = {
    currentDataRepoRef: vi.fn(async () => "data@abc123"),
    restoreDataRepo,
  };
  const conversation = {
    currentConversationRef: vi.fn(async () => "conv@xyz789"),
    restoreConversation,
  };
  return { store: new CheckpointStore(data, conversation), restoreDataRepo, restoreConversation };
}

describe("/rewind — data repo + conversation together (FR-023)", () => {
  it("captures both refs together in a checkpoint", async () => {
    const { store } = makeStore();
    const cp = await store.capture("cp1");
    expect(cp.dataRepoRef).toBe("data@abc123");
    expect(cp.conversationRef).toBe("conv@xyz789");
  });

  it("rewind restores BOTH the data repo AND the conversation (not conversation-only)", async () => {
    const { store, restoreDataRepo, restoreConversation } = makeStore();
    await store.capture("cp1");
    await store.rewind("cp1");
    expect(restoreDataRepo).toHaveBeenCalledWith("data@abc123");
    expect(restoreConversation).toHaveBeenCalledWith("conv@xyz789");
  });

  it("rewind throws on an unknown checkpoint", async () => {
    const { store } = makeStore();
    await expect(store.rewind("nope")).rejects.toThrow(/unknown checkpoint/i);
  });

  it("/rewind is SESSION-LOCAL and never touches a deployment — distinct from 0 rollback", async () => {
    // RESOLVED: /rewind and `0 rollback` are DISTINCT surfaces. The CheckpointStore's deps are ONLY the
    // data-repo + conversation refs — it has NO deployment/alias surface, so rewinding a session can
    // never re-point a live production deployment (that is `0 rollback`'s job alone).
    const { store, restoreDataRepo, restoreConversation } = makeStore();
    const cp = await store.capture("cp1");
    await store.rewind("cp1");
    expect(restoreDataRepo).toHaveBeenCalledWith("data@abc123");
    expect(restoreConversation).toHaveBeenCalledWith("conv@xyz789");
    // The checkpoint carries session refs only — no deployment id / alias (session-local by construction).
    expect(cp).not.toHaveProperty("deploymentId");
    expect(cp).not.toHaveProperty("alias");
    expect((store as unknown as Record<string, unknown>).restoreDeployment).toBeUndefined();
  });
});
