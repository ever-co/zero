/** 066 T006. Match both hosts and reject stale private controls. */
import { readFileSync } from "node:fs";
import { makeOutput, type InteractionPrompt } from "@ever-zero/core";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { expect, it } from "vitest";
import { privateCard, privateAnswer } from "../src/index.js";

const rows = JSON.parse(readFileSync(new URL(
  "../../../../docs/specs/066-conversation-channels/cards.json", import.meta.url), "utf8")) as
  (InteractionPrompt & { actions: string[]; route: string })[];

for (const { route, actions, ...current } of rows) it("correlates private answer " + current.id, () => {
  const context = { route, audience: "private" as const };
  const rendered = privateCard(context, current)!;
  expect(rendered.controls.map(c => c.action)).toEqual(actions);
  expect(JSON.stringify(rendered)).not.toContain(route);
  for (const [i, action] of actions.entries()) {
    const text = current.allowFreeform ? "Written answer" : undefined;
    expect(privateAnswer(context, current, action, text)).toEqual({ interactionId:current.id,
      ...(text ? { text } : { optionId:current.options[i]!.id }) });
    expect(privateAnswer(context, current, action, text ? undefined : "extra")).toBeUndefined();
    expect(privateAnswer(context, { ...current, prompt:"Changed" }, action, text)).toBeUndefined();
    expect(privateAnswer(context, { ...current, id:"new" }, action, text)).toBeUndefined();
    expect(privateAnswer({ ...context, route:"different" }, current, action, text)).toBeUndefined();
    expect(privateAnswer({ ...context, audience:"public" }, current, action, text)).toBeUndefined();
  }
});

it("rejects mixed, unsupported and ambiguous prompts", () => {
  const current = rows[1]!;
  const context = { route:current.route, audience:"private" as const };
  expect(privateCard({ ...context, audience:"unknown" }, current)).toBeUndefined();
  expect(privateAnswer(context, { ...current, options:[...current.options].reverse() }, current.actions[0]!)).toBeUndefined();
  for (const kind of ["approval", "sign-in", "budget"] as const) {
    expect(privateCard(context, { ...current, kind })).toBeUndefined();
  }
  expect(privateCard(context, { ...current, allowFreeform:true })).toBeUndefined();
  expect(privateCard(context, { ...current, options:[...current.options,...current.options] })).toBeUndefined();
  expect(privateAnswer(context, rows[2]!, rows[2]!.actions[0]!, "  ")).toBeUndefined();
});

it("consumes a pending approval through a reopened private session once", async () => {
  let calls = 0;
  const { sessions } = makeNativeRuntime({
    async generate() {
      calls++;
      return makeOutput({
        plan: { type:"text", props:{text:"accepted"} },
        schema: { "~standard": { version:1, vendor:"test", validate: value => ({ value }) } },
      });
    },
    async *stream() {},
  }, {
    store:memorySessionStore(), scope:()=>({application:"desk",tenant:"local",principal:"reader"}),
    interactions:{ id:"policy", ttlMs:60_000, request:()=>({kind:"approval",prompt:"Submit?"}), validate:()=>true },
  });
  const handle = {kind:"in-process"} as const;
  const first = await sessions.openSession(handle);
  await first.conversation.send("report");
  const pending = (await first.conversation.inspect!()).turns[0]!.prompts![0]!;
  const context = {audience:"private", route:"reader-v1"} as const;
  const button = privateCard(context,pending)!.controls[0]!;
  const { conversation } = await sessions.resumeSession(handle,first.id);
  const reopened = (await conversation.inspect!()).turns[0]!.prompts![0]!;
  const answer = privateAnswer(context,reopened,button.action)!;
  const outcome = await conversation.respond([answer]);
  expect(outcome.status).toBe("completed");
  expect(await conversation.respond([answer])).toEqual(outcome);
  expect(calls).toBe(1);
  expect((await conversation.inspect!()).turns[0]!.pending).toHaveLength(0);
});
