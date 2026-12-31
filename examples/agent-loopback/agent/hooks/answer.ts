/** 067 FR-008. Publish only the readiness of the authenticated reader's answer. */
import { sessionDataHook } from "@ever-zero/plugin-runtime-eve/hooks";
import channel from "../channels/eve.js";

export default sessionDataHook({
  channel, authenticator: "host", kind: "answer", scope: "turn", id: "progress",
  authorize: request => request.principal === "reader",
  project: () => ({ label: "Answer ready", completed: 1, total: 1 }),
  validate: value => !!value && typeof value === "object" && "label" in value && value.label === "Answer ready",
});
