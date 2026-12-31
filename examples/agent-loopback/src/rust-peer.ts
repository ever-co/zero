/** 068 FR-010. The application owns the local HTTP connection, Rust owns the RPC messages. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { unwrap } from "@ever-zero/core";
import type { TaskPeer, TaskRef } from "@ever-zero/plugin-agent-protocols";

const origin = "http://127.0.0.1:43117";
const manifest = fileURLToPath(new URL("../../../rust/agent/Cargo.toml", import.meta.url));

export async function verifyRustPeer(peer: TaskPeer, task: TaskRef, credential: () => string) {
  const options = { redirect: "error", cache: "no-store", credentials: "omit" } as const;
  const discovery = await fetch(origin + "/.well-known/agent-card.json", {
    ...options, signal: AbortSignal.timeout(10_000),
  });
  assert.equal(discovery.status, 200);
  const card = await discovery.json();
  const child = spawn("cargo", ["run", "--quiet", "--locked", "--manifest-path", manifest,
    "--features", "task-peer,chat", "--example", "peer"],
  { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const exit = once(child, "close");
  const input = (data: unknown) => child.stdin.write(JSON.stringify(data) + "\n");
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let paused: TaskRef | undefined, completed: TaskRef | undefined;
  try {
    input({ card, task });
    for await (const line of output) {
      const row = JSON.parse(line);
      if (row.pause) {
        paused = row.pause;
        completed = row.completed;
        continue;
      }
      assert(row.post && typeof row.streaming === "boolean" && !paused);
      const accept = row.streaming ? "text/event-stream" : "application/json";
      const result = await fetch(origin + "/desk/tasks", {
        ...options, method: "POST", signal: AbortSignal.timeout(25_000),
        headers: { "content-type": "application/json", "a2a-version": "1.0", accept,
          authorization: "Bearer " + credential() },
        body: JSON.stringify(row.post),
      });
      assert.equal(result.status, 200);
      assert.equal(result.headers.get("content-type")?.split(";")[0], accept);
      const bytes = await result.bytes();
      assert(bytes.length <= (row.streaming ? 1_048_576 : 131_072));
      input(Array.from(bytes));
    }
  } finally {
    child.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0);
  }
  assert(paused && completed);
  assert.equal(completed.context, task.context);
  const latest = await peer.request({ action: "get", task: completed });
  assert.equal(unwrap(latest.text!), "The garden closes at sunset.");
  const answer = await peer.request({
    action: "answer", task: paused, text: "Central", messageId: randomUUID(),
  });
  assert.equal(unwrap(answer.text!), "Central selected.");
  console.log("Verified private task references and continuation across TypeScript, Rust and TypeScript.");
}
